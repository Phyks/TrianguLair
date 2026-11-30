import { PreconditionFailed, type StorageAdapter } from '@triangulair/storage';

import type { StorageConfig } from './config';

/**
 * New app-owned writable storage gets an owner-specific child scope. Existing
 * configurations are deliberately not rewritten: they remain readable until
 * the user explicitly moves to a newly initialized namespace.
 */
export function ownerScopedConfig(config: StorageConfig, owner: string): StorageConfig {
  if (!owner || config.kind === 'https') throw new Error('storage: writable owner namespace unavailable');
  const scope = `owners/${encodeURIComponent(owner)}/`;
  if (config.kind === 's3') {
    const prefix = `${config.prefix}${scope}`;
    const readUrl = `${config.readUrl}${scope}`;
    return { ...config, prefix, readUrl };
  }
  return { ...config, url: `${config.url}${scope}`, readUrl: `${config.readUrl}${scope}` };
}

/**
 * Establish that this is a newly-created, empty owner namespace, rather than
 * adopting an existing directory. Listing support and server-enforced
 * conditional creation are required; an empty listing alone is not proof.
 */
export async function initializeOwnerNamespace(adapter: StorageAdapter): Promise<void> {
  if (adapter.capabilities.readOnly || !adapter.capabilities.list || !adapter.capabilities.conditionalWrites) {
    throw new Error('storage: backend cannot safely initialize an owned namespace');
  }
  const files = await adapter.list('');
  if (files.length !== 0) throw new Error('storage: owner namespace is not empty; use an explicit migration');

  const path = '.triangulair-owner-init';
  const token = new Uint8Array(32);
  const crypto = globalThis.crypto;
  if (!crypto?.getRandomValues) throw new Error('storage: secure randomness unavailable for namespace initialization');
  crypto.getRandomValues(token);
  try {
    await adapter.put(path, token, { ifNoneMatch: '*' });
  } catch (error) {
    if (error instanceof PreconditionFailed) throw new Error('storage: owner namespace already initialized');
    throw error;
  }
  const saved = await adapter.get(path, { maxBytes: token.byteLength });
  if (!saved || saved.data.byteLength !== token.byteLength || token.some((byte, i) => saved.data[i] !== byte)) {
    throw new Error('storage: namespace initialization could not be verified');
  }
  await adapter.delete(path, { ifMatch: saved.etag });
  if (await adapter.head(path)) throw new Error('storage: namespace initialization cleanup could not be verified');
  if ((await adapter.list('')).length !== 0) throw new Error('storage: namespace initialization left unexpected files');
}
