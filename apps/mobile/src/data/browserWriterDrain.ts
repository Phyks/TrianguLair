/** Ordered by dependency: stop producers, then fence secrets, then flush/close the DB sink. */
export type BrowserWriterPhase = 'quiesce' | 'identity' | 'database';
interface DrainEntry {
  phase: BrowserWriterPhase;
  drain: () => Promise<void>;
  active: boolean;
}

const drains = new Set<DrainEntry>();
let draining: Promise<void> | null = null;

export function registerBrowserWriterDrain(phase: BrowserWriterPhase, drain: () => Promise<void>): () => void {
  const entry: DrainEntry = { phase, drain, active: true };
  drains.add(entry);
  return () => {
    entry.active = false;
    void drainBrowserWriters().catch((error: unknown) => {
      console.error('Browser writer could not drain before disposal', error);
    });
  };
}

export async function drainBrowserWriters(): Promise<void> {
  if (draining) return draining;
  const run = async () => {
    for (const phase of ['quiesce', 'identity', 'database'] as const) {
      const entries = [...drains].filter((entry) => entry.phase === phase);
      await Promise.all(entries.map((entry) => entry.drain()));
    }
    for (const entry of drains) if (!entry.active) drains.delete(entry);
  };
  const current = run();
  draining = current;
  try {
    await current;
  } finally {
    if (draining === current) draining = null;
  }
}
