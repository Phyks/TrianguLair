import { describe, expect, it } from 'vitest';
import { MemoryAdapter } from '@triangulair/storage';

import { initializeOwnerNamespace, ownerScopedConfig } from './namespace';

const dav = {
  kind: 'webdav' as const, flavor: 'generic' as const, url: 'https://dav.example/TrianguLair/',
  username: 'u', password: 'p', readUrl: 'https://public.example/TrianguLair/', conditionalWrites: true,
};

describe('first writable storage namespace', () => {
  it('binds DAV and Nextcloud-style public reads to the same owner scope', () => {
    const scoped = ownerScopedConfig(dav, 'ed25519:owner/key');
    expect(scoped.kind).toBe('webdav');
    if (scoped.kind !== 'webdav') throw new Error('expected DAV');
    expect(scoped.url).toBe('https://dav.example/TrianguLair/owners/ed25519%3Aowner%2Fkey/');
    expect(scoped.readUrl).toBe('https://public.example/TrianguLair/owners/ed25519%3Aowner%2Fkey/');
  });

  it('binds S3 write prefix and public URL scope', () => {
    const scoped = ownerScopedConfig({
      kind: 's3', endpoint: 'https://s3.example', bucket: 'bucket', region: 'us-east-1',
      accessKeyId: 'a', secretAccessKey: 's', prefix: 'base/', pathStyle: true,
      readUrl: 'https://cdn.example/base/', conditionalWrites: true,
    }, 'owner');
    expect(scoped.kind).toBe('s3');
    if (scoped.kind !== 's3') throw new Error('expected S3');
    expect(scoped.prefix).toBe('base/owners/owner/');
    expect(scoped.readUrl).toBe('https://cdn.example/base/owners/owner/');
  });

  it('verifies fresh namespace initialization and rejects pre-existing foreign content', async () => {
    const fresh = new MemoryAdapter();
    await initializeOwnerNamespace(fresh);
    expect(await fresh.list('')).toEqual([]);

    const mixed = new MemoryAdapter();
    await mixed.put('unrelated.txt', new TextEncoder().encode('keep'));
    await expect(initializeOwnerNamespace(mixed)).rejects.toThrow(/not empty/);
    expect(new TextDecoder().decode((await mixed.get('unrelated.txt'))!.data)).toBe('keep');
  });

  it('fails closed when listing or conditional creation is unavailable', async () => {
    const noList = new MemoryAdapter();
    Object.defineProperty(noList, 'capabilities', { value: { ...noList.capabilities, list: false } });
    await expect(initializeOwnerNamespace(noList)).rejects.toThrow(/cannot safely initialize/);
    const noConditional = new MemoryAdapter();
    Object.defineProperty(noConditional, 'capabilities', { value: { ...noConditional.capabilities, conditionalWrites: false } });
    await expect(initializeOwnerNamespace(noConditional)).rejects.toThrow(/cannot safely initialize/);
  });
});
