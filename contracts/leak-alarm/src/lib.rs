//! # Leak Alarm
//!
//! An exam body (the *issuer*) locks a token bounty against an exam paper.
//! Each exam centre receives a slightly different wording variant of the paper.
//! For every variant the issuer derives, off-chain, a 32-byte seed from the
//! normalised question text with argon2id (salted with `kdf_salt`), turns it
//! into an ed25519 keypair and registers only the **public key** here. The
//! question text itself never touches the chain.
//!
//! Anyone holding a leaked copy can re-derive the private key and prove
//! knowledge of it by signing a message that binds *their own* address. The
//! bounty is paid to that bound address, so copying a pending claim from the
//! mempool is useless (no front-running). The variant whose key produced the
//! signature tells the issuer which centre leaked.
//!
//! ## Claim message spec (v1)
//!
//! The 32-byte message that must be signed with the variant's ed25519 key is:
//!
//! ```text
//! msg = SHA-256( XDR( ScVal::Vec([
//!         ScVal::Symbol("leak_alarm_claim_v1"),
//!         ScVal::Address(<this contract's C... address>),
//!         ScVal::U64(alarm_id),
//!         ScVal::Address(<claimant G... or C... address>),
//!       ]) ) )
//! ```
//!
//! * `XDR(..)` is the canonical XDR encoding of a single `SCVal` (no length
//!   prefix, no base64). The Vec is the `SCV_VEC` arm with a present (`Some`)
//!   vector of exactly four elements, in the order above.
//! * The domain tag is a `SCV_SYMBOL` (not a string). Soroban symbols only
//!   allow `[a-zA-Z0-9_]`, hence the underscores.
//! * The ed25519 signature is over the 32 raw hash bytes (not hex, not the
//!   pre-image).
//!
//! JS (`@stellar/stellar-sdk`) equivalent:
//!
//! ```js
//! const v = xdr.ScVal.scvVec([
//!   xdr.ScVal.scvSymbol("leak_alarm_claim_v1"),
//!   new Address(contractId).toScVal(),
//!   nativeToScVal(BigInt(alarmId), { type: "u64" }),
//!   new Address(claimant).toScVal(),
//! ]);
//! const msg = sha256(v.toXDR());            // 32 bytes
//! const sig = nacl.sign.detached(msg, secretKey64); // or Keypair.sign(msg)
//! ```
//!
//! Clients can (and should) cross-check against the `claim_message` view by
//! simulating it; it returns exactly these 32 bytes.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, xdr::ToXdr,
    Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

/// Domain separation tag for the v1 claim message.
pub const CLAIM_DOMAIN: &str = "leak_alarm_claim_v1";
pub const MAX_VARIANTS: u32 = 20;
pub const MAX_LABEL_LEN: u32 = 64;
pub const MAX_CENTRE_LEN: u32 = 64;
pub const MAX_PAGE: u32 = 50;

// TTL management (ledgers; ~5s each). Keep alarms alive ~30 days after each
// touch, topping up when fewer than ~7 days remain.
const DAY_IN_LEDGERS: u32 = 17_280;
const PERSISTENT_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const PERSISTENT_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
const INSTANCE_BUMP: u32 = 30 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No alarm with this id.
    AlarmNotFound = 1,
    /// `amount` must be > 0.
    InvalidAmount = 2,
    /// `expires_at` must be strictly in the future.
    ExpiryInPast = 3,
    /// At least one variant is required.
    NoVariants = 4,
    /// More than `MAX_VARIANTS` variants.
    TooManyVariants = 5,
    /// Two variants share the same public key.
    DuplicatePubkey = 6,
    /// `exam_label` is empty or longer than `MAX_LABEL_LEN` bytes.
    InvalidLabel = 7,
    /// A variant's `centre` is empty or longer than `MAX_CENTRE_LEN` bytes.
    InvalidCentre = 8,
    /// The alarm is no longer `Open` (already claimed or refunded).
    NotOpen = 9,
    /// Claim attempted at or after `expires_at`.
    Expired = 10,
    /// Refund attempted before `expires_at`.
    NotExpired = 11,
    /// `variant_index` is out of range.
    InvalidVariant = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Variant {
    /// Human-readable exam centre identifier.
    pub centre: String,
    /// ed25519 public key derived from this centre's wording of the paper.
    pub pubkey: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AlarmStatus {
    Open,
    Claimed,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Alarm {
    pub id: u64,
    pub issuer: Address,
    pub token: Address,
    pub amount: i128,
    pub exam_label: String,
    pub expires_at: u64,
    pub variants: Vec<Variant>,
    pub kdf_salt: BytesN<16>,
    pub status: AlarmStatus,
    pub claimant: Option<Address>,
    pub leaked_variant: Option<u32>,
    pub claimed_at: Option<u64>,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// Instance: number of alarms ever created (== highest id).
    Count,
    /// Persistent: alarm record by id.
    Alarm(u64),
}

/// Topics: `["created", alarm_id]`. Data: `{ issuer, token, amount, expires_at }`.
#[contractevent(topics = ["created"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Created {
    #[topic]
    pub alarm_id: u64,
    pub issuer: Address,
    pub token: Address,
    pub amount: i128,
    pub expires_at: u64,
}

/// Topics: `["claimed", alarm_id]`. Data: `[claimant, variant_index, centre]`.
#[contractevent(topics = ["claimed"], data_format = "vec")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claimed {
    #[topic]
    pub alarm_id: u64,
    pub claimant: Address,
    pub variant_index: u32,
    pub centre: String,
}

/// Topics: `["refunded", alarm_id]`. Data: `{ issuer, amount }`.
#[contractevent(topics = ["refunded"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Refunded {
    #[topic]
    pub alarm_id: u64,
    pub issuer: Address,
    pub amount: i128,
}

#[contract]
pub struct LeakAlarm;

#[contractimpl]
impl LeakAlarm {
    /// Lock `amount` of `token` from `issuer` against a set of variant public
    /// keys. Returns the new alarm id (ids start at 1).
    pub fn create_alarm(
        env: Env,
        issuer: Address,
        token: Address,
        amount: i128,
        exam_label: String,
        expires_at: u64,
        variants: Vec<Variant>,
        kdf_salt: BytesN<16>,
    ) -> Result<u64, Error> {
        issuer.require_auth();

        let now = env.ledger().timestamp();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if expires_at <= now {
            return Err(Error::ExpiryInPast);
        }
        let label_len = exam_label.len();
        if label_len == 0 || label_len > MAX_LABEL_LEN {
            return Err(Error::InvalidLabel);
        }
        let n = variants.len();
        if n == 0 {
            return Err(Error::NoVariants);
        }
        if n > MAX_VARIANTS {
            return Err(Error::TooManyVariants);
        }
        for i in 0..n {
            let v = variants.get_unchecked(i);
            let clen = v.centre.len();
            if clen == 0 || clen > MAX_CENTRE_LEN {
                return Err(Error::InvalidCentre);
            }
            for j in (i + 1)..n {
                if variants.get_unchecked(j).pubkey == v.pubkey {
                    return Err(Error::DuplicatePubkey);
                }
            }
        }

        let id = Self::alarm_count(env.clone()) + 1;
        let alarm = Alarm {
            id,
            issuer: issuer.clone(),
            token: token.clone(),
            amount,
            exam_label,
            expires_at,
            variants,
            kdf_salt,
            status: AlarmStatus::Open,
            claimant: None,
            leaked_variant: None,
            claimed_at: None,
            created_at: now,
        };

        env.storage().instance().set(&DataKey::Count, &id);
        save_alarm(&env, &alarm);
        bump_instance(&env);

        token::Client::new(&env, &token).transfer(
            &issuer,
            &env.current_contract_address(),
            &amount,
        );

        Created {
            alarm_id: id,
            issuer,
            token,
            amount,
            expires_at,
        }
        .publish(&env);

        Ok(id)
    }

    /// Claim the bounty by proving knowledge of a variant's private key.
    ///
    /// `signature` must be an ed25519 signature, by `variants[variant_index].pubkey`,
    /// over `claim_message(alarm_id, claimant)` (see the module-level spec).
    ///
    /// `claimant` does **not** need to authorise this call: the signature is
    /// the authorisation and it is bound to `claimant`, so any relayer can
    /// submit it and the payout can only ever go to `claimant`.
    ///
    /// NOTE: an invalid signature makes the host trap (`ed25519_verify`
    /// panics) instead of returning a contract `Error`; clients will see a
    /// generic host/crypto error for that case.
    pub fn claim(
        env: Env,
        alarm_id: u64,
        variant_index: u32,
        claimant: Address,
        signature: BytesN<64>,
    ) -> Result<(), Error> {
        let mut alarm = load_alarm(&env, alarm_id)?;
        if alarm.status != AlarmStatus::Open {
            return Err(Error::NotOpen);
        }
        let now = env.ledger().timestamp();
        if now >= alarm.expires_at {
            return Err(Error::Expired);
        }
        let variant = alarm
            .variants
            .get(variant_index)
            .ok_or(Error::InvalidVariant)?;

        let msg: Bytes = message_hash(&env, alarm_id, &claimant).into();
        // Traps on failure.
        env.crypto()
            .ed25519_verify(&variant.pubkey, &msg, &signature);

        alarm.status = AlarmStatus::Claimed;
        alarm.claimant = Some(claimant.clone());
        alarm.leaked_variant = Some(variant_index);
        alarm.claimed_at = Some(now);
        save_alarm(&env, &alarm);
        bump_instance(&env);

        token::Client::new(&env, &alarm.token).transfer(
            &env.current_contract_address(),
            &claimant,
            &alarm.amount,
        );

        Claimed {
            alarm_id,
            claimant,
            variant_index,
            centre: variant.centre,
        }
        .publish(&env);

        Ok(())
    }

    /// Return the locked funds to the issuer once the alarm has expired
    /// without being claimed.
    pub fn refund(env: Env, alarm_id: u64) -> Result<(), Error> {
        let mut alarm = load_alarm(&env, alarm_id)?;
        alarm.issuer.require_auth();
        if alarm.status != AlarmStatus::Open {
            return Err(Error::NotOpen);
        }
        if env.ledger().timestamp() < alarm.expires_at {
            return Err(Error::NotExpired);
        }

        alarm.status = AlarmStatus::Refunded;
        save_alarm(&env, &alarm);
        bump_instance(&env);

        token::Client::new(&env, &alarm.token).transfer(
            &env.current_contract_address(),
            &alarm.issuer,
            &alarm.amount,
        );

        Refunded {
            alarm_id,
            issuer: alarm.issuer,
            amount: alarm.amount,
        }
        .publish(&env);

        Ok(())
    }

    pub fn get_alarm(env: Env, alarm_id: u64) -> Result<Alarm, Error> {
        load_alarm(&env, alarm_id)
    }

    /// Number of alarms ever created. Valid ids are `1..=alarm_count()`.
    pub fn alarm_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Count).unwrap_or(0)
    }

    /// Page through alarms in creation order. `start` is a zero-based offset
    /// (offset `i` is alarm id `i + 1`); `limit` is capped at `MAX_PAGE` (50).
    /// Alarms whose storage entry has been archived are skipped.
    pub fn list_alarms(env: Env, start: u64, limit: u32) -> Vec<Alarm> {
        let mut out = Vec::new(&env);
        let count = Self::alarm_count(env.clone());
        let limit = limit.min(MAX_PAGE) as u64;
        let first = start.saturating_add(1);
        let last = start.saturating_add(limit).min(count);
        let mut id = first;
        while id <= last {
            if let Some(a) = env
                .storage()
                .persistent()
                .get::<_, Alarm>(&DataKey::Alarm(id))
            {
                out.push_back(a);
            }
            id += 1;
        }
        out
    }

    /// The exact 32 bytes a claimant must sign for `alarm_id`. See the
    /// module-level message spec.
    pub fn claim_message(env: Env, alarm_id: u64, claimant: Address) -> Result<BytesN<32>, Error> {
        if !env.storage().persistent().has(&DataKey::Alarm(alarm_id)) {
            return Err(Error::AlarmNotFound);
        }
        Ok(message_hash(&env, alarm_id, &claimant))
    }
}

fn message_hash(env: &Env, alarm_id: u64, claimant: &Address) -> BytesN<32> {
    let preimage = (
        Symbol::new(env, CLAIM_DOMAIN),
        env.current_contract_address(),
        alarm_id,
        claimant.clone(),
    )
        .to_xdr(env);
    env.crypto().sha256(&preimage).into()
}

fn load_alarm(env: &Env, id: u64) -> Result<Alarm, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Alarm(id))
        .ok_or(Error::AlarmNotFound)
}

fn save_alarm(env: &Env, alarm: &Alarm) {
    let key = DataKey::Alarm(alarm.id);
    let store = env.storage().persistent();
    store.set(&key, alarm);
    store.extend_ttl(&key, PERSISTENT_THRESHOLD, PERSISTENT_BUMP);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
}

#[cfg(test)]
mod test;
