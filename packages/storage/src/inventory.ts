import type { ListEntry } from './types.ts';

/** Exact evidence produced by a verifier, not inferred from storage paths. */
export interface VerifiedOwnership {
  /** Expected cryptographic owner identifier. */
  readonly owner: string;
  /** Adapter-relative prefix. Never the configured URL or bucket label. */
  readonly adapterScope: string;
  /** Paths -> expected content digest from signed owner indexes. */
  readonly references: ReadonlyMap<string, string>;
  /** Paths independently authenticated and owner-bound by a protocol verifier. */
  readonly authenticatedRecords: ReadonlySet<string>;
  /** Paths proven to belong to another owner. */
  readonly foreignPaths: ReadonlySet<string>;
  /** True only when all required current and historical indexes were verified. */
  readonly completeHistory: boolean;
}

export type InventoryEntry =
  | { path: string; disposition: 'owned'; evidence: 'signed-reference' | 'authenticated-record'; observedHash: string; expectedHash: string; generation: string | null; safeDelete: false }
  | { path: string; disposition: 'protected'; reason: 'unknown' | 'foreign' | 'out-of-scope' | 'history-incomplete' | 'missing' | 'content-mismatch' | 'invalid-path' };

export interface OwnedInventory {
  status: 'complete' | 'incomplete' | 'ambiguous' | 'foreign';
  owner: string;
  /** Normalized adapter-relative scope; empty means adapter root. */
  adapterScope: string;
  entries: InventoryEntry[];
  readonly deletionCapability: 'unsupported';
  reason?: string;
}

const HASH = /^b2b256:[A-Za-z0-9_-]{43}$/;
const VALID_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?\/)(?!.*\/\/)[^\\]+$/;

/**
 * Classify a listing using already-verified owner evidence and hashes of bytes
 * fetched by the caller. The caller must not construct proof from filenames.
 * This contract intentionally reports no safe-delete capability: no shipped
 * backend currently proves atomic exact-generation conditional deletion.
 */
export function inventoryOwnedFiles(
  listing: readonly ListEntry[] | null,
  proof: VerifiedOwnership,
  observedHashes: ReadonlyMap<string, string>,
  listingError?: unknown,
): OwnedInventory {
  const scope = normalizeScope(proof.adapterScope);
  const result = (status: OwnedInventory['status'], entries: InventoryEntry[], reason?: string): OwnedInventory => ({
    status, owner: proof.owner, adapterScope: scope, entries, deletionCapability: 'unsupported', ...(reason ? { reason } : {}),
  });
  if (!proof.owner || listing === null || listingError !== undefined) return result('incomplete', [], 'listing-failed-or-owner-missing');
  if (!proof.completeHistory) return result('incomplete',
    listing.map(({ path }) => ({ path, disposition: 'protected', reason: 'history-incomplete' })), 'publication-history-incomplete');
  const byPath = new Map(listing.map((entry) => [entry.path, entry]));
  const entries: InventoryEntry[] = [];
  let ambiguous = false;
  let foreign = false;
  // A signed reference absent from the listing is a missing expected object,
  // not evidence that the inventory is complete.
  for (const path of proof.references.keys()) {
    if (!byPath.has(path)) entries.push({ path, disposition: 'protected', reason: 'missing' });
  }
  for (const file of listing) {
    const { path } = file;
    if (!VALID_PATH.test(path)) {
      entries.push({ path, disposition: 'protected', reason: 'invalid-path' });
    } else if (!inScope(path, scope)) {
      entries.push({ path, disposition: 'protected', reason: 'out-of-scope' });
    } else if (proof.foreignPaths.has(path)) {
      foreign = true;
      entries.push({ path, disposition: 'protected', reason: 'foreign' });
    } else {
      const expected = proof.references.get(path);
      const evidence = expected !== undefined ? 'signed-reference' : proof.authenticatedRecords.has(path) ? 'authenticated-record' : null;
      if (!evidence) {
        ambiguous = true;
        entries.push({ path, disposition: 'protected', reason: 'unknown' });
        continue;
      }
      const actual = observedHashes.get(path);
      if (!actual || !HASH.test(actual) || (expected !== undefined && actual !== expected)) {
        entries.push({ path, disposition: 'protected', reason: 'content-mismatch' });
      } else {
        entries.push({ path, disposition: 'owned', evidence, observedHash: actual, expectedHash: expected ?? actual, generation: null, safeDelete: false });
      }
    }
  }
  const failed = entries.some((e) => e.disposition === 'protected');
  return result(foreign ? 'foreign' : failed ? (ambiguous ? 'ambiguous' : 'incomplete') : 'complete', entries);
}

function normalizeScope(scope: string): string {
  if (scope === '') return '';
  const parts = scope.replace(/\/+$/, '').split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || p.includes('\\'))) throw new TypeError('Invalid adapter-relative scope');
  return `${parts.join('/')}/`;
}

function inScope(path: string, scope: string): boolean {
  return scope === '' || path.startsWith(scope);
}
