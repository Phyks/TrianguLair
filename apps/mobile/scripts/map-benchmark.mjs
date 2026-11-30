#!/usr/bin/env node
/**
 * Emit a deterministic, synthetic map-capacity workload and fixed camera trace.
 * The output contains no personal data and is intentionally generated on demand.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SEED = 0x416;
const counts = { ownPlaces: 10_000, followedPeople: 200, cachedPlaces: 50_000, lists: 500 };
const rng = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const random = rng(SEED);
const point = (i, prefix) => ({
  type: 'Feature',
  id: `${prefix}-${String(i).padStart(6, '0')}`,
  geometry: {
    type: 'Point',
    coordinates: [2.25 + random() * 0.2, 48.80 + random() * 0.12],
  },
  properties: { name: `Synthetic ${prefix} ${i}`, synthetic: true },
});
const features = [];
for (let i = 0; i < counts.ownPlaces; i++) features.push(point(i, 'own'));
for (let i = 0; i < counts.cachedPlaces; i++) features.push(point(i, 'cached'));

const workload = {
  schema: 'triangulair-map-benchmark-v1',
  seed: SEED,
  generatedAt: 'deterministic',
  counts,
  followedPeople: Array.from({ length: counts.followedPeople }, (_, i) => ({
    id: `synthetic-person-${String(i).padStart(3, '0')}`,
    name: `Synthetic person ${i}`,
  })),
  lists: Array.from({ length: counts.lists }, (_, i) => ({
    id: `synthetic-list-${String(i).padStart(3, '0')}`,
    name: `Synthetic list ${i}`,
    // Deterministic membership sample; an app adapter can map these to own ids.
    members: Array.from({ length: 20 }, () => `own-${String(Math.floor(random() * counts.ownPlaces)).padStart(6, '0')}`),
  })),
  ownPlaces: { type: 'FeatureCollection', features: features.slice(0, counts.ownPlaces) },
  cachedPlaces: { type: 'FeatureCollection', features: features.slice(counts.ownPlaces) },
  trace: {
    description: 'Replay each camera state in order; use the same duration for every transition.',
    transitionMs: 1_000,
    clustered: [
      { center: [2.35, 48.86], zoom: 11 },
      { center: [2.33, 48.85], zoom: 12 },
      { center: [2.37, 48.87], zoom: 12 },
      { center: [2.35, 48.86], zoom: 11 },
    ],
    denseHighZoom: [
      { center: [2.35, 48.86], zoom: 16 },
      { center: [2.351, 48.861], zoom: 17 },
      { center: [2.349, 48.859], zoom: 17 },
      { center: [2.35, 48.86], zoom: 16 },
    ],
    smallControl: [
      { center: [2.35, 48.86], zoom: 12, ownPlaceLimit: 100 },
    ],
  },
};

const output = resolve(process.argv[2] ?? 'map-benchmark-workload.json');
writeFileSync(output, `${JSON.stringify(workload)}\n`);
process.stdout.write(`${output}\n`);
