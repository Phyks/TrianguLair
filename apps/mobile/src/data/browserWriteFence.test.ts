import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';

import { assertBrowserWritesAllowed, fenceBrowserWrites, trackBrowserWriterOperation } from './browserWriteFence';
import { SqlJsDriver } from './sqljsDriver';

const SQL = await initSqlJs();

describe('browser write fence', () => {
  it('waits for delayed async operations, rejects new ones, fences direct driver writes, and resumes on failure', async () => {
    let finish!: () => void;
    const delayed = new Promise<void>((resolve) => { finish = resolve; });
    const completed: string[] = [];
    const active = trackBrowserWriterOperation(async () => {
      await delayed;
      completed.push('persisted');
    });

    let released!: () => void;
    let fenceReady = false;
    const requested = fenceBrowserWrites().then((release) => { released = release; fenceReady = true; });
    await Promise.resolve();
    expect(completed).toEqual([]);
    expect(fenceReady).toBe(false);
    expect(() => trackBrowserWriterOperation(() => completed.push('late'))).toThrow(/paused/);

    finish();
    await active;
    await requested;
    expect(completed).toEqual(['persisted']);

    const driver = new SqlJsDriver(new SQL.Database());
    expect(() => driver.run('CREATE TABLE fence_test (value TEXT)')).toThrow(/paused/);
    released();
    driver.run('CREATE TABLE fence_test (value TEXT)');
    expect(() => assertBrowserWritesAllowed()).not.toThrow();
    driver.close();
  });
});
