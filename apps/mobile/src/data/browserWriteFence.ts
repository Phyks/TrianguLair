import {
  currentBrowserWriterGeneration,
  isBrowserWriterLeaseRequired,
  type BrowserWriteFenceState,
  type BrowserWriterGeneration,
} from './browserWriterDrain';

type OperationKind = 'operation' | 'write';

function stateFor(generation?: BrowserWriterGeneration | null): BrowserWriteFenceState {
  const owner = generation === undefined ? currentBrowserWriterGeneration() : generation;
  if (owner) return owner.writeFence;
  if (isBrowserWriterLeaseRequired()) throw new Error('Browser writer has no active origin lease');
  // Native has no origin lease, but still uses scoped cleanup waits.
  return nativeState;
}

const nativeState: BrowserWriteFenceState = {
  closing: false,
  closed: false,
  activeOperations: 0,
  activeWrites: 0,
  temporaryOwners: new Set(),
  idleWaiters: new Set(),
};

function paused(state: BrowserWriteFenceState): boolean {
  return state.closing || state.closed || state.temporaryOwners.size > 0;
}

/** Covers async identity operations for their full lifetime. */
export function trackBrowserWriterOperation<T>(
  operation: () => T,
  opts: { kind?: OperationKind; allowInFlightWrite?: boolean; generation?: BrowserWriterGeneration | null } = {},
): T {
  const state = stateFor(opts.generation);
  const kind = opts.kind ?? 'operation';
  const authorizedNestedWrite =
    kind === 'write' && opts.allowInFlightWrite && !state.closed && state.activeOperations > state.activeWrites;
  if (paused(state) && !authorizedNestedWrite) {
    throw new Error('Browser writes are paused while a lifecycle transition is prepared');
  }

  state.activeOperations++;
  if (kind === 'write') state.activeWrites++;
  let result: T;
  try {
    result = operation();
  } catch (error) {
    finished(state, kind);
    throw error;
  }
  if (result && typeof (result as { then?: unknown }).then === 'function') {
    return Promise.resolve(result).finally(() => finished(state, kind)) as T;
  }
  finished(state, kind);
  return result;
}

function finished(state: BrowserWriteFenceState, kind: OperationKind): void {
  state.activeOperations--;
  if (kind === 'write') state.activeWrites--;
  if (state.activeOperations === 0) {
    for (const resolve of state.idleWaiters) resolve();
    state.idleWaiters.clear();
  }
}

export function assertBrowserWritesAllowed(generation?: BrowserWriterGeneration | null): void {
  const state = stateFor(generation);
  if (paused(state)) throw new Error('Browser writes are paused while a lifecycle transition is prepared');
}

function waitUntilIdle(state: BrowserWriteFenceState): Promise<void> {
  if (state.activeOperations === 0) return Promise.resolve();
  return new Promise<void>((resolve) => state.idleWaiters.add(resolve));
}

/** Temporary update fence. Each caller owns an independent token; release never undoes close. */
export async function fenceBrowserWrites(): Promise<() => void> {
  const state = stateFor();
  if (state.closing || state.closed) throw new Error('Browser writer generation is closing');
  const owner = Symbol('update-write-fence');
  state.temporaryOwners.add(owner);
  try {
    await waitUntilIdle(state);
  } catch (error) {
    state.temporaryOwners.delete(owner);
    throw error;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.temporaryOwners.delete(owner);
  };
}

/** Permanent lifecycle drain for the owning lease only. It cannot be reopened by a temp release. */
export async function closeBrowserWriterOperations(): Promise<void> {
  const state = stateFor();
  state.closing = true;
  await waitUntilIdle(state);
  state.closed = true;
}
