import { describe, expect, it } from 'vitest';
import { inventoryOwnedFiles, type VerifiedOwnership } from '../src/inventory.ts';

const proof = (overrides: Partial<VerifiedOwnership> = {}): VerifiedOwnership => ({
  owner: 'ed25519:owner',
  scope: 'owners/one/',
  historyComplete: true,
  referenced: new Map([['owners/one/packs/known.bin', 'generation-1']]),
  auxiliary: new Set(['owners/one/vault.bin']),
  foreign: new Set(),
  ...overrides,
});
const file = (path: string) => ({ path, etag: 'generation-1', size: 1 });

describe('owned inventory', () => {
  it('only owns exact signed references and authenticated auxiliary paths', () => {
    const result = inventoryOwnedFiles([
      file('owners/one/packs/known.bin'),
      file('owners/one/packs/plausible.bin'),
      file('owners/one/nested/unrelated'),
      file('owners/one/vault.bin'),
      file('owners/two/packs/known.bin'),
    ], proof());
    expect(result.status).toBe('ambiguous');
    expect(result.entries.map((e) => e.disposition)).toEqual(['owned', 'protected', 'protected', 'owned', 'protected']);
  });

  it('protects every object when publication history is incomplete', () => {
    const result = inventoryOwnedFiles([file('owners/one/packs/known.bin')], proof({ historyComplete: false }));
    expect(result.status).toBe('incomplete');
    expect(result.entries[0]?.disposition).toBe('protected');
  });

  it('never treats an empty listing as ownership evidence', () => {
    expect(inventoryOwnedFiles([], proof()).status).toBe('complete');
    expect(inventoryOwnedFiles(null, proof()).status).toBe('incomplete');
  });

  it('marks a known foreign identity distinctly', () => {
    const result = inventoryOwnedFiles([file('owners/one/packs/foreign.bin')], proof({
      foreign: new Set(['owners/one/packs/foreign.bin']),
    }));
    expect(result.status).toBe('foreign');
  });
});
