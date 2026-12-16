/**
 * Claim-side matching. Pure orchestration (the KDF is injected), so it can be
 * unit-tested with fast argon2 params.
 *
 * Rules:
 *  - derive a key for EVERY variant (each centre has its own salt) and compare it
 *    byte-for-byte with THAT variant's stored pubkey; the matching variant's own
 *    index is what goes into claim(). List order is never assumed.
 *  - more than one matching variant is reported as ambiguous (should not happen:
 *    the contract rejects duplicate pubkeys, but we never guess).
 *  - attempts are tried in order (v2 first, then legacy v1 layouts); the first
 *    attempt with any match wins.
 */
export interface MatchVariant {
  centre: string;
  pubkey: Uint8Array;
}

export interface MatchAttempt<V extends number = number> {
  version: V;
  questions: string[];
  label?: string;
}

export type DerivePubkey<V extends number = number> = (
  attempt: MatchAttempt<V>,
  centre: string,
  index: number,
) => Promise<Uint8Array>;

export type MatchOutcome<V extends number = number> =
  | { status: "none"; tried: number }
  | { status: "match"; index: number; attempt: MatchAttempt<V> }
  | { status: "ambiguous"; indices: number[]; attempt: MatchAttempt<V> };

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

/** Indexes of every variant whose stored pubkey equals the key derived for it. */
export function matchingIndices(variants: readonly MatchVariant[], derived: readonly Uint8Array[]): number[] {
  if (derived.length !== variants.length) throw new Error("one derived key per variant expected");
  return variants.flatMap((v, i) => (sameBytes(v.pubkey, derived[i]!) ? [i] : []));
}

export async function matchVariants<V extends number>(
  variants: readonly MatchVariant[],
  attempts: readonly MatchAttempt<V>[],
  derive: DerivePubkey<V>,
  onProgress?: (attempt: number, variant: number) => void,
): Promise<MatchOutcome<V>> {
  for (let a = 0; a < attempts.length; a++) {
    const attempt = attempts[a]!;
    const derived: Uint8Array[] = [];
    for (let i = 0; i < variants.length; i++) {
      onProgress?.(a, i);
      derived.push(await derive(attempt, variants[i]!.centre, i));
    }
    const hits = matchingIndices(variants, derived);
    if (hits.length === 1) return { status: "match", index: hits[0]!, attempt };
    if (hits.length > 1) return { status: "ambiguous", indices: hits, attempt };
  }
  return { status: "none", tried: attempts.length };
}
