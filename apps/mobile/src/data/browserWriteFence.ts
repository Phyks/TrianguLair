let fenced = false;
let fenceRequested = false;
let active = 0;
let idle: (() => void) | null = null;

/** Covers async identity operations for their full lifetime, not just individual IDB calls. */
export function trackBrowserWriterOperation<T>(operation: () => T): T {
  if (fenceRequested) throw new Error('Browser writes are paused while a lifecycle transition is prepared');
  active++;
  let result: T;
  try {
    result = operation();
  } catch (error) {
    finished();
    throw error;
  }
  if (result && typeof (result as { then?: unknown }).then === 'function') {
    return (Promise.resolve(result).finally(finished) as T);
  }
  finished();
  return result;
}

function finished(): void {
  active--;
  if (active === 0) {
    idle?.();
    idle = null;
  }
}

export function assertBrowserWritesAllowed(): void {
  if (fenceRequested) throw new Error('Browser writes are paused while a lifecycle transition is prepared');
}

/** Fence actual write boundaries, then wait for already-started async writer operations. */
export async function fenceBrowserWrites(): Promise<() => void> {
  if (fenceRequested) throw new Error('Browser writes are already fenced');
  fenceRequested = true;
  if (active > 0) await new Promise<void>((resolve) => { idle = resolve; });
  fenced = true;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    fenced = false;
    fenceRequested = false;
  };
}

/** Permanent lifecycle drain: stop new identity operations and let current ones settle before close. */
export async function closeBrowserWriterOperations(): Promise<void> {
  fenceRequested = true;
  if (active > 0) await new Promise<void>((resolve) => { idle = resolve; });
  fenced = true;
}
