/** Lifecycle drains registered by the personal-app writers before the origin lease is released. */
const drains = new Set<() => Promise<void>>();

export function registerBrowserWriterDrain(drain: () => Promise<void>): () => void {
  drains.add(drain);
  return () => {
    // Begin draining on disposal, but keep it registered until it settles so a
    // parent lease release cannot race the database commit.
    const pending = drain().catch((error: unknown) => {
      console.error('Browser writer could not drain before disposal', error);
      throw error;
    });
    void pending.finally(() => drains.delete(drain)).catch(() => {});
  };
}

export async function drainBrowserWriters(): Promise<void> {
  await Promise.all([...drains].map((drain) => drain()));
}
