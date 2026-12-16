#![cfg(test)]
extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{self, Limits, WriteXdr},
    Address, BytesN, Env, Event as _, String,
};

const T0: u64 = 1_700_000_000;
const EXPIRY: u64 = T0 + 7 * 24 * 3600;
const AMOUNT: i128 = 5_000_0000000; // 5,000 units at 7 decimals
const MINTED: i128 = 100_000_0000000;

struct Setup<'a> {
    env: Env,
    contract: LeakAlarmClient<'a>,
    token: TokenClient<'a>,
    issuer: Address,
    keys: std::vec::Vec<SigningKey>,
}

fn signing_key(n: u8) -> SigningKey {
    SigningKey::from_bytes(&[n; 32])
}

fn pubkey(env: &Env, sk: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &sk.verifying_key().to_bytes())
}

fn centres() -> [&'static str; 3] {
    ["Lagos-Ikeja-01", "Abuja-Garki-02", "Kano-Nassarawa-03"]
}

fn variants(env: &Env, keys: &[SigningKey]) -> Vec<Variant> {
    let mut v = Vec::new(env);
    for (i, k) in keys.iter().enumerate() {
        v.push_back(Variant {
            centre: String::from_str(env, centres()[i]),
            pubkey: pubkey(env, k),
        });
    }
    v
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);

    let contract_id = env.register(LeakAlarm, ());
    let contract = LeakAlarmClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let token = TokenClient::new(&env, &sac.address());
    let issuer = Address::generate(&env);
    StellarAssetClient::new(&env, &sac.address()).mint(&issuer, &MINTED);

    let keys = std::vec![signing_key(11), signing_key(22), signing_key(33)];
    Setup {
        env,
        contract,
        token,
        issuer,
        keys,
    }
}

impl<'a> Setup<'a> {
    fn create(&self) -> u64 {
        self.contract.create_alarm(
            &self.issuer,
            &self.token.address,
            &AMOUNT,
            &String::from_str(&self.env, "WAEC 2026 Mathematics Paper 2"),
            &EXPIRY,
            &variants(&self.env, &self.keys),
            &BytesN::from_array(&self.env, &[7u8; 16]),
        )
    }

    fn sign(&self, key: &SigningKey, alarm_id: u64, claimant: &Address) -> BytesN<64> {
        let msg = self.contract.claim_message(&alarm_id, claimant);
        BytesN::from_array(&self.env, &key.sign(&msg.to_array()).to_bytes())
    }
}

/// Independent off-chain computation of the claim message using raw XDR
/// types + sha2, mirroring what a JS client would do.
fn offchain_message(contract: &Address, alarm_id: u64, claimant: &Address) -> [u8; 32] {
    let items: std::vec::Vec<xdr::ScVal> = std::vec![
        xdr::ScVal::Symbol(xdr::ScSymbol("leak_alarm_claim_v1".try_into().unwrap())),
        xdr::ScVal::Address(xdr::ScAddress::from(contract)),
        xdr::ScVal::U64(alarm_id),
        xdr::ScVal::Address(xdr::ScAddress::from(claimant)),
    ];
    let val = xdr::ScVal::Vec(Some(xdr::ScVec(items.try_into().unwrap())));
    let bytes = WriteXdr::to_xdr(&val, Limits::none()).unwrap();
    Sha256::digest(&bytes).into()
}

// ---------------------------------------------------------------- claims

#[test]
fn valid_claim_pays_claimant_and_records_centre() {
    let s = setup();
    let id = s.create();
    assert_eq!(id, 1);
    assert_eq!(s.token.balance(&s.contract.address), AMOUNT);
    assert_eq!(s.token.balance(&s.issuer), MINTED - AMOUNT);

    let claimant = Address::generate(&s.env);
    let sig = s.sign(&s.keys[0], id, &claimant);
    s.env.ledger().set_timestamp(T0 + 3600);
    s.contract.claim(&id, &0, &claimant, &sig);

    // Event: topics ["claimed", id], data [claimant, variant_index, centre].
    let expected = Claimed {
        alarm_id: id,
        claimant: claimant.clone(),
        variant_index: 0,
        centre: String::from_str(&s.env, centres()[0]),
    };
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.contract.address),
        [expected.to_xdr(&s.env, &s.contract.address)]
    );

    assert_eq!(s.token.balance(&claimant), AMOUNT);
    assert_eq!(s.token.balance(&s.contract.address), 0);

    let a = s.contract.get_alarm(&id);
    assert_eq!(a.status, AlarmStatus::Claimed);
    assert_eq!(a.claimant, Some(claimant));
    assert_eq!(a.leaked_variant, Some(0));
    assert_eq!(a.claimed_at, Some(T0 + 3600));
    assert_eq!(a.variants.get(0).unwrap().centre, String::from_str(&s.env, centres()[0]));
}

#[test]
fn claim_does_not_require_claimant_auth() {
    // Relayer flow: no auths mocked at all for the claim call.
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let sig = s.sign(&s.keys[1], id, &claimant);
    s.env.set_auths(&[]);
    s.contract.claim(&id, &1, &claimant, &sig);
    assert!(s.env.auths().is_empty());
    assert_eq!(s.token.balance(&claimant), AMOUNT);
}

#[test]
fn wrong_key_signature_fails() {
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let outsider = signing_key(99);
    let sig = s.sign(&outsider, id, &claimant);
    assert!(s.contract.try_claim(&id, &0, &claimant, &sig).is_err());

    // Valid key for variant 1, but claimed against variant 0's pubkey.
    let sig1 = s.sign(&s.keys[1], id, &claimant);
    assert!(s.contract.try_claim(&id, &0, &claimant, &sig1).is_err());

    assert_eq!(s.contract.get_alarm(&id).status, AlarmStatus::Open);
    assert_eq!(s.token.balance(&s.contract.address), AMOUNT);
}

#[test]
fn signature_for_other_claimant_fails_front_running() {
    let s = setup();
    let id = s.create();
    let honest = Address::generate(&s.env);
    let attacker = Address::generate(&s.env);
    let sig = s.sign(&s.keys[0], id, &honest);

    // Attacker copies the signature from the mempool and substitutes themselves.
    assert!(s.contract.try_claim(&id, &0, &attacker, &sig).is_err());
    assert_eq!(s.token.balance(&attacker), 0);
    assert_eq!(s.contract.get_alarm(&id).status, AlarmStatus::Open);

    // Honest claim still goes through.
    s.contract.claim(&id, &0, &honest, &sig);
    assert_eq!(s.token.balance(&honest), AMOUNT);
}

#[test]
fn signature_is_bound_to_alarm_id() {
    let s = setup();
    let id1 = s.create();
    let id2 = s.create();
    let claimant = Address::generate(&s.env);
    let sig_for_1 = s.sign(&s.keys[0], id1, &claimant);
    assert!(s.contract.try_claim(&id2, &0, &claimant, &sig_for_1).is_err());
}

#[test]
fn second_claim_fails_replay() {
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let sig = s.sign(&s.keys[0], id, &claimant);
    s.contract.claim(&id, &0, &claimant, &sig);

    assert_eq!(
        s.contract.try_claim(&id, &0, &claimant, &sig),
        Err(Ok(Error::NotOpen))
    );
    // Another variant / another claimant also blocked.
    let other = Address::generate(&s.env);
    let sig2 = s.sign(&s.keys[2], id, &other);
    assert_eq!(
        s.contract.try_claim(&id, &2, &other, &sig2),
        Err(Ok(Error::NotOpen))
    );
    assert_eq!(s.token.balance(&claimant), AMOUNT);
}

#[test]
fn claim_after_expiry_fails() {
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let sig = s.sign(&s.keys[0], id, &claimant);
    s.env.ledger().set_timestamp(EXPIRY); // boundary: now == expires_at is expired
    assert_eq!(
        s.contract.try_claim(&id, &0, &claimant, &sig),
        Err(Ok(Error::Expired))
    );
}

#[test]
fn claim_invalid_variant_index_and_unknown_alarm() {
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let sig = s.sign(&s.keys[0], id, &claimant);
    assert_eq!(
        s.contract.try_claim(&id, &3, &claimant, &sig),
        Err(Ok(Error::InvalidVariant))
    );
    assert_eq!(
        s.contract.try_claim(&42, &0, &claimant, &sig),
        Err(Ok(Error::AlarmNotFound))
    );
    assert_eq!(s.contract.try_get_alarm(&42), Err(Ok(Error::AlarmNotFound)));
}

#[test]
fn leak_attribution_picks_right_centre() {
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let sig = s.sign(&s.keys[2], id, &claimant);
    s.contract.claim(&id, &2, &claimant, &sig);

    let a = s.contract.get_alarm(&id);
    let leaked = a.leaked_variant.unwrap();
    assert_eq!(leaked, 2);
    assert_eq!(
        a.variants.get(leaked).unwrap().centre,
        String::from_str(&s.env, "Kano-Nassarawa-03")
    );
}

// ---------------------------------------------------------------- refunds

#[test]
fn refund_before_expiry_fails() {
    let s = setup();
    let id = s.create();
    s.env.ledger().set_timestamp(EXPIRY - 1);
    assert_eq!(s.contract.try_refund(&id), Err(Ok(Error::NotExpired)));
    assert_eq!(s.token.balance(&s.contract.address), AMOUNT);
}

#[test]
fn refund_after_expiry_returns_funds() {
    let s = setup();
    let id = s.create();
    s.env.ledger().set_timestamp(EXPIRY);
    s.contract.refund(&id);

    // Issuer must have authorised the refund.
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.issuer);

    assert_eq!(s.token.balance(&s.issuer), MINTED);
    assert_eq!(s.token.balance(&s.contract.address), 0);
    let a = s.contract.get_alarm(&id);
    assert_eq!(a.status, AlarmStatus::Refunded);
    assert_eq!(a.claimant, None);

    // Can't refund twice, can't claim after refund.
    assert_eq!(s.contract.try_refund(&id), Err(Ok(Error::NotOpen)));
}

#[test]
fn refund_after_claim_fails() {
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let sig = s.sign(&s.keys[0], id, &claimant);
    s.contract.claim(&id, &0, &claimant, &sig);
    s.env.ledger().set_timestamp(EXPIRY + 1);
    assert_eq!(s.contract.try_refund(&id), Err(Ok(Error::NotOpen)));
    assert_eq!(s.token.balance(&s.issuer), MINTED - AMOUNT);
}

// ---------------------------------------------------------------- creation

#[test]
fn create_alarm_validation_errors() {
    let s = setup();
    let e = &s.env;
    let label = String::from_str(e, "Exam");
    let salt = BytesN::from_array(e, &[0u8; 16]);
    let good = variants(e, &s.keys);
    let tok = &s.token.address;
    let iss = &s.issuer;

    // zero / negative amount
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &0, &label, &EXPIRY, &good, &salt),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &-5, &label, &EXPIRY, &good, &salt),
        Err(Ok(Error::InvalidAmount))
    );
    // past / present expiry
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &label, &(T0 - 1), &good, &salt),
        Err(Ok(Error::ExpiryInPast))
    );
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &label, &T0, &good, &salt),
        Err(Ok(Error::ExpiryInPast))
    );
    // no variants
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &label, &EXPIRY, &Vec::new(e), &salt),
        Err(Ok(Error::NoVariants))
    );
    // too many variants (21)
    let mut many = Vec::new(e);
    for i in 0..21u8 {
        many.push_back(Variant {
            centre: String::from_str(e, "C"),
            pubkey: pubkey(e, &signing_key(100 + i)),
        });
    }
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &label, &EXPIRY, &many, &salt),
        Err(Ok(Error::TooManyVariants))
    );
    // exactly 20 is fine
    many.pop_back();
    assert_eq!(
        s.contract
            .create_alarm(iss, tok, &AMOUNT, &label, &EXPIRY, &many, &salt),
        1
    );
    // duplicate pubkeys
    let k = pubkey(e, &s.keys[0]);
    let dup = vec![
        e,
        Variant { centre: String::from_str(e, "A"), pubkey: k.clone() },
        Variant { centre: String::from_str(e, "B"), pubkey: pubkey(e, &s.keys[1]) },
        Variant { centre: String::from_str(e, "C"), pubkey: k },
    ];
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &label, &EXPIRY, &dup, &salt),
        Err(Ok(Error::DuplicatePubkey))
    );
    // empty / oversized label
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &String::from_str(e, ""), &EXPIRY, &good, &salt),
        Err(Ok(Error::InvalidLabel))
    );
    let long = String::from_str(e, &"x".repeat(65));
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &long, &EXPIRY, &good, &salt),
        Err(Ok(Error::InvalidLabel))
    );
    let max = String::from_str(e, &"x".repeat(64));
    assert_eq!(
        s.contract.create_alarm(iss, tok, &AMOUNT, &max, &EXPIRY, &good, &salt),
        2
    );
    // empty centre
    let bad_centre = vec![e, Variant { centre: String::from_str(e, ""), pubkey: pubkey(e, &s.keys[0]) }];
    assert_eq!(
        s.contract.try_create_alarm(iss, tok, &AMOUNT, &label, &EXPIRY, &bad_centre, &salt),
        Err(Ok(Error::InvalidCentre))
    );

    // Only the two valid alarms exist and only their funds moved.
    assert_eq!(s.contract.alarm_count(), 2);
    assert_eq!(s.token.balance(&s.contract.address), 2 * AMOUNT);
}

#[test]
fn create_alarm_requires_issuer_auth_and_stores_fields() {
    let s = setup();
    let id = s.create();
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.issuer);

    // Events are per-invocation in testutils, so check right after create.
    let expected = Created {
        alarm_id: id,
        issuer: s.issuer.clone(),
        token: s.token.address.clone(),
        amount: AMOUNT,
        expires_at: EXPIRY,
    };
    let evs = s.env.events().all().filter_by_contract(&s.contract.address);
    assert_eq!(evs, [expected.to_xdr(&s.env, &s.contract.address)]);

    let a = s.contract.get_alarm(&id);
    assert_eq!(a.id, id);
    assert_eq!(a.issuer, s.issuer);
    assert_eq!(a.token, s.token.address);
    assert_eq!(a.amount, AMOUNT);
    assert_eq!(a.expires_at, EXPIRY);
    assert_eq!(a.created_at, T0);
    assert_eq!(a.kdf_salt, BytesN::from_array(&s.env, &[7u8; 16]));
    assert_eq!(a.variants.len(), 3);
    assert_eq!(a.status, AlarmStatus::Open);
    assert_eq!(a.leaked_variant, None);
    assert_eq!(a.claimed_at, None);

}

#[test]
fn create_alarm_without_auth_fails() {
    let s = setup();
    s.env.set_auths(&[]);
    let r = s.contract.try_create_alarm(
        &s.issuer,
        &s.token.address,
        &AMOUNT,
        &String::from_str(&s.env, "Exam"),
        &EXPIRY,
        &variants(&s.env, &s.keys),
        &BytesN::from_array(&s.env, &[0u8; 16]),
    );
    assert!(r.is_err());
    assert_eq!(s.contract.alarm_count(), 0);
}

// ---------------------------------------------------------------- views

#[test]
fn claim_message_matches_offchain_computation() {
    let s = setup();
    let id = s.create();
    let claimant = Address::generate(&s.env);
    let on_chain = s.contract.claim_message(&id, &claimant);
    let off_chain = offchain_message(&s.contract.address, id, &claimant);
    assert_eq!(on_chain.to_array(), off_chain);

    // Sign the off-chain bytes directly and claim with them.
    let sig = BytesN::from_array(&s.env, &s.keys[1].sign(&off_chain).to_bytes());
    s.contract.claim(&id, &1, &claimant, &sig);
    assert_eq!(s.contract.get_alarm(&id).leaked_variant, Some(1));

    // Different claimant => different message.
    let other = Address::generate(&s.env);
    assert_ne!(s.contract.claim_message(&id, &other), on_chain);
    assert_eq!(
        s.contract.try_claim_message(&99, &claimant),
        Err(Ok(Error::AlarmNotFound))
    );
}

#[test]
fn list_alarms_pagination() {
    let s = setup();
    assert_eq!(s.contract.list_alarms(&0, &10).len(), 0);
    for _ in 0..7 {
        s.create();
    }
    assert_eq!(s.contract.alarm_count(), 7);

    let p1 = s.contract.list_alarms(&0, &3);
    let ids: std::vec::Vec<u64> = p1.iter().map(|a| a.id).collect();
    assert_eq!(ids, [1, 2, 3]);

    let p2 = s.contract.list_alarms(&3, &3);
    let ids: std::vec::Vec<u64> = p2.iter().map(|a| a.id).collect();
    assert_eq!(ids, [4, 5, 6]);

    let p3 = s.contract.list_alarms(&6, &3);
    let ids: std::vec::Vec<u64> = p3.iter().map(|a| a.id).collect();
    assert_eq!(ids, [7]);

    assert_eq!(s.contract.list_alarms(&7, &3).len(), 0);
    assert_eq!(s.contract.list_alarms(&u64::MAX, &50).len(), 0);
    assert_eq!(s.contract.list_alarms(&0, &0).len(), 0);
}

#[test]
fn list_alarms_limit_capped_at_50() {
    let s = setup();
    // Keep this cheap: tiny amounts, single variant.
    let v = vec![
        &s.env,
        Variant { centre: String::from_str(&s.env, "C"), pubkey: pubkey(&s.env, &s.keys[0]) },
    ];
    for _ in 0..55 {
        s.env.cost_estimate().budget().reset_unlimited();
        s.contract.create_alarm(
            &s.issuer,
            &s.token.address,
            &1,
            &String::from_str(&s.env, "E"),
            &EXPIRY,
            &v,
            &BytesN::from_array(&s.env, &[0u8; 16]),
        );
    }
    s.env.cost_estimate().budget().reset_unlimited();
    let page = s.contract.list_alarms(&0, &1000);
    assert_eq!(page.len(), 50);
    assert_eq!(page.get(49).unwrap().id, 50);
    let rest = s.contract.list_alarms(&50, &1000);
    assert_eq!(rest.len(), 5);
}
