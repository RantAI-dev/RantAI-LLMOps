# Rencana Integrasi Fitur Smiley ke RantAI-LLMOps

**Tanggal:** 28 Desember 2026 (WIB)  
**Basis kode:** `RantAI-LLMOps` (`v0.69.0`, commit `46cb85b`) + worktree `feat/model-viewer` (staged di `10.17.254.27:3107`)  
**Sumber audit:** Audit visual aplikasi asli Smiley `1.6.0` di UGM (`smiley-ugm-deploy/visual-audit/summary.json`, 362 screenshot, 10 menu utama, 10 tab Explorer, 17 subtab Weights, 85 lesson) + `docs/ANALISIS-LIB-SMILEY.md` + `docs/MODEL-VIEWER-RUNBOOK.md` + `docs/ROADMAP.md`.

---

## 1. Ringkasan Eksekutif & Prinsip Arsitektur

**Keputusan inti:** Integrasikan **kapabilitas terpilih** dari Smiley secara bertahap sebagai modul/ekstensi native di dalam RantAI-LLMOps — **bukan** menggabungkan aplikasi desktop Tauri/Xvfb/SQLite Smiley ke produksi LLMOps.

Lima prinsip yang wajib dijaga di setiap fase:

1. **Satu Control Plane & Satu UI:** RantAI-LLMOps (Next.js 16 App Router + React 19 BFF → Transformer Lab / Deployer / Inference Engines) tetap satu-satunya antarmuka dan sumber kebenaran. Tidak menambah dashboard, database session, atau chat app kedua.
2. **Jangan Bangun Ulang yang Sudah Ada:** Sebagian besar nilai Smiley (*Learn 85 lesson*, *Playground Compare*, *Markdown replies*, *Model Viewer Inspect + Treemap + Weight Heatmap*) **sudah ada** di `v0.69.0` atau sudah selesai di staging `feat/model-viewer`. Rencana ini hanya mengerjakan **delta yang benar-benar bernilai**.
3. **Kepatuhan Lisensi & Kredit:** Smiley dimiliki oleh Pak Risman (ParagonCorp), sehingga **source Smiley (termasuk `src-tauri/`, `ui/`, `ui-src/labviz/`) boleh di-port/diadaptasi ke LLMOps** dengan review dan kredit (`Adapted from Smiley (ParagonCorp)`; konten Learn memakai `Adapted from Smiley Learn (ParagonCorp)`). Matematika turunan ggml tetap membawa kredit ggml (MIT). *(Catatan koreksi: versi awal dokumen ini menyatakan source non-Learn belum berlisensi terverifikasi dan dilarang disalin; pernyataan itu sudah tidak berlaku. Kode viewer di v0.70.0 memang ditulis independen, tetapi itu pilihan, bukan larangan.)* Library upstream hanya bila berlisensi jelas (MIT/ISC) dan kompatibel React 19.
4. **Kejujuran Data & Disiplin Pengukuran:** Nilai yang tidak tersedia ditampilkan `—`, bukan `0`. Bedakan tegas antara data **terukur** (*real*), **sampel terbatas** (*bounded sample*), **estimasi** (*estimated*), dan **belum didukung** (*unsupported*). Jangan tampilkan fixture sintetis atau aktivasi/benchmark palsu di produksi.
5. **Keamanan & Isolasi Resource:** Semua rute API wajib lewat `guardApi` / `src/proxy.ts`. Browser hanya mengirim ID terdaftar, bukan path filesystem atau URL bebas. Volume model tetap **read-only (`:ro`)**, inspector tanpa Docker socket/GPU, dan mutasi bobot hanya di worker sandbox terisolasi.

---

## 2. Pemetaan Audit Smiley (362 Screenshot) vs Kondisi Aktual LLMOps

| # | Area Smiley (Audit) | Verdict Audit | Status di LLMOps Saat Ini (`v0.69.0` + `feat/model-viewer`) | Keputusan Integrasi |
|---|---|---|---|---|
| 1 | **Learn (85 lesson)** | P2 (edukasi terpisah) | **SUDAH LIVE di `v0.68.0` (`src/modules/learn/`, `/learn`)** — seluruh 85 lesson Track A–W, 272+ latihan, micro-transformer & figur interaktif sudah terintegrasi penuh. | **Jangan duplikasi.** Cukup sinkronisasi/perbaikan minor bila diperlukan. |
| 2 | **Explore: Structure + Metadata** | P1 (layak diambil) | **SUDAH STAGED di `feat/model-viewer`** (`model-inspect.tsx`, `model-inspect-visuals.tsx`, `model-inspector*.ts`, `src/deployer/server.ts`) — header GGUF/SafeTensors, SVG Architecture diagram, SVG Treemap, Tensor browser, sanitized metadata. | **Promosikan `feat/model-viewer` (Fase 0)** + lengkapi **Layer×Role Matrix Grid** & **Tokenizer/Chat Template card** (Fase 1A). |
| 3 | **Explore: Quality / Statistics card** | P1 (layak, batasi biaya) | **SEBAGIAN STAGED di `feat/model-viewer`** — bounded histogram (≤2.048 titik) & Canvas2D weight heatmap (≤64×64 tile) untuk `F32/F16/BF16/Q8_0` + 3-way diff. | **Lengkapi di Fase 1A:** tambah statistik bounded (L2/RMS/sparsity/outliers/quantiles/bpw), perluas decoder `Q4_0/Q4_K/Q5_0/Q6_K`, dan opt-in Layer Health Scan berbudget ketat (≤8 MiB). |
| 4 | **Analytics (Speed, Latency, TTFT, RSS, Phase Split)** | P1 (adaptor telemetry) | **DASAR ADA di `/monitoring`** (`src/modules/traces/traces-page.tsx`, `engine-load.tsx`, `inference-log-store.ts`) — baru 4 KPI rata-rata, tabel trace, dan snapshot Prometheus 5 detik (tanpa tren/percentile). | **Integrasikan di Fase 1B:** tab **Analytics** di `/monitoring` memakai data nyata `inference-log.jsonl` + ring-buffer `EngineLoad` (p50/p95/p99, phase split, tren waktu, breakdown model/engine). |
| 5 | **Console + Sessions** | P1 (adaptor) | **DASAR ADA:** `/api/serve/info`, `EngineLoad`, dan `/api/conversations` (`conversations-server.ts`) sudah ada, tetapi belum ada tampilan grouping runtime engine×model & session inspector drawer dengan metrik per turn. | **Integrasikan di Fase 1C:** **Runtime Console** read-only di `/monitoring` + **Session Inspector Drawer** di `/playground` lewat adaptor milik LLMOps (bukan console Smiley tanpa auth). |
| 6 | **Model Catalog + Fit + Engine Compatibility** | P2 (selektif) | **SEBAGIAN ADA:** `/models` (Registry), `/hub` (HF search/download), dan `HostCapacity` (`/deploy`). Belum ada kalkulator VRAM/RAM fit & compatibility matrix per model. | **Integrasikan di Fase 2A:** kalkulator fit berbasis hardware aktual + metadata file aktual (label **Estimasi**), bukan salin 248 katalog statis Smiley. |
| 7 | **Compare + Benchmarks** | P2 (konsep, perlu isolasi) | **SEBAGIAN ADA:** `Playground > Compare` (`?tab=compare`), `Evals > Benchmarks / Compare / Retention`, `Deploy > CPU/Edge` (`cpu-bench-store.ts`). Belum ada leaderboard terpadu akurasi+kecepatan & concurrency sweep. | **Integrasikan di Fase 2B:** **Unified Leaderboard + History Detail** & worker sweep terisolasi dengan kontrak comparability ketat (dataset hash, warmup, quant identity). |
| 8 | **Settings (Engines, Hardware, Storage, Diagnostics)** | P2 (ambil pola saja) | **DASAR ADA:** `/settings` (`settings-page.tsx`, `hf-token-field.tsx`) & `/deploy` (`engine-status.tsx`, `host-capacity.tsx`). Belum ada panel diagnostics terpadu khusus Linux Docker/ARM64. | **Integrasikan di Fase 2C:** tab/section **Diagnostics & Capability Matrix** di `/settings` (konektivitas engine, status volume `:ro`, disk/RAM/swap/GPU, versi image). |
| 9 | **Explore: Map (6 mode neuron)** | P2 (belum terbukti data) | **BELUM ADA.** Di Smiley sendiri 3D empty state memunculkan `NaN` dan backend-nya diblokir gateway. | **Integrasikan hati-hati di Fase 2D:** mulai dari **2D Layer/Channel Norm & Outlier Profile** (weight-only, bounded, tanpa 3D WebGL). Dynamic activation tetap `unsupported`. |
| 10 | **Explore: Weights (17 subtab) + Agent + Tune + Versions** | P3 (riset / tunda) | **TERENCANA di `ROADMAP.md` Prioritas 1 (Tahap W0–W6)** — Weight-Space Programming dengan sandbox worker + held-out eval gate. | **Fase 3A (Sandbox/Riset saja):** jangan expose 17 subtab mentah. Ikuti gerbang W0–W6 dengan pemisahan Base `:ro` vs Candidate writable + independent eval gate. |
| 11 | **Explore: Quantise + Slim** | P3 (riset / sandbox) | **SKRIP ADA:** `scripts/serve/rantai_export_gguf.sh` & `rantai_merge.sh`, belum ada UI job terkelola untuk kalibrasi/quantise/pruning. | **Fase 3B (Async Worker Job):** bungkus di `/finetune` / `/tasks` dengan disk preflight, cancel/cleanup, dan post-quant check di Model Viewer + Evals. |
| 12 | **Chat UI / SQLite DB / RAG / Smiley Core Engine** | Tidak diadopsi langsung | LLMOps sudah punya Playground, `/api/conversations`, RantAI Agents/Elise, serta Ollama/vLLM/SGLang/Peregrine. | **Eksplisit ditolak** (lihat §5). |

---

## 3. Peta Arsitektur Integrasi

```text
Browser (RantAI-LLMOps — Next.js 16 + React 19, satu sesi login)
  │
  ├── /models/[...id] (Inspect)  ──► /api/models/inspect ──► Deployer / Inspector Service (CPU-only, :ro volumes)
  │     • Architecture SVG, Treemap, Layer×Role Grid            • tl_data:ro, ollama_data:ro, vllm_hf_cache:ro
  │     • Tokenizer/Template, Bounded Stats & Decoders          • No Docker socket, no GPU, cap RAM/CPU
  │     • Canvas2D Weight Heatmap & 3-Way Diff, 2D Map
  │
  ├── /monitoring (Traces + Analytics + Runtime Console)
  │     • /api/traces + /api/traces/analytics ──► inference-log.jsonl (metadata-only, p50/p95/p99, trends)
  │     • /api/serve/metrics-history          ──► ring-buffer snapshot Prometheus /metrics (vLLM/SGLang/Peregrine)
  │     • /api/serve/console                  ──► live aggregation Ollama /api/ps + /v1/models + adapters
  │
  ├── /playground (Chat + Compare + Session Inspector)
  │     • /api/conversations (diperkaya metadata turn: model, engine, TTFT, tok/s, tokens)
  │
  ├── /models & /hub (Model Fit Estimator) + /settings (Diagnostics Matrix)
  │     • /api/compute + /api/models/inspect + /api/serve/info
  │
  └── [Fase 3 — Sandbox Terpisah] /finetune & /tasks (Weight Edit Lab + Quantise/Slim Jobs)
        • Async isolated worker (CPU/RAM/GPU/disk/cost cap) → Candidate volume terpisah
        • Wajib lulus independent held-out /evals gate sebelum masuk Model Registry
```

---

## 4. Rencana Eksekusi Bertahap

### Fase 0 — Prasyarat Lisensi & Promosi `feat/model-viewer` (`v0.70.0`)

**Tujuan:** Memastikan fondasi Model Viewer yang sudah selesai di worktree ini resmi masuk ke `main` dan produksi secara aman sebelum menambah fitur baru.

1. **Verifikasi Gerbang Promosi `feat/model-viewer`:**
   - Jalankan **full repository regression suite** (bukan hanya 46 test inspector) + `tsc --noEmit` + `eslint` + `npm run build` + `npm run build:deployer` di UGM.
   - Review seluruh diff di branch `feat/model-viewer` (terutama `docker-compose.portainer.yml`, `src/deployer/server.ts`, `src/proxy.ts`, dan `src/app/api/models/inspect/route.ts`).
   - Pastikan staging-only guard (`MODEL_VIEWER_STAGE_READ_ONLY=1`) tidak memblokir write normal di konfigurasi produksi, sedangkan volume mount `:ro` (`tl_data:/inspect/tl:ro`, `ollama_data:/inspect/ollama:ro`, opsional `vllm_hf_cache:/inspect/hf:ro`) terdokumentasi di `DEPLOY-PORTAINER.md` & `docker-compose.portainer.yml`.
2. **Keputusan Operasional Container Audit `smiley-ugm`:**
   - `smiley-ugm` (`10.17.254.27:3108`) hanyalah deployment audit sementara (~390 MiB RAM). Setelah tim selesai meninjau galeri/app, matikan container audit agar menghemat RAM di host UGM (mengingat swap host hampir penuh).
3. **Gerbang Selesai Fase 0:**
   - `feat/model-viewer` ter-merge bersih ke `main`, produksi naik dari `v0.69.0` → `v0.70.0` (atau staging final disetujui user), dan dokumentasi arsitektur (`docs/ARSITEKTUR.md`) diperbarui.

---

### Fase 1 (P1) — Pengayaan Model Viewer, Monitoring Analytics, Console & Sessions

Fokus pada 4 area P1 dari audit dengan risiko operasional paling rendah dan dampak harian paling tinggi.

#### 1A. Model Viewer Enhancements (`src/lib/model-inspector*`, `src/modules/model-registry/components/model-inspect*.tsx`)
- **Layer × Role Matrix Grid:**
  - Turunkan langsung dari daftar tensor index yang sudah di-parse (nol file-read tambahan).
  - Kelompokkan nama tensor GGUF (`blk.<L>.attn_q.weight`, `ffn_gate`, dll.) dan SafeTensors (`model.layers.<L>.self_attn.q_proj.weight`, `mlp.gate_proj`, dll.) menjadi matriks baris = layer, kolom = role, plus baris khusus `embed` / `norm` / `head` / `other`.
  - Setiap sel menampilkan dtype/quant & warna skala byte; klik sel langsung memilih tensor tersebut untuk Detail, Histogram, dan Heatmap. Tensor yang tidak cocok pola transformer tetap masuk grup `Unclassified` (tidak difabrikasi).
- **Tokenizer & Chat Template Summary Card:**
  - Ekstrak field ter-allowlist dari header GGUF (`tokenizer.ggml.model`, `tokenizer.ggml.pre`, jumlah vocab dari panjang array tanpa menyalin isinya, `bos_token_id`, `eos_token_id`, `pad_token_id`, `tokenizer.chat_template` dibatasi mis. 4.096 karakter tersanitasi).
  - Untuk direktori SafeTensors, opsional baca `tokenizer_config.json` secara read-only dengan batas ukuran ketat (≤1 MiB, descriptor root check yang sama) untuk menampilkan `chat_template` & special tokens jika tersedia.
- **Extended Bounded Statistics & Additional GGUF Decoders:**
  - Tambah metrik pada output `action=sample` (masih ≤2.048 posisi deterministik): `l2Norm`, `rms`, `nearZeroFraction` (`|x| < 1e-6`), `outlierCount` (`|x - mean| > 4·std`), quantiles (`p01`, `p05`, `p50`, `p95`, `p99`), dan **effective bits-per-weight (bpw)** di level tensor & ringkasan model.
  - Tambah decoder teruji untuk blok GGUF yang nyata dipakai di model UGM (`Q4_0`, `Q5_0`, `Q4_K`, `Q6_K`) pada `sample` dan `tile`. Setiap decoder wajib memiliki **unit test fixture biner + independent numerical oracle** terhadap file GGUF nyata di UGM sebelum diaktifkan.
- **Opt-In Bounded Layer Health Scan:**
  - Mengadopsi ide *Quality* Smiley tanpa membahayakan memori: user klik eksplisit *"Run bounded health scan"*, server memindai subset kecil per tensor (total read dibatasi keras ≤8 MiB, cooperative timeout 15 detik, concurrency 1), menghasilkan tabel ringkas per-layer (NaN/Inf flag, outlier spike, near-zero ratio, effective bpw) dengan label tegas *"Bounded sample — bukan scan seluruh file"*.

#### 1B. Monitoring Analytics (`src/lib/inference-log-store.ts`, `src/app/api/traces/`, `src/modules/traces/`)
- **Ekstensi Kontrak Data (Kompatibel Mundur):**
  - `InferenceEvent` di `inference-log-store.ts` sudah menyimpan `ts, model, engine, status, tokens, promptTokens, completionTokens, tokS, ttftMs, totalMs, finishReason`.
  - Pastikan semua jalur chat/gateway konsisten mengisi `ttftMs` dan `totalMs` (tetap `null`/`0` → ditampilkan `—` jika tidak terukur; tambah field opsional `decodeMs = totalMs - ttftMs` hanya bila keduanya valid dan `totalMs >= ttftMs`).
- **Endpoint Agregasi `GET /api/traces/analytics`:**
  - Query params: `window` (`1h`, `24h`, `7d`, `all`), `model`, `engine`.
  - Menghitung di server: `p50 / p95 / p99` untuk TTFT, total latency, dan `tok/s`; `phaseSplit` (rata-rata & p50 prefill/TTFT vs decode); time-series bucket (per 5 menit / per jam / per hari); breakdown tabel per `(engine, model)` termasuk error rate dan total token.
- **Ring-Buffer History untuk `EngineLoad`:**
  - Tambah collector ringan server-side (di memori proses BFF atau ring file terbatas maks ~720 titik = 1 jam @ 5 detik atau 24 jam @ 2 menit) untuk menyimpan snapshot `/metrics` (running, waiting, KV cache %, output tok/s, prefix cache hit) agar halaman Analytics bisa menampilkan grafik tren beban engine (serta memory/RSS container bila tersedia dari endpoint kapasitas host).
- **UI Tab di `/monitoring`:**
  - Tambah `SegmentedTabs` di `TracesPage`: **Overview & Traces** (existing) | **Analytics** (baru) | **Runtime Console** (1C).
  - Grafik memakai **native SVG** mengikuti design token LLMOps (`bg-surface`, `text-ink`, `text-primary`, dark/light otomatis) + tabel aksesibel.

#### 1C. Runtime Console & Session Inspector (`src/modules/traces/`, `src/modules/playground/`, `src/lib/conversations-server.ts`)
- **Runtime Console (`/monitoring?tab=console`):**
  - Read-only dashboard yang mengelompokkan runtime aktif dari adaptor LLMOps yang sudah ada (`src/lib/inference-engines.ts`, `src/lib/ollama.ts`, `src/lib/serve-*`):
    - Kartu per engine (`Ollama`, `vLLM`, `SGLang`, `Peregrine`, `Speech/ASR/TTS`): daftar model loaded vs available, KV cache usage, prefix cache hit rate, LoRA slots aktif, antrean request, dan context budget aktual (mis. `num_ctx` Ollama dari `/api/ps` / `/api/show` yang sudah diperbaiki di `46cb85b`).
  - **Tidak** menyertakan kontrol mutasi berisiko tanpa konfirmasi atau endpoint tanpa auth.
- **Session Inspector Drawer (`/playground`):**
  - Perluas skema pesan di `/api/conversations` agar opsional menyimpan `metrics?: { engine, model, ttftMs, totalMs, tokS, promptTokens, completionTokens, finishReason }` pada turn asisten (kompatibel penuh dengan riwayat lama yang belum punya field ini).
  - Tambah filter sesi berdasarkan model/engine/kata kunci, tombol **Inspect session** yang membuka drawer berisi transkrip lengkap, ringkasan metrik per turn, dan tombol ekspor **JSON / Markdown**.
  - `inference-log.jsonl` **tetap** metadata-only tanpa menyimpan teks prompt/jawaban.

**Gerbang Selesai Fase 1:**
- Seluruh unit test + security negative test + `tsc --noEmit` + `eslint` + Next/deployer build lulus di UGM.
- Smoke test memakai model GGUF/SafeTensors nyata & log inferensi nyata (tanpa fixture palsu di mode produksi; mode `DEMO_MODE` memakai fixture berlabel jelas).
- Full-scroll screenshot setiap tab baru (`Layer×Role Grid`, `Tokenizer Card`, `Extended Stats`, `Monitoring Analytics`, `Runtime Console`, `Session Inspector`) diinspeksi tanpa overflow/clipping.

---

### Fase 2 (P2) — Adopsi Selektif Berbasis Adaptor & Kontrak Data

Dikerjakan setelah Fase 1 stabil di produksi/staging.

#### 2A. Model Fit & Engine Compatibility Estimator (`/models` & `/hub`)
- Gabungkan data hardware aktual dari `host-capacity` / `compute` (VRAM/unified memory GPU, RAM host tersedia, disk kosong) dengan metadata ukuran file & arsitektur dari Model Viewer (atau metadata file HF di `/hub`).
- Rumus transparan & eksplisit:
  - `estimatedWeightBytes` = ukuran file aktual (GGUF/SafeTensors) atau `params × bytesPerParam` (ditandai bila estimasi).
  - `estimatedKvCacheBytes` = `2 × layers × kvHeads × headDim × contextLen × dtypeBytes` (hanya dihitung jika semua dimensi arsitektur tersedia di header; jika tidak, tampilkan `—`).
  - Status fit: `Fits comfortably` / `Tight (watch KV cache)` / `Exceeds available memory` / `Unknown (missing dims)`.
- Compatibility matrix berbasis fakta format: GGUF → Ollama / Peregrine (CPU); SafeTensors → vLLM / SGLang (+ dukungan LoRA jika arsitektur cocok).
- **Larangan:** Jangan menyalin 248 entri katalog statis Smiley sebagai fakta mutlak; klaim lisensi & kebutuhan RAM harus merujuk sumber aktual (HF model card / header file lokal).

#### 2B. Unified Benchmark Leaderboard & Concurrency Sweep (`/evals` & `/deploy?tab=edge`)
- Selaras dengan `docs/RENCANA-INTEGRASI-SMILEY-FIREWORKS.md` §6.1:
  - Tambah tampilan **Leaderboard** di `/evals` yang menyatukan skor akurasi (`eval-run-store.ts`) dengan performa kecepatan/memori (`cpu-bench-store.ts` & hasil load benchmark).
  - Wajib menyimpan & menampilkan **kartu comparability** pada setiap baris: `modelId`, `artifactIdentity/quant`, `engine + version`, `datasetName + hash/version`, `warmupRequests`, `concurrency`, `targetQps vs deliveredQps`, `errorCount`. Baris dengan kontrak berbeda ditandai secara visual agar tidak menyesatkan perbandingan.
  - Jalankan benchmark/sweep beban hanya di **worker/job terisolasi** yang tercatat di `/jobs` (`/tasks`), dengan batas durasi & concurrency; dilarang menjalankan loop benchmark di route handler Next.js.

#### 2C. Diagnostics & Engine Capability Matrix (`/settings`)
- Tambah seksi **System Diagnostics** (read-only) di `src/modules/settings/components/settings-page.tsx`:
  - Tabel status & kapabilitas setiap engine yang terkonfigurasi (OpenAI `/v1`, `/metrics`, LoRA hot-swap, vision, GGUF, speech).
  - Status koneksi & mount Model Inspector (`tl_data:ro`, `ollama_data:ro`, `vllm_hf_cache:ro` → mounted/missing, tanpa membocorkan path host sensitif).
  - Ringkasan host Linux (arsitektur ARM64/x86, RAM/swap warning, ruang disk bebas, versi build frontend/deployer).
  - Tidak membawa teks/perintah khusus macOS/Apple Silicon dari Smiley.

#### 2D. 2D Layer/Channel Norm & Outlier Profile (Model Viewer — Eksperimental)
- Adaptasi aman dari *Smiley Map* tanpa 3D WebGL dan tanpa bug `NaN` pada empty state:
  - Sediakan mode 2D **Row/Column Norm Profile** pada tile atau blok sampel terbatas (maks budget I/O identik dengan tile/sample API) untuk melihat baris/kolom dengan magnitudo ekstrem.
  - Tangani state kosong/unsupported dtype/non-finite (`NaN`, `±Inf`) dengan fallback visual eksplisit.
  - **Dynamic activation/attention map** tetap berstatus `unsupported` hingga engine inference mengekspos kontrak artefak capture yang terikat identitas model.

---

### Fase 3 (P3) — Sandbox Riset Terisolasi (JANGAN Aktifkan untuk Penggunaan Umum)

Seluruh fitur mutasi bobot atau eksperimen interpretabilitas berat **tidak** langsung dipindahkan dari 17 subtab *Weights*, *Quantise*, *Slim*, *Agent*, *Tune*, *Versions* Smiley.

#### 3A. Model Lab / Weight Edit (Selaras `ROADMAP.md` Prioritas 1: Tahap W0–W6)
- **Prasyarat wajib sebelum membuat UI apa pun:** Lulus gerbang riset **W1–W4** di `docs/ROADMAP.md` (terbukti secara numerik pada model target di UGM bahwa edit bertahan pasca-kuantisasi dan menang A/B di held-out test set).
- **Pola yang diadopsi dari Smiley (`Versions` + `Edit` + `Gate`):**
  1. **Base Immutable:** Model dasar selalu dibaca `:ro`. Hasil edit selalu ditulis sebagai **Candidate Artifact** (sparse weight diff / patch manifest + metadata lineage: base identity, parameter edit, kode/log langkah, biaya API) di volume writable terpisah.
  2. **Isolated Worker:** Eksekusi hanya di container/job worker berbatas CPU/RAM/GPU/disk/biaya API (terpisah dari container `model-inspector` yang read-only dan terpisah dari proses Next.js).
  3. **Independent Eval Gate:** Promosi kandidat ke Model Registry / Serving **wajib** memakai suite evaluasi held-out milik LLMOps (`/evals`) yang tidak pernah dilihat agen/editor — tidak pernah percaya pada skor internal editor saja.
  4. **Rollout bertahap:** Mulai dari 1 operasi edit terdokumentasi + rollback; baru pertimbangkan panel diagnostik tambahan (Logit Lens, Patching, Steering, Agent) satu per satu bila ada kebutuhan nyata dan verifikasi independen.

#### 3B. Managed Quantise & Slim Pipeline (`/finetune` / `/tasks`)
- Bungkus skrip eksisting (`scripts/serve/rantai_export_gguf.sh`, `rantai_merge.sh`) dan opsional calibration/quantise/pruning sebagai **job asinkron** di Transformer Lab / worker:
  - Pre-flight check wajib: ruang disk bebas ≥ `2.5×` estimasi ukuran output, batas RAM/CPU, tidak boleh menimpa file base.
  - Cancellation & pembersihan direktori parsial saat gagal.
  - Setelah selesai, langsung tautkan output kandidat ke **Model Viewer Compare** (cek struktur & delta bobot terhadap base) dan **Evals** (uji regresi kualitas).

---

## 5. Daftar Eksplisit: Yang TIDAK Diintegrasikan

| Komponen Smiley | Alasan Tidak Diintegrasikan |
|---|---|
| **Smiley Learn (aplikasi/modul kedua)** | Semua 85 lesson (Track A–W) **sudah live** di `/learn` (`v0.68.0`). |
| **Smiley Web Console / Tauri Binary di produksi** | Web console asli Smiley tidak memiliki auth, membutuhkan GTK/WebKit/Xvfb, dan mengeksekusi operasi file/tool lokal. |
| **Smiley SQLite Session DB, Chat UI & Built-in RAG** | Duplikasi dengan Playground, `/api/conversations`, dan RantAI Agents/Elise; memicu split-brain state & auth. |
| **Smiley Core sebagai CPU Engine default** | LLMOps sudah memiliki Peregrine & Ollama. Hanya dipertimbangkan bila lolos benchmark head-to-head (tok/s, RAM, stabilitas, lisensi) di hardware UGM. |
| **Library `@visx` 3.12 / React 18 / Bundle LabViz** | LLMOps memakai React 19.2.4; `@visx` 3.12 peer dependency tidak mendukung React 19. Dilarang `--legacy-peer-deps` atau membawa runtime React ganda. |
| **Dynamic Activation / Attention Capture tanpa instrumentasi nyata** | Engine serving saat ini (`/api/chat`, `/v1/chat/completions`) tidak menyediakan kontrak capture aktivasi. Dilarang membuat data simulasi yang tampak seperti data nyata. |
| **Whole-file Quality Scan default (16 MB–1 GB) & 3D WebGL Neuron Map** | Berisiko OOM di host UGM (swap hampir penuh) dan 3D empty state Smiley sendiri bermasalah (`NaN`). |

---

## 6. Batasan Teknis, Dependency, Keamanan & Verifikasi UGM

1. **Dependency Policy:**
   - Default **zero new dependency** untuk Fase 1 (native SVG + Canvas2D + Node stdlib sudah terbukti cukup dan cepat di `feat/model-viewer`).
   - Jika Fase 1/2 membutuhkan layout hierarki kompleks atau tabel puluhan ribu baris di client, kandidat yang diizinkan hanya paket kompatibel React 19 berlisensi jelas: `d3-hierarchy` (ISC) atau `@tanstack/react-virtual` (MIT), melalui uji `npm ci` + `check` di UGM.
2. **Keamanan & Akses Data:**
   - Semua route baru di `src/app/api/**` memakai `export const runtime = "nodejs"; export const dynamic = "force-dynamic";` dan terlindungi `guardApi` / `src/proxy.ts`.
   - Tidak ada path/URL lokal dari input browser. Tidak ada `pickle`, `trust_remote_code`, atau import model Python di jalur inspeksi.
   - Semua kredensial (Portainer, HF token, API keys) hanya lewat env server-side dan tidak pernah dicetak ke log/UI.
3. **Verifikasi Wajib per Sub-Fase (Hanya di UGM, Bukan Build/Model Lokal):**
   - `vitest` (unit + security negative + numerical oracle untuk decoder baru)
   - `npx tsc --noEmit`
   - `eslint` pada file terdampak
   - `npm run build` + `npm run build:deployer` di UGM
   - Deploy ke **staging terisolasi** (`rantai-model-viewer-stage` / container berlabel kepemilikan), **tidak** menyentuh produksi `rantai-frontend` hingga lulus verifikasi
   - Smoke test nyata (auth 401, input validation 400, read-only integrity, model GGUF/SafeTensors asli) + **full-scroll screenshot** setiap fitur baru.
4. **Kepatuhan `AGENTS.md`:**
   - Baca dokumentasi Next.js 16 di `node_modules/next/dist/docs/` sebelum menulis route handler atau dynamic segment baru.
   - Append catatan ke `AI_KNOWLEDGE_LOG.md` (UTC+7) pada setiap aktivitas bermakna.

---

## 7. Ringkasan Urutan Eksekusi & Keputusan yang Dibutuhkan

| Urutan | Paket Kerja | Estimasi Lingkup | Dependensi |
|---|---|---|---|
| **Step 0** | Promosi `feat/model-viewer` (full regression + review + release `v0.70.0`) & matikan/arsipkan `smiley-ugm` bila audit selesai | Kecil (verifikasi & merge) | Izin merge/release dari user |
| **Step 1** | **Fase 1A:** Layer×Role Matrix Grid + Tokenizer/Chat Template Card + Extended Bounded Stats + Decoder `Q4_K/Q6_K/Q4_0/Q5_0` + Opt-in Bounded Health Scan | Sedang | Step 0 |
| **Step 2** | **Fase 1B:** `/monitoring` tab **Analytics** (p50/p95/p99, phase split, tren waktu, ring-buffer `EngineLoad`) | Sedang | Independen (bisa paralel dengan Step 1) |
| **Step 3** | **Fase 1C:** `/monitoring` tab **Runtime Console** + `/playground` **Session Inspector Drawer** | Kecil–Sedang | Step 2 (berbagi tabs `/monitoring`) |
| **Step 4** | **Fase 2 (A–D):** Model Fit Estimator, Unified Benchmark Leaderboard + Sweep Worker, Settings Diagnostics Matrix, 2D Norm Profile | Sedang–Besar | Step 1–3 stabil |
| **Step 5** | **Fase 3 (A–B):** Weight Edit Sandbox (mengikuti gerbang `ROADMAP.md` W0–W6) & Managed Quantise/Slim Job | Besar (Riset + Worker) | Lulus gerbang W1–W4 |

**Keputusan yang dibutuhkan sebelum mulai eksekusi:**
1. Apakah **Step 0** (promosi `feat/model-viewer` ke `main` + full regression di UGM) dieksekusi dulu, atau lanjut menambah **Fase 1A** langsung di branch `feat/model-viewer` sebelum merge?
2. Untuk **Fase 1**, apakah ingin mengerjakan **1A (Model Viewer Enhancements)** dulu atau paralel dengan **1B/1C (Monitoring Analytics + Runtime Console + Session Inspector)**?
3. Apakah container audit `smiley-ugm` di port `3108` masih dibutuhkan untuk review manual, atau boleh dimatikan saat staging fitur baru dimulai?
