import { describe, expect, it, vi } from 'vitest';
import { addDevice, makeUser, World } from './helpers.ts';

describe('own storage inventory', () => {
  it('checks signed references at the owner address without reading mixed-root bystanders', async () => {
    const world = new World();
    const user = makeUser(world, 'alice');
    const { engine } = addDevice(world, user);
    await engine.own!.publish();
    const index = engine.own!.index!;
    const pack = index.packs[0]!;
    await user.storage.put('notes.txt', new Uint8Array([1]));
    const get = vi.spyOn(user.storage, 'get');
    const inventory = await engine.own!.ownershipInventory();
    expect(inventory.status).toBe('ambiguous');
    expect(inventory.entries).toContainEqual(expect.objectContaining({ path: pack.file, observedHash: pack.hash, safeDelete: false }));
    expect(inventory.entries).toContainEqual({ path: 'notes.txt', disposition: 'protected', reason: 'unknown' });
    expect(get.mock.calls.map(([path]) => path)).not.toContain('notes.txt');
    await user.storage.put(pack.file, new Uint8Array([2]));
    const changed = await engine.own!.ownershipInventory();
    expect(changed.entries).toContainEqual({ path: pack.file, disposition: 'protected', reason: 'content-mismatch' });
  });

  it('rejects an index signed by another owner before fetching its references', async () => {
    const world = new World();
    const alice = addDevice(world, makeUser(world, 'alice'));
    const bob = addDevice(world, makeUser(world, 'bob'));
    await alice.engine.own!.publish();
    await bob.engine.own!.publish();
    const other = await bob.user.storage.get('index.json');
    await alice.user.storage.put('index.json', other!.data);
    const get = vi.spyOn(alice.user.storage, 'get');
    await expect(alice.engine.own!.ownershipInventory()).rejects.toThrow();
    expect(get.mock.calls.map(([path]) => path)).toEqual(['index.json']);
  });
});
