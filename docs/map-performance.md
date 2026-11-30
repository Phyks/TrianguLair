# Native map capacity baseline (T-416)

The app includes an opt-in, native-only disposable benchmark route. It uses the
normal `DataStore` own-document/cache APIs, `Repository.mapPins` and
`queryPlaces`, the app's `clusterPins`/`expansionZoom`, and the production
`Map.native` renderer. Nothing is seeded on ordinary launches.

## Build and open the benchmark

Install `apps/mobile` as usual, then build and install a release-mode native
app with the benchmark flag:

```sh
cd apps/mobile
EXPO_PUBLIC_TL_BUILD_SHA="$(git rev-parse HEAD)" npm run benchmark:map:android
# or, on macOS with Xcode:
EXPO_PUBLIC_TL_BUILD_SHA="$(git rev-parse HEAD)" npm run benchmark:map:ios
```

Open the app's `/benchmark/map` route on the installed release binary. On
Android, use
`adb shell am start -a android.intent.action.VIEW -d triangulair://benchmark/map`;
on iPhone, open that custom URL from a tappable link (for example, a link in a
private note).
The route refuses to seed unless `EXPO_PUBLIC_TL_MAP_BENCHMARK=1` was compiled
into the bundle. The iOS and Android route uses a fresh SQLite `:memory:`
database owned by `benchmark:owner`, not the app's encrypted/persistent
database. Every seed starts from a new empty database. It never calls sync,
writes files/credentials, or contacts a tile/OSM/provider service; the map uses
the built-in blank style. `Replace with small control` creates a fresh
100-place database and closes the full workload rather than merely hiding
records.

Controls:

1. **Seed full** provisions 10,000 own saves, 200 followed synthetic people,
   50,000 foreign cached saves, and 500 manual lists.
2. **Apply filter** toggles an actual repository text query for
   `Synthetic cached`; its timer includes selection and a committed map render.
3. **Trace** switches between the fixed clustered and dense-high-zoom traces.
   **Replay trace** applies all four camera states in order, with one second per
   state. Repeat at least five times after one warm-up.
4. **Expand first cluster** (or tap a rendered cluster) runs the app's actual
   cluster expansion calculation and camera update.
5. **Copy result JSON** copies a machine-readable run record and also logs a
   `TL_MAP_BENCHMARK_RESULT` JSON line. It identifies the schema, workload
   seed/counts, build SHA, app version, OS/version, renderer, provider mode,
   trace, viewport pin count, filter and cluster-action latencies, and
   `traceStepWallMs` (the harness's 1-second step schedule, **not** frame time
   or camera completion). Record the device model/RAM and profiler raw artifact
   location alongside the JSON; those are operator-supplied metadata.

The full workload gives every one of the 50,000 cached saves exactly one of
200 followed owner IDs (250 saves per person). The 500 lists each contain 20
existing own-save IDs. A deterministic quarter of each place set is clustered
in a distinct dense central area; the rest is city-wide synthetic data.
Validation before display checks all counts, followed-owner associations,
and list membership IDs. Seed `0x416` and schema
`triangulair-native-map-benchmark-v2` form the stable workload identifier.

## Host validation

The automated app tests seed through the same deterministic workload function
and assert counts/relationships, list membership, filter query results, map
pins, small-control isolation, owner/empty-store guards, and trace replay:

```sh
cd apps/mobile
npm ci --workspaces=false
npm run typecheck
npx vitest run src/benchmark/mapWorkload.test.ts
```

The data package's existing SQLite performance suite is a separate host
regression check (not native renderer evidence):

```sh
cd packages/data
npm ci --workspaces=false
npm run typecheck
npm run test:ci
npm run test:perf
```

## Physical-device profiling

Use a release-mode build on a lower-end Android and an iPhone. Keep the device
offline so the benchmark's blank style remains provider-independent. Record
model/RAM, OS, build SHA, renderer, workload ID, repetition number, and raw
artifact path. Capture cold launch and warm runs. Use Android Studio's System
Trace/Frame Timeline and Memory Profiler; use Xcode Instruments' Core Animation
and Allocations/VM Tracker. Do not replace profiler frame data with subjective
smoothness. Replay the same trace and run filter/cluster expansion at least
five times; report individual values and median/p95 where the tool supplies
samples. Preserve raw captures outside the repository and inspect them for
device/account metadata before sharing.

Compare frame-time distribution against 16.7 ms/frame (60 fps), and the
end-to-end filter measurement against 100 ms. The host suite's query timings
are not evidence for the UI target. Do not treat emulators, mocks, or host
timings as physical-device measurements.

## Gate status

The native harness is runnable through its measurement boundary, but no
physical reference devices or profiler tools are available in the current
environment. Android/iPhone measurements remain **pending**, and T-419 must
not treat this baseline as passed.
