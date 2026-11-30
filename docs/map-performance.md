# Native map capacity baseline (T-416)

This is a repeatable **workload generator and measurement protocol**, not a
claim that the current native map meets its capacity target. The generated
fixture is synthetic and must only be used with a disposable benchmark install.

## Generate the workload

From `apps/mobile`:

```sh
node scripts/map-benchmark.mjs /tmp/map-benchmark-workload.json
sha256sum /tmp/map-benchmark-workload.json
```

The JSON schema is `triangulair-map-benchmark-v1`. It contains 10,000 synthetic
own places, 200 synthetic followed-person records, 50,000 cached-place points,
500 lists with sampled own-place IDs, clustered and dense high-zoom camera
traces, and a 100-place control. Seed `0x416` is fixed; the output is
byte-for-byte reproducible. No location, account, or provider request is used.
The Paris-area coordinates are synthetic and are not real places.

The fixture is input data, not an app database or an import archive. Provision
it through a dedicated benchmark adapter/install; do not import it into a
personal collection. A future native driver should consume the generator's
schema without changing its seed or trace.

## Exercise the data-side control

The adjacent SQLite performance suite covers 10,000 own places, viewport and
large-area queries, list filtering, search, and cold open on Node. It is a
host-side regression check and does **not** measure React Native rendering:

```sh
cd packages/data
npm ci --workspaces=false
npm run typecheck
npm run test:ci
npm run test:perf
```

## Native measurement protocol

Run a release-mode development build on one reference lower-end Android and
one iPhone. Install a fresh disposable profile, load the generated workload
offline, and record a cold launch followed by a warmed run. Keep the basemap
provider unreachable (and separately record an online/provider-available run
only if needed); never run a provider load test. For each of the clustered,
dense-high-zoom, small-control traces, replay the listed camera states in order
with 1,000 ms transitions. Capture frame timestamps/dropped frames using the
platform profiler, process peak memory, cluster-expansion latency, and
end-to-end filter latency (user action to updated map). Record raw profiler
exports; do not infer frame rate from subjective smoothness.

Store raw artifacts outside the source tree unless they are small, synthetic,
and reviewed for device/account metadata. Report median and p95 frame time,
dropped-frame count, peak memory, and filter/expansion latency, with sample
count and warm/cold designation. Compare against 60 fps (16.7 ms/frame) and
under 100 ms filter targets. The existing host suite's 100 ms query assertion
is not evidence for the end-to-end UI target.

Each report must include:

| Field | Value |
|---|---|
| Device model / RAM | |
| OS version | |
| App build mode / build SHA | |
| Map renderer and version | |
| Workload generator SHA-256 / seed | |
| Provider state / offline status | |
| Trace / dataset / filter | |
| Cold or warm; repetitions | |
| Median / p95 frame time; dropped frames | |
| Peak app memory | |
| Filter / cluster expansion latency | |
| Raw artifact location | |
| Reviewer | |

## Gate status

No physical reference device or native profiling tool is available in the
current implementation environment. Therefore no device measurements are
reported, and the T-416 hardware measurement gate remains **pending**. The
workload generator and host-side performance suite are not substitutes.
T-419 must not treat this as a passing baseline.
