// The presale settings themselves (src/config/presale.ts): a fixed-rate presale that fills its hard cap
// must owe exactly the $LANTERN set aside for it, no more (unbacked promises) and no less (an allocation
// figure the sale can never reach). Run: npm run test:presale
import test from 'node:test';
import assert from 'node:assert/strict';
import { HARD_CAP_SOL, TOKENS_PER_SOL, TOTAL_PRESALE_TOKENS } from '../../src/config/presale.ts';
import { HARD_CAP_LAMPORTS } from '../../src/lib/presale.ts';

test('HARD_CAP_SOL × TOKENS_PER_SOL === TOTAL_PRESALE_TOKENS', () => {
  assert.strictEqual(
    HARD_CAP_SOL * TOKENS_PER_SOL,
    TOTAL_PRESALE_TOKENS,
    `HARD_CAP_SOL (${HARD_CAP_SOL}) × TOKENS_PER_SOL (${TOKENS_PER_SOL}) = ${HARD_CAP_SOL * TOKENS_PER_SOL}, but TOTAL_PRESALE_TOKENS is ${TOTAL_PRESALE_TOKENS}`,
  );
});

test('the same equality, exactly: hard cap in lamports × rate = allocation × 10^9 (no float rounding)', () => {
  assert.ok(Number.isSafeInteger(TOKENS_PER_SOL) && TOKENS_PER_SOL > 0, 'TOKENS_PER_SOL must be a whole number above 0');
  assert.ok(Number.isSafeInteger(TOTAL_PRESALE_TOKENS) && TOTAL_PRESALE_TOKENS > 0, 'TOTAL_PRESALE_TOKENS must be a whole number above 0');
  assert.strictEqual(HARD_CAP_LAMPORTS * BigInt(TOKENS_PER_SOL), BigInt(TOTAL_PRESALE_TOKENS) * 1_000_000_000n);
});
