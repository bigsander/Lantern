/**
 * Squads v4 multisig facts from the account's bytes, with no imports (tests and the browser both use it).
 * Layout (Anchor): 8-byte discriminator, create_key, config_authority, threshold u16, time_lock u32,
 * transaction_index u64, stale_transaction_index u64, rent_collector Option<Pubkey>, bump u8, then members
 * (32-byte key + permissions byte; bit 2 = Vote). The admin panel decodes the full account (admin/lib/squads.ts).
 */
export const SQUADS_V4_PROGRAM = 'SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf';
/** sha256("account:Multisig")[0..8] */
const MULTISIG_DISCRIMINATOR = [0xe0, 0x74, 0x79, 0xba, 0x44, 0xa1, 0x4f, 0xec];

export interface MultisigFacts { threshold: number; members: number; voters: number }

export function decodeMultisigFacts(data: Uint8Array): MultisigFacts {
  if (data.length < 99 || MULTISIG_DISCRIMINATOR.some((v, i) => data[i] !== v)) throw new Error('Not a Squads v4 multisig account.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const threshold = view.getUint16(72, true);
  let at = 94;
  at += data[at] === 1 ? 33 : 1; // rent_collector
  at += 1; // bump
  const n = view.getUint32(at, true);
  at += 4;
  if (n > 1000 || at + n * 33 > data.length) throw new Error('Unexpected Squads member list.');
  let voters = 0;
  for (let i = 0; i < n; i++) if (data[at + i * 33 + 32] & 2) voters++;
  return { threshold, members: n, voters };
}
