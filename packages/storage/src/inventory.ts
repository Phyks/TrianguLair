import type { ListEntry } from './types.ts';

/**
 * Evidence supplied by the sync layer after cryptographic verification. This
 * module deliberately does not interpret filenames or attempt crypto itself.
 */
export interface VerifiedOwnership {
  owner: string;
  /** Canonical configured namespace, relative to the adapter root. */
  scope: string;
  /** Only true when every expected index version and publication-history item was checked. */
  historyComplete: boolean;
  /** Exact path -> content hash references from verified owner indexes/history. */
  referenced: ReadonlyMap<string, string>;
  /** Exact authenticated auxiliary paths, e.g. verified vault/key records. */
  auxiliary: ReadonlySet<string>;
  /** Objects verified as belonging to another owner. */
  foreign: ReadonlySet<string>;
}

export type InventoryEntry =
  | { path: string; disposition: 'owned'; evidence: 'signed-reference' | 'authenticated-auxiliary'; version: string }
  | { path: string; disposition: 'protected'; reason: 'unknown' | 'foreign' | 'out-of-scope' | 'history-incomplete' };

export interface OwnedInventory {
  status: 'complete' | 'incomplete' | 'ambiguous' | 'foreign';
  owner: string;
  scope: string;
  entries: InventoryEntry[];
  reason?: string;
}

/**
 * Classify a single completed listing without ever inferring ownership from a
 * directory or filename. `listingError` represents a failed or partial list.
 * An incomplete history protects even otherwise referenced objects.
 */
export function inventoryOwnedFiles(
  listing: readonly ListEntry[] | null,
  proof: VerifiedOwnership,
  listingError?: unknown,
): OwnedInventory {
  const entries: InventoryEntry[] = [];
  const scope = normalizeScope(proof.scope);
  if (listing === null || listingError !== undefined) {
    return { status: 'incomplete', owner: proof.owner, scope, entries, reason: 'listing-failed' };
  }
  if (!proof.historyComplete) {
    return {
      status: 'incomplete', owner: proof.owner, scope,
      entries: listing.map(({ path }) => ({ path, disposition: 'protected', reason: 'history-incomplete' })),
      reason: 'publication-history-incomplete',
    };
  }
  let hasUnknown = false;
  let hasForeign = false;
  for (const file of listing) {
    const path = file.path;
    if (!inScope(path, scope)) {
      entries.push({ path, disposition: 'protected', reason: 'out-of-scope' });
      continue;
    }
    if (proof.foreign.has(path)) {
      hasForeign = true;
      entries.push({ path, disposition: 'protected', reason: 'foreign' });
      continue;
    }
    const version = proof.referenced.get(path);
    if (version !== undefined) {
      entries.push({ path, disposition: 'owned', evidence: 'signed-reference', version });
    } else if (proof.auxiliary.has(path)) {
      entries.push({ path, disposition: 'owned', evidence: 'authenticated-auxiliary', version: file.etag });
    } else {
      hasUnknown = true;
      entries.push({ path, disposition: 'protected', reason: 'unknown' });
    }
  }
  const status = hasForeign ? 'foreign' : hasUnknown ? 'ambiguous' : 'complete';
  return { status, owner: proof.owner, scope, entries };
}

function normalizeScope(scope: string): string {
  if (scope === '') return '';
  const parts = scope.replace(/\/+$/, '').split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) throw new TypeError('Invalid inventory scope');
  return `${parts.join('/')}/`;
}

function inScope(path: string, scope: string): boolean {
  return scope === '' || path.startsWith(scope);
}
