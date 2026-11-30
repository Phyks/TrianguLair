import { beforeAll, describe, expect, it } from 'vitest';
import { ready } from '@triangulair/crypto';
import { MemoryAdapter } from '@triangulair/storage';

import { readAdapter, writeAdapter } from './adapters';
import { initializeOwnerNamespace, ownerReservation, ownerScopedConfig } from './namespace';

const owner = 'ed25519:AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE';
const dav = {
  kind: 'webdav' as const, flavor: 'generic' as const, url: 'https://dav.example/TrianguLair/',
  username: 'u', password: 'p', readUrl: 'https://public.example/TrianguLair/', conditionalWrites: true,
};

describe('first writable storage namespace', () => {
  beforeAll(async () => ready());
  it('uses the canonical safe Ed25519 key segment without percent encoding', () => {
    const scoped = ownerScopedConfig(dav, owner);
    expect(scoped.kind).toBe('webdav');
    if (scoped.kind !== 'webdav') throw new Error('expected DAV');
    expect(scoped.url).toBe(`https://dav.example/TrianguLair/owners/${owner.slice(8)}/`);
    expect(scoped.readUrl).toBe(`https://public.example/TrianguLair/owners/${owner.slice(8)}/`);
    expect(() => ownerScopedConfig(dav, 'not-an-owner')).toThrow(/invalid owner/);
  });

  it('binds S3 write prefix and public URL scope without double-encoding', () => {
    const scoped = ownerScopedConfig({
      kind: 's3', endpoint: 'https://s3.example', bucket: 'bucket', region: 'us-east-1',
      accessKeyId: 'a', secretAccessKey: 's', prefix: 'base/', pathStyle: true,
      readUrl: 'https://cdn.example/base/', conditionalWrites: true,
    }, owner);
    expect(scoped.kind).toBe('s3');
    if (scoped.kind !== 's3') throw new Error('expected S3');
    expect(scoped.prefix).toBe(`base/owners/${owner.slice(8)}/`);
    expect(scoped.readUrl).toBe(`https://cdn.example/base/owners/${owner.slice(8)}/`);
    expect(writeAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://cdn.example/base/owners/${owner.slice(8)}/owner.json`,
    );
    expect(readAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://cdn.example/base/owners/${owner.slice(8)}/owner.json`,
    );
  });

  it('routes WebDAV writes and anonymous reads through the same real adapter scope', () => {
    const scoped = ownerScopedConfig(dav, owner);
    expect(writeAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://public.example/TrianguLair/owners/${owner.slice(8)}/owner.json`,
    );
    expect(readAdapter(scoped).capabilities.publicUrl('owner.json')).toBe(
      `https://public.example/TrianguLair/owners/${owner.slice(8)}/owner.json`,
    );
  });

  it('keeps HTTPS-only read setup read-only and unscoped', async () => {
    const readOnly = { kind: 'https' as const, readUrl: 'https://read.example/' };
    expect(ownerScopedConfig(readOnly, owner)).toBe(readOnly);
    await expect(initializeOwnerNamespace(readOnly, ownerReservation(owner))).resolves.toBeUndefined();
  });

  it('creates a permanent idempotent owner reservation visible on both read paths', async () => {
    const remote = new MemoryAdapter();
    await initializeOwnerNamespace(dav, ownerReservation(owner), { write: remote, read: remote });
    await initializeOwnerNamespace(dav, ownerReservation(owner), { write: remote, read: remote });
    const record = await remote.get('owner.json');
    expect(new TextDecoder().decode(record!.data)).toBe(new TextDecoder().decode(ownerReservation(owner)));
    expect((await remote.list('')).map((f) => f.path)).toEqual(['owner.json']);
  });

  it('rejects unrelated data, another owner reservation, and an unavailable public copy', async () => {
    const unrelated = new MemoryAdapter();
    await unrelated.put('legacy.txt', new TextEncoder().encode('keep'));
    await expect(initializeOwnerNamespace(dav, ownerReservation(owner), { write: unrelated, read: unrelated })).rejects.toThrow(/unrelated/);
    expect(await unrelated.head('legacy.txt')).not.toBeNull();

    const conflict = new MemoryAdapter();
    await conflict.put('owner.json', ownerReservation('ed25519:AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI'));
    await expect(initializeOwnerNamespace(dav, ownerReservation(owner), { write: conflict, read: conflict })).rejects.toThrow(/conflicts/);

    const write = new MemoryAdapter();
    await expect(initializeOwnerNamespace(dav, ownerReservation(owner), { write, read: new MemoryAdapter() })).rejects.toThrow(/public read address/);
    // Failed read verification does not delete or overwrite the durable reservation.
    expect(await write.head('owner.json')).not.toBeNull();
  });
});
