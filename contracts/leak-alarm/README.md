# leak-alarm (Soroban contract)

This contract holds a bounty that pays out to anyone who can prove they have a leaked exam paper. The proof also shows which exam centre the leak came from.

## How it works

1. Off-chain, the issuer normalises the first two questions of each centre's paper (Question 1 and Question 2, combined in order). They run the combined text through argon2id (salted with `kdf_salt`) to get a 32-byte seed, which becomes an ed25519 keypair. Only the **public keys** go on-chain.
2. `create_alarm` locks `amount` of any Soroban token (XLM SAC, USDC SAC, …) in the contract.
3. A whistleblower with the leaked paper re-derives the private key. They sign `claim_message(alarm_id, their_address)` and submit `claim`. The contract checks the signature against `variants[variant_index].pubkey` and pays `claimant`.
4. The message binds the claimant address, so a copied signature is useless to anyone else: front-running is impossible. `claimant` does **not** need to authorise the call, so a relayer can pay the fee.
5. `leaked_variant` and the `claimed` event show which centre's wording leaked.
6. If nobody claims before `expires_at`, the issuer can call `refund`.

## API

| Function | Auth | Notes |
|---|---|---|
| `create_alarm(issuer, token, amount, exam_label, expires_at, variants, kdf_salt) -> u64` | issuer | amount > 0, expires_at > now, 1..=20 variants, unique pubkeys, label 1..=64 bytes, centre 1..=64 bytes. Ids start at 1. |
| `claim(alarm_id, variant_index, claimant, signature)` | none (the signature is the auth) | Requires the alarm to be Open and `now < expires_at`. Pays the full amount to `claimant`. |
| `refund(alarm_id)` | issuer | Requires the alarm to be Open and `now >= expires_at`. |
| `get_alarm(id) -> Alarm` | – | |
| `alarm_count() -> u64` | – | |
| `list_alarms(start, limit) -> Vec<Alarm>` | – | `start` is a 0-based offset (offset `i` = id `i+1`), and `limit` is capped at 50. |
| `claim_message(alarm_id, claimant) -> BytesN<32>` | – | The exact bytes to sign. |

Events (topics → data):
- `["created", id]` → `{issuer, token, amount, expires_at}`
- `["claimed", id]` → `[claimant, variant_index, centre]`
- `["refunded", id]` → `{issuer, amount}`

Errors (`#[contracterror]`): `AlarmNotFound=1, InvalidAmount=2, ExpiryInPast=3, NoVariants=4, TooManyVariants=5, DuplicatePubkey=6, InvalidLabel=7, InvalidCentre=8, NotOpen=9, Expired=10, NotExpired=11, InvalidVariant=12`.

**An invalid signature does not return a contract error.** `env.crypto().ed25519_verify` traps the host, so the transaction fails with a generic host error. Clients should verify locally (or simulate) before submitting.

## Claim message (v1)

```
msg = sha256( XDR( SCV_VEC[ SCV_SYMBOL("leak_alarm_claim_v1"),
                            SCV_ADDRESS(contract_id),
                            SCV_U64(alarm_id),
                            SCV_ADDRESS(claimant) ] ) )
signature = ed25519_sign(variant_secret_key, msg)   // over the 32 raw bytes
```

The tag uses underscores because Soroban symbols only allow `[a-zA-Z0-9_]`. A JS snippet is in the module docs in `src/lib.rs`. The simplest client path is to simulate `claim_message` and sign the result. `test::claim_message_matches_offchain_computation` checks that the on-chain value matches an independent build from raw XDR plus `sha2`.

## Storage

- Instance: the alarm counter.
- Persistent: `Alarm(id)`. Writes extend the TTL to about 30 days (threshold about 7 days).

## Build & test

```sh
stellar contract build      # -> target/wasm32v1-none/release/leak_alarm.wasm
cargo test
```
