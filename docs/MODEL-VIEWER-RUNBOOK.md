# Model Viewer: implementation and staging runbook

## Status and boundaries

Implemented in Registry detail → **Inspect**, not a separate application. Source base `46cb85b`, branch `feat/model-viewer`; no commit/push or production swap authorized by this runbook.

Static CPU-only inspection: GGUF little-endian v2/v3, SafeTensors and verified SafeTensors index/shard sets. No model import, pickle, `trust_remote_code`, inference, GPU allocation, automatic download or model writes. Smiley study supplied product reference only; no Smiley source copied in v0.70.0 (independent implementation). Correction: Smiley is owned by Pak Risman (ParagonCorp); its source may be ported/adapted with review and credit "Adapted from Smiley (ParagonCorp)" (ggml-derived math keeps ggml MIT credit), so the missing root license file was never a blocker.

### Ownership and transport

1. Browser sends current Registry `modelId`, optional opaque `artifactId`, validated filters and inspection identity to `GET /api/models/inspect`.
2. BFF runs existing `guardApi` and re-resolves current model membership on **every request**, including candidate. Existing product uses shared-password/global registry access; no new tenant ACL is invented.
3. Server resolves Ollama tags from current catalog, `tl:` IDs from downloaded TL catalog, or speech IDs from current training jobs/located models/runtime status. Browser paths/URLs are rejected, not forwarded.
4. Authenticated internal `POST /models/inspect` runs in deployer. Parser reads **deployer's mounted model named volumes**, not Next's filesystem and not Docker archive downloads of multi-GB files.
5. Ollama tag resolves its manifest's one model layer to digest-addressed blob. TL absolute paths are accepted only from server catalog and mapped from `/root/.transformerlab/` into inspector root. HF IDs resolve existing `hub/models--owner--repo/refs/main` snapshot, offline only.

Required deployer mounts (all read-only): `tl_data:/inspect/tl:ro`, `ollama_data:/inspect/ollama:ro`; optional `vllm_hf_cache:/inspect/hf:ro`. Compose records these named-volume mounts. Server-only root overrides: `MODEL_INSPECT_TL_ROOT`, `MODEL_INSPECT_OLLAMA_ROOT`, `MODEL_INSPECT_HF_ROOT`. Never expose them as query parameters.

Backend container writable-layer HF cache is **not** the HF named volume. Catalog entry pointing there returns `ARTIFACT_NOT_IN_INSPECTOR_VOLUMES`; missing mount/cache returns explicit missing/unavailable. Do not mount entire host or copy/download weights to make UI appear successful. Saved speech SafeTensors in TL volume are supported and staging-verified.

`MODEL_INSPECT_DEPLOYER_URL` optionally separates inspector from existing deployer; same internal token applies. Without override, existing `DEPLOYER_URL`/legacy fallback is used. Dedicated staged inspector has no Docker socket, so cannot manage engines. Existing deployer continues supplying read-only speech discovery.

## Implemented behavior

- Header summary: actual file bytes, logical tensor bytes/elements, actual dtype/quant, architecture when present, metadata provenance, exact decimal integers, completeness and warnings. File bytes, logical storage, trainable parameter counts, runtime RAM and filename labels are not interchangeable.
- Real-data charts: stored bytes per group/dtype and top ten tensors. Charts have exact-byte table alternatives. Top twenty groups plus aggregate remainder; unknown-layout counts remain visible. Layer navigation intentionally lists largest groups; global name search can reach every tensor, including groups outside this list.
- Search/dtype filter/size or name sort, 50-row UI pages (API cap 100), grouped navigation, tensor selection with shape/offset/source file and storage detail. Full index never sent in summary.
- Typed metadata previews: at most 200 entries, 256-character scalar previews, allowlisted structural values only. Secret/path-like values and other values withheld; no raw tokenizer vocabulary dump. Export uses same sanitized summary.
- Histogram: deterministic uniform logical positions with endpoints, at most 2,048 decoded values. Supported F32/F16/BF16; GGUF Q8_0 uses IEEE fp16 scale times signed int8 codes. Other dtypes/quant formats are metadata-only, even when storage layout is known. Finite sample min/max/mean/population standard deviation plus NaN/+Infinity/−Infinity counts. No claim of whole-model statistics or quality.
- Compare: exact tensor-name mapping, same/changed/missing/extra declared structures, metadata previews, paginated diff, selected-tensor sampled value differences. Same structure is not equal weights. Values require same declared shape and format-family ordering; no transpose, name heuristic, cross-format layout conversion or quant-code histogram substitution.
- Dynamic inspection explicitly unsupported. Technical evidence: existing Ollama `/api/chat`, vLLM/SGLang `/v1/chat/completions` integrations (`src/lib/ollama.ts`, inference/chat adapters) expose text/usage/timing, not identity-bound activation/attention capture artifacts. No instrumentation contract or capture runner exists. No mock activation data or forward pass added.

## Safety, identity and budgets

`src/lib/model-inspector.ts::INSPECT_LIMITS` fixes budgets server-side:

| Limit | Value |
|---|---:|
| Header / manifest bytes | 32 MiB |
| Tensors per inspected set | 100,000 |
| Metadata entries | 100,000 |
| Single encoded string | 1 MiB |
| Dimensions | 8 |
| JSON nesting | 12 |
| GGUF array items | 1,000,000 |
| Visible metadata entries | 200 |
| Metadata scalar preview | 256 characters |
| Directory entries / selectable artifacts | 4,096 / 256 |
| Shards per manifest | 128 |
| Decoded sample positions | 2,048 |
| Cooperative parse budget per request | 15 seconds |
| Cached artifact sets / active inspector requests | 2 / 1 |

Reads are bounded and read-only. OS file I/O itself is not cancellable; staging memory/CPU caps provide outer resource bounds. Requests exceeding synchronous budget fail explicitly rather than spawning detached jobs. Busy requests return 429; UI retries a bounded three times. No durable/background index job is claimed.

SafeTensors validates strict JSON (duplicate keys and unsafe integer numbers rejected), dtype/shape, payload-relative offsets, exact known layout sizes, contiguous nonoverlapping payload intervals and file extent. GGUF validates magic/version, metadata types, counts, dimensions/product overflow, alignment, tensor region offsets and known block storage. Unknown GGML types preserve directory facts but storage/decoder remain unknown. File positions beyond JavaScript safe integer are refused; logical uint64 counts use bigint and serialize decimal strings.

Resolver rejects absolute/traversal/URL-like paths. Canonical paths must stay inside mounted root; opened file descriptor is revalidated through Linux `/proc/self/fd` before reads, with `O_NOFOLLOW` and regular-file checks. HF internal symlinks to blobs inside same root are permitted. Shard manifest mapping is checked in both directions; missing shards yield partial totals, not complete model. Split GGUF and standalone shard filenames report partial single-file coverage.

Identity uses device/inode/size/nanosecond mtime/ctime; includes manifest/directory and present shard identities. It is a change detector, **not cryptographic integrity proof**. Cache rechecks these identities before reuse and sampling; set checks also run after reads. Cursors bind index identity, filters, sorting and page size (compare also binds candidate). Changed artifact returns 409; refresh identity, do not silently combine pages. Full checksum before editing/promoting is out of scope because viewer never edits/promotes.

## UGM verification commands

Run from this worktree. Credentials stay in child process environment; do not echo them.

```bash
set -a
. /home/whitefall/.config/ugm/portainer.env
set +a
python3 scripts/model-viewer-stage.py inspect
python3 scripts/model-viewer-stage.py check
python3 scripts/model-viewer-stage.py build
python3 scripts/model-viewer-stage.py stage
python3 scripts/model-viewer-stage.py smoke
python3 scripts/model-viewer-stage.py evidence
```

`check` builds/runs CPU-limited UGM check image with network disabled during checks. Exact checks:

```bash
./node_modules/.bin/vitest run src/lib/model-inspector.test.ts src/lib/model-inspector-service.test.ts src/app/api/models/inspect/route.test.ts src/modules/model-registry/services/model-registry-service.test.ts src/modules/model-registry/lib/from-tl.test.ts
./node_modules/.bin/tsc --noEmit -p tsconfig.json
./node_modules/.bin/eslint src/lib/model-inspector*.ts src/app/api/models/inspect/*.ts src/modules/model-registry/components/model-inspect.tsx src/proxy.ts
```

Production build uses existing `Dockerfile.frontend` runner target on UGM, including `npm run build` and `npm run build:deployer`. No new dependency. Existing lockfile audit reports 43 findings; no unrelated automatic dependency upgrades.

First `stage` refuses existing feature names or occupied host port. Current dedicated frontend `rantai-model-viewer-stage`, inspector `rantai-model-viewer-inspector-stage`, URL `http://10.17.254.27:3107/models`. Override port only via server environment `MODEL_VIEWER_STAGE_PORT`. Isolated writes use `rantai-model-viewer-stage-data:/data`. `MODEL_VIEWER_STAGE_READ_ONLY=1` rejects non-auth API writes in proxy, including inference/model loading. Staging inspector: 768 MiB, one CPU, read-only root and model mounts, no GPU/device requests, no Docker socket. Portainer disallowed explicit container capability configuration, so helper uses permitted defaults plus read-only/no-new-privileges settings, not privilege escalation.

After a rebuild, `python3 scripts/model-viewer-stage.py recreate` checks exact feature ownership labels on both containers before recreating **only those containers**, then repeat smoke/evidence. Never restart old image and claim new source shipped. Never use this helper to replace `rantai-frontend` or stop engines. No cleanup/removal of unrelated containers, images or volumes.

`browser-auth` creates an owner-only temporary login JSON under `/tmp/opencode`; upload only to staging login and delete immediately. This is optional screenshot tooling, not an authentication bypass. Do not print file content, cookies or environment values.

## Verification evidence (2026-12-27 WIB)

- Final bounded HF-ref follow-up verified: 34 tests across five files passed; full typecheck and targeted lint clean. Production Next/deployer bundle succeeded and `/api/models/inspect` appeared in build route table. Rebuilt staging image: `sha256:516df0934538be26676ebb778b396abcf06b29a32d9f81f92eb21317e3c49c66`.
- Independent native header oracle confirmed 720 GGUF tensors and 762 SafeTensors tensors, without model imports or payload loading. Inspector measured memory 93,044,736 bytes and cumulative CPU 1,140,305,000 ns; peak memory unavailable. Limits: 805,306,368 bytes and one CPU; no device requests; model mounts read-only.
- Real GGUF: Nemotron SEA-LION v5 E4B Q8_0, GGUF v3, 720 tensors, file 8,031,239,520 bytes, known tensor storage 8,015,415,464 bytes. Actual architecture header `gemma4`, not inferred from filename.
- Real SafeTensors: saved MMS speech model, 762 tensors, 145,136,064 stored bytes; another MMS model 762; saved Whisper model 479 tensors, 483,469,824 stored bytes. No model generation performed.
- Real GGUF histogram: `blk.0.attn_k.weight`, Q8_0, 2,048 / 1,310,720 positions, all finite. Real SafeTensors sample: `decoder.conv_post.weight`, 224 / 224 positions, all finite.
- Compatible MMS sampled difference: 224 finite pairs, mean absolute difference 0.0006693859, maximum 0.004625492. These are actual weight differences, not benchmark quality numbers.
- API auth 401, browser-path input 400, staged write refusal 403, structural compare, stable post-read artifact identities, UI page 2 (720 total), group filter (17 matched), histogram and sanitized summary export verified. Full-scroll screenshot coverage uses overlapping tall captures, not just first viewport.
- Final live read-back confirmed unchanged `ghcr.io/rantai-dev/rantai-llmops-fe:v0.69.0`, image `sha256:e7f550029d1eb7c3bea0ad4ce77f89f3c4559da541774de72aaaa21f0b585aa8`. Evidence index: `/tmp/opencode/model-viewer-evidence/README.md`; seven screenshots, sanitized summary, check/build logs, smoke, oracle/resource and live read-back records.

Remaining limits are explicit capabilities, not mock implementations: no dynamic capture, no split-GGUF assembly, no decoder beyond listed formats, no implicit access to backend writable-layer caches, no arbitrary external URL/path, no weight editing or quality/inference support certification. Full repository regression suite and production promotion remain separate parent gates.

## Visual expansion — 2026-12-27 13:29 WIB

This section supersedes initial 34-test/image status above. Same branch/worktree; no dependency additions, commit, push or production promotion. Smiley behavior studied from `docs/ANALISIS-LIB-SMILEY.md` and local components; all new code independently implemented. No custom Smiley code reused in v0.70.0 (independent implementation by choice; licence is not a blocker, see correction above). Native SVG/Canvas2D sufficient; no visx/React18 bundle, forced peers or second runtime.

### Views and navigation

- **Architecture metadata diagram:** source-keyed declaration graph from actual `general.architecture` and matching architecture's numeric block/context/embedding/feed-forward/head/KV-head/expert fields. At most 64 scalar integer facts retained independently of general metadata preview truncation. Lines mean “declares”, not computation. No inferred RMSNorm, SwiGLU, attention topology, tied embeddings or defaults. Missing architecture remains explicitly unsupported; tensor names do not establish transformer architecture. Real GGUF reports `gemma4`, 42 blocks, width 2560, feed-forward width 10240, context 65536, eight query/two KV heads. Real MMS SafeTensors header lacks architecture; diagram says unknown despite registry base-model name.
- **Storage hierarchy:** native binary slice-and-dice SVG treemap; area = exact known stored bytes. Top twenty groups plus exact aggregate remainder; click/keyboard group drill-down updates existing browser. Second treemap shows only current page's tensor leaves (maximum 50), labelled as page coverage; select leaf for detail/heatmap. Unknown/zero storage has no area; existing browser preserves unknown labels. Small rectangles use native title and accessible navigation list, not clipped full labels. Global search reaches groups outside largest twenty.
- **Static decoded WEIGHT HEATMAP:** Canvas2D only, no WebGL path, texture upload, inference or GPU/model allocation. Browser graphics acceleration remains separate platform behavior. Hover/native title and arrow-key cell inspection expose exact row/column/logical index/value. Full bounded decoded-value table remains available if Canvas2D unavailable. Blue/white/red symmetric finite domain, explicit NaN/+Infinity/−Infinity colors, shared base/candidate domain and separate difference domain. Zoom reads smaller/larger exact tile at current origin; buttons or drag pan issue bounded reads at new origin. Not an overview pyramid or pooling renderer.
- **Compatible three-way view:** select candidate via existing registered-model/artifact controls, enable base/candidate/difference checkbox, read tile. Both model identities displayed; same declared shape/name and format ordering required. Difference = candidate − base. Nonfinite pair produces explicit `NaN`, not silent zero; no cross-format transpose/alignment heuristics. Quality/equivalence not inferred.

### Tile API and coordinates

Authenticated existing BFF: `GET /api/models/inspect?action=tile&modelId=...&artifactId=...&inspectionId=...&tensor=...&plane=0&row=1&col=2&rows=3&cols=3`. Candidate additionally supplies `candidateId`, `candidateArtifactId`, `candidateInspectionId`; BFF re-resolves both registry memberships. IDs are not paths. Internal authenticated deployer reparses query before reading.

- `row`, `col`, `plane`: canonical nonnegative decimal strings, maximum twenty digits; checked with bigint against actual dimensions. No unsafe-number conversion for logical coordinates. `rows`, `cols`: integers 1–64; at most 4,096 returned cells per model. Requested rectangle must fit; API rejects overrun rather than implicit padding. UI explicitly clamps requested edge to remaining dimensions.
- SafeTensors: last dimension is contiguous column axis; penultimate is row axis. Remaining leading axes selected by flat plane index, unraveled last-fastest. GGUF: dimension 0 is contiguous column axis, dimension 1 row axis; remaining dimensions unraveled first-fastest. API returns axis numbers, outer indices, matrix shape, plane count, row stride and first logical element. Rank one uses synthetic row; scalar uses 1×1; empty tensors have no tile.
- Logical index = `plane * matrixRows * matrixCols + row * matrixCols + col`; each displayed row advances `matrixCols` logical elements. For `[1,32,7]` SafeTensors, plane 0 / row 1 / column 2 begins at logical 9. For GGUF `[2560,512]`, row 0 / column 16 begins at logical 16. Shapes retain original file ordering; no transpose implied.
- Read only intersecting contiguous physical blocks per row. F32/F16/BF16 share existing sample decoder; GGUF Q8_0 reads fp16 scale plus signed int8 code for each block. Boundary Q8_0 reads may include undisplayed neighboring codes; response reports physical bytes separately. At most 16,384 physical bytes for one F32 tile, 32,768 for paired F32 tiles. Headers/index cache retain earlier bounded budgets. No full-tensor payload load or sparse histogram reshaping.
- Descriptor containment, regular-file validation, safe absolute file-position checks, before/after file fingerprints, shard-set checks and 15-second cooperative read budget remain. Base identity mandatory; candidate identity mandatory for paired tile. Concurrent inspector requests still serialized. Unsupported dtype returns `UNSUPPORTED_DTYPE`; incompatible shape/order rejected. No arbitrary paths/URLs, artifacts writes, external downloads or model execution.

### Final UGM checks and real outcomes

```bash
./node_modules/.bin/vitest run src/lib/model-inspector*.test.ts src/app/api/models/inspect/route.test.ts src/modules/model-registry/services/model-registry-service.test.ts src/modules/model-registry/lib/from-tl.test.ts
./node_modules/.bin/tsc --noEmit -p tsconfig.json
./node_modules/.bin/eslint src/lib/model-inspector*.ts src/app/api/models/inspect/*.ts src/modules/model-registry/components/model-inspect*.tsx src/proxy.ts
```

Execute only through existing `python3 scripts/model-viewer-stage.py check` Portainer route on UGM, not local. **46 tests across six files passed**, full typecheck and targeted lint clean. Additional fixtures cover non-square/higher-rank mapping, scalar/vector/empty shapes, Q8_0 block boundaries, F16/BF16/nonfinite cells, candidate mismatch/identity, unsafe coordinates/duplicates/path rejection, maximum tile bytes, opened-file containment and treemap area geometry. Existing worker parser fixtures preserved.

Production Next build and deployer bundle succeeded. Current staged image `sha256:a862c40f573ae0727e91d6aedc4a9942ef51492920c4c68a4734c3c80ef1608c`, same two dedicated containers/port 3107. Two extra test fixtures and docs followed runtime build; final check covered them; no runtime code changed after captures/build.

Real smoke read tiles on two GGUF and three saved SafeTensors artifacts, including BF16, tested stale identity/oversized tile/out-of-bounds/auth/path/write negatives, unchanged post-read identities and exact compatible difference cells. `python3 scripts/model-viewer-stage.py tile-evidence` independently validates real F32 header offsets/reads and Q8_0 physical-block decode; GGUF oracle uses API-declared tensor offset, not an independently parsed full directory. Existing `evidence` independently confirms 720 GGUF/762 SafeTensors header counts. No model imports or inference.

Browser verified actual Q8_0 32×32 tile (1,088 physical bytes), zoom to 16×16, pan to column 16 (544 bytes), hover/keyboard logical-index readout; MMS 224-cell base/candidate/difference (896 bytes/model), exact 3×3 tile at row 1/column 2 (36 bytes/model), coordinate table and drag pan to row 5/column 1. Canvas2D contexts verified without WebGL. Final browser document had no console errors or failed requests. All ten delivered screenshots inspected; no section horizontal overflow, full panels retained through overlapping scroll captures. Original PNGs are 3200×7680 physical pixels at 1600×3840 CSS viewport.

Evidence index: `/tmp/opencode/model-viewer-visual-evidence/README.md`. Final memory observation 107,749,376 bytes; cumulative CPU 3,010,522,000 ns; peak unavailable. Memory cap 805,306,368 bytes, one CPU; no device requests/Docker socket, read-only model mounts. Not latency/throughput or peak-memory benchmark. Final live read-back remains `ghcr.io/rantai-dev/rantai-llmops-fe:v0.69.0`, digest `sha256:e7f550029d1eb7c3bea0ad4ce77f89f3c4559da541774de72aaaa21f0b585aa8`.

Remaining gates: parent independent verification and full repository regression suite (not run). Dynamic activations/attention, model mutation/editor, unsupported dtypes, inferred execution topology, split-GGUF assembly and automatic writable-layer cache access remain unsupported/not authorized. Staging kept running for parent; no unrelated services restarted.


## Phase 1 Smiley integration (1A + 1B + 1C) & hardening — 2026-12-29 WIB

### Hardening & dependencies

- Separated dedicated `model-inspector` service (`rantai-model-inspector`) in `docker-compose.portainer.yml` without `/var/run/docker.sock`, read-only rootfs, `no-new-privileges`, 768 MiB / 1 CPU cap, and read-only named model mounts (`tl_data`, `ollama_data`, `vllm_hf_cache`); exposed `MODEL_INSPECT_DEPLOYER_URL` on `rantai-frontend`.
- Added React 19 / Alpine ARM64-compatible pure JS/TS libraries (locked via UGM `node:22-alpine`, no `--legacy-peer-deps`): `echarts@^6.1.0` (modular `echarts/core` Canvas2D only via lazy `next/dynamic`), `d3-hierarchy@^3.1.3` (+ `@types/d3-hierarchy`), `@tanstack/react-virtual@^3.15.5`.
- Replaced red 422 alert on `INSPECTION_UNAVAILABLE_IN_DEMO` with a neutral static-demo status panel in `model-inspect.tsx`.

### Implemented Phase 1 features

- **1A — Model Viewer Plus (`src/lib/model-inspector*.ts`, `src/modules/model-registry/components/model-inspect*.tsx`):**
  - Added exact GGUF decoders (`Q4_0`, `Q5_0`, `Q4_K`, `Q6_K`) alongside `F32/F16/BF16/Q8_0` for both `sample` and `tile` reads.
  - Extended bounded sample statistics with `l2Norm`, `rms`, `nearZeroCount/Fraction`, `outlierCount (>4σ)`, `quantiles (p01/p05/p50/p95/p99)`, and `effectiveBitsPerWeight` (per tensor and model summary).
  - Added sanitized bounded `TokenizerCard` (GGUF header model/pre/vocab count/special tokens/chat template without vocab dump; read-only SafeTensors `tokenizer_config.json` ≤1 MiB).
  - Added virtualized `LayerRoleMatrix` (derived from indexed tensor names, zero extra disk reads, click-to-select tensor).
  - Upgraded `storageTreemap` to `d3-hierarchy` squarified layout with bigint-safe relative weights; updated heatmap diverging palette for light/dark readability.
  - Added opt-in `action=health` Bounded Layer Health Scan (≤64 strided tensors, 256 positions/tensor, ≤8 MiB physical read cap, 15 s deadline).
- **1B — Monitoring Analytics (`src/lib/traces-analytics.ts`, `src/lib/engine-metrics-history.ts`, `GET /api/traces/analytics`, `monitoring-analytics.tsx`):**
  - Server-side `p50/p95/p99` TTFT/total/decode/tok/s, prefill-vs-decode phase split, time-series buckets, per-`(engine, model)` breakdown, and in-memory Prometheus `/metrics` ring buffer (360 snapshots). Unmeasured values remain `null` (`—`).
- **1C — Runtime Console & Session Inspector (`GET /api/serve/console`, `runtime-console.tsx`, `session-inspector-drawer.tsx`, `session-inspector.ts`):**
  - Added `Traces | Analytics | Runtime Console` `SegmentedTabs` on `/monitoring` (`?tab=`).
  - Added read-only Runtime Console grouping configured engines, resident models (Ollama `/api/ps` VRAM/context), available models, capabilities, and Prometheus metrics behind `guardApi`.
  - Added Playground session filter, `Inspect` toolbar/sidebar trigger, slide-over `SessionInspectorDrawer` (turn telemetry, aggregated tokens/tok/s/p95 TTFT, JSON & Markdown export), optional per-turn `engine`/`model` on `ChatMetrics`, and consistent `—` formatting in `chat-area.tsx`.

### Verification evidence (UGM, 2026-12-29 WIB)

- **Full repo regression:** 245/245 test files passed (**3,324 passed, 5 skipped, 0 failed**).
- **Targeted Phase 1 + Inspector + Playground suite:** 10/10 files passed (74 tests), including binary unit tests for `Q4_0`/`Q5_0`/`Q4_K`/`Q6_K`, tokenizer sanitization, layer matrix, bounded health scan, analytics percentiles/null discipline, analytics API auth, and session inspector.
- **Static & build gates:** `tsc --noEmit` 0 errors, targeted `eslint` 0 errors, `node scripts/check-vercel-limits.mjs` OK, production `next build` + `build:deployer` succeeded on UGM.
- **Staging image:** `rantai-llmops-fe:model-viewer-stage`, digest `sha256:ea3268e0487cec2b89e10e981058ee38bb35217d4cbdc7c3bb65eb09000d3942`, running at `http://10.17.254.27:3107` (`rantai-model-viewer-stage` + `rantai-model-viewer-inspector-stage`, 154 MiB observed / 768 MiB cap, `:ro` model mounts, no Docker socket/GPU).
- **Real UGM live smoke:**
  - Unauthenticated `/api/traces/analytics` and `/api/serve/console` → `401`.
  - Real `Nemotron-SEA-LION-v5-E4B-GGUF:Q8_0`: GGUF v3, `8.5292 bpw`, 42 layers × 10 roles, `vocabSize: 262144`, sanitized `chatTemplate` present; bounded health scan read 64 tensors in `299,536 B` (≤8 MiB cap), `0` nonfinite.
  - Real mixed-quant model `rantai-e2e-ok-muf17k0e-f7c2ce1d:latest`: `Q5_0` `blk.0.attn_k.weight` decoded 2,048 samples (`rms=0.0811`, `5.50 bpw`) and 4×4 tile (`88 B`).
  - Existing 5-model smoke + independent header oracle (720 GGUF / 762 SafeTensors) + independent F32/Q8_0 tile oracle all passed.
- **Production unchanged:** live `rantai-frontend` remains `ghcr.io/rantai-dev/rantai-llmops-fe:v0.69.0` (`sha256:e7f550029d1eb7c3bea0ad4ce77f89f3c4559da541774de72aaaa21f0b585aa8`). No commit/push performed.


## Phase 2 Smiley integration (2A + 2B + 2C + 2D) — 2026-12-29 WIB

### Implemented Phase 2 features

- **2A — Model Fit & Engine Compatibility Estimator (`src/lib/model-fit.ts`, `src/modules/model-registry/components/model-fit-estimator.tsx`, wired into `CompatibilityTab`):**
  - Transparent memory estimate combining actual artifact/registry weight bytes, header-derived KV cache (`2 × layers × kvHeads × headDim × contextLen × kvDtypeBytes` when dimensions exist, else `—`), and runtime overhead against live `/api/serve/capacity` host memory, plus 4-engine format compatibility table (`Ollama`, `Peregrine (CPU)`, `vLLM`, `SGLang`). Explicitly labeled as **Estimated**.
- **2B — Unified Benchmark Leaderboard (`src/lib/benchmark-leaderboard.ts`, `GET /api/evals/leaderboard`, `src/modules/evals/components/benchmark-leaderboard.tsx`, 4th tab under Benchmarks in `evals-page.tsx`):**
  - Unifies completed LM-Eval jobs, Peregrine CPU benchmarks, Grounding evaluations, and observed serving speed with explicit comparability contract flags (`Partial coverage`, `No stderr reported`, `Unspecified dtype`, `request error(s)`, `Speed only`), sortable table, and lazy ECharts Canvas2D quality-vs-speed chart.
- **2C — Linux Diagnostics & Capability Matrix (`GET /models/inspect/health` in deployer, `GET /api/settings/diagnostics`, `src/modules/settings/components/system-diagnostics.tsx`, wired into `SettingsPage`):**
  - Read-only Linux ARM64/x86 diagnostics: host RAM/disk/CPU load, Linux `/proc/meminfo` swap pressure warning (`>=85%`), boolean-only Model Inspector mount & no-Docker-socket isolation check, and inference engine capability matrix.
- **2D — 2D Row/Column Weight Norm & Outlier Profile (`readWeightProfile` / `action=profile`, `WeightProfilePanel`):**
  - Opt-in bounded strided 2D sample (≤64×64 = 4,096 cells at plane 0) computing per-row and per-column RMS, max `|w|`, and nonfinite counts, rendered via lazy ECharts Canvas2D + accessible table. No 3D WebGL or dynamic activation claims.

### Verification evidence (UGM, 2026-12-29 WIB)

- **Full repo regression:** 248/248 test files passed (**3,330 passed, 5 skipped, 0 failed**).
- **Targeted Phase 1 + Phase 2 suite:** 13/13 files passed (80 tests), adding `model-fit.test.ts`, `benchmark-leaderboard.test.ts`, `settings/diagnostics/route.test.ts`, and 2D profile + `inspectHealth` tests.
- **Static & build gates:** `tsc --noEmit` 0 errors, targeted `eslint` 0 errors, `check:vercel` OK, `git diff --check` clean, production `next build` + `build:deployer` succeeded on UGM.
- **Staging image:** `rantai-llmops-fe:model-viewer-stage`, digest `sha256:373fc51de5b34a794685755cd8bbd74c2ead74ce7b2e05fcfa15e4df44d55cad`, live at `http://10.17.254.27:3107` (inspector observed 120.4 MiB / 768 MiB cap, `:ro` model mounts, no Docker socket/GPU).
- **Real UGM Phase 2 live smoke:**
  - Unauthenticated `/api/evals/leaderboard` and `/api/settings/diagnostics` → `401`.
  - `/api/evals/leaderboard`: returned **29 real historical entries** (`Cache-Control: no-store`).
  - `/api/settings/diagnostics`: verified `linux / arm64`, live swap pressure `100%` (`swapWarning: true`), inspector isolation `dockerSocketMounted: false` with `ollama: true, tl: true`, `ollama` online.
  - `action=profile` on real `Nemotron-SEA-LION-v5-E4B-GGUF:Q8_0` `blk.0.attn_k.weight` (`512×2560`): sampled `64×64` (4,096 cells) in `139,264 B`, `row0Rms=0.02135`, `row0MaxAbs=0.04597`.
  - Existing 5-model smoke + independent header/tile oracles all passed.
- **Production unchanged:** `ghcr.io/rantai-dev/rantai-llmops-fe:v0.69.0` (`sha256:e7f550029d1eb7c3bea0ad4ce77f89f3c4559da541774de72aaaa21f0b585aa8`). No commit/push performed.


### Staging browser visual verification (2026-12-29 WIB)

Captured and visually inspected 11 desktop screenshots (`1440×1200`) on `http://10.17.254.27:3107` covering all Phase 1 and Phase 2 views with real UGM artifacts, zero console errors, zero horizontal overflow, and temporary owner-only login payload deleted immediately after authentication:

- `/tmp/opencode/model-viewer-phase12-evidence/01-phase1a-tokenizer-layermatrix.png`
- `/tmp/opencode/model-viewer-phase12-evidence/02-phase1a-squarified-treemap.png`
- `/tmp/opencode/model-viewer-phase12-evidence/03-phase1a-health-scan.png`
- `/tmp/opencode/model-viewer-phase12-evidence/04-phase1a-extended-stats-histogram.png`
- `/tmp/opencode/model-viewer-phase12-evidence/05-phase2d-heatmap-2d-norm-profile.png`
- `/tmp/opencode/model-viewer-phase12-evidence/06-phase2a-model-fit.png`
- `/tmp/opencode/model-viewer-phase12-evidence/07-phase1b-monitoring-analytics.png`
- `/tmp/opencode/model-viewer-phase12-evidence/08-phase1c-runtime-console.png`
- `/tmp/opencode/model-viewer-phase12-evidence/09-phase1c-session-inspector.png`
- `/tmp/opencode/model-viewer-phase12-evidence/10-phase2b-evals-leaderboard.png`
- `/tmp/opencode/model-viewer-phase12-evidence/11-phase2c-settings-diagnostics.png`

## Extra GGUF quant decoders — 2027-01-01

- Added exact decoders `Q4_1`, `Q5_1`, `Q2_K`, `Q3_K`, `Q5_K` (ggml `dequantize_row_*` layouts) to `decodeQuantValue`. Supported GGUF decoders are now `F32`, `F16`, `BF16`, `Q8_0`, `Q4_0`, `Q4_1`, `Q5_0`, `Q5_1`, `Q2_K`, `Q3_K`, `Q4_K`, `Q5_K`, `Q6_K`. `Q8_1`/`Q8_K` (intermediate types) and all `IQ*` types stay unsupported (metadata-only).
- Verified against the official `gguf` Python package (`gguf.quants.dequantize`): 300 random blocks per type, every position, plus a 4-block fixture in `src/lib/__fixtures__/gguf-quant-reference.json` asserted by `src/lib/model-inspector-quants.test.ts`.
