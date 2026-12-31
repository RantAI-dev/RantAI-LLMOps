# Audit Integrasi Smiley Terakhir & Kesiapan Integrasi Lanjutan

**Tanggal audit:** 29 Desember 2026 (WIB)  
**Target audit:** Worktree `feat/model-viewer` (basis `v0.69.0` / `46cb85b`) + pemeriksaan read-only checkout utama (`75166a1`, era `v0.45.2`) + rujukan audit Smiley `1.6.0` (`smiley-ugm-deploy`).  
**Metode:** Inspeksi statis source code, konfigurasi Docker/Next.js/CSP, test suite, dan bukti staging UGM (tanpa instalasi/build lokal dan tanpa perubahan produksi).

---

## 1. Audit Integrasi Smiley yang Sudah Ada di LLMOps

### 1.1 Smiley Learn (`/learn`, `/learn/[lessonId]`) — **SELESAI & LIVE (`v0.68.0`)**
- **Status:** 100% terintegrasi. `src/modules/learn/content/course.ts` berisi **85 lesson `available`, 0 `planned`** (Track A–W).
- **Kualitas:** KaTeX dirender server-side (`katex`, `remark-math`, `rehype-katex`), micro-transformer TS mandiri, sitasi tahap 2 terverifikasi (0 rusak dari 223), lisensi cleared (`Adapted from Smiley Learn (ParagonCorp)`), tercakup di `tests/demo-smoke.spec.ts`.
- **Kesimpulan:** Tidak ada pekerjaan duplikat.

### 1.2 Cherry-pick Smiley & Fireworks (`Playground Compare`, `Markdown`, `Get Started`) — **SELESAI & LIVE**
- **Status:** Markdown GFM (`react-markdown`, `remark-gfm`, `remark-breaks`), Playground Compare (`?tab=compare`), Dashboard *Get started*, dan disiplin `—` untuk metrik tak terukur sudah live.
- **Temuan minor (untuk dirapikan di Fase 1C):**
  - `src/modules/playground/components/chat-area.tsx:345-350` masih menampilkan angka mentah `m.metrics.tokens / tokS / ttftMs` pada tab Chat standar (belum memakai fallback `—` untuk nilai `<= 0` seperti di Compare).
  - `ChatMetrics` (`src/modules/playground/types.ts`) belum menyimpan field `engine` per turn (hanya `ChatSession.model`), padahal dibutuhkan untuk filter *Session Inspector*.

### 1.3 Model Viewer + Visual Expansion (`feat/model-viewer`) — **STAGED (`:3107`), BELUM SIAP MERGE LANGSUNG**

Secara inti arsitektur dan keamanan parser (`src/lib/model-inspector*.ts`, `src/app/api/models/inspect/route.ts`), implementasi sudah sangat kuat (46 test lulus, descriptor containment `/proc/self/fd` + `O_NOFOLLOW`, strict JSON, bigint exact counts, numerical oracle F32/Q8_0, full-scroll screenshots di UGM).

Namun audit menemukan **6 celah konkret** yang sebaiknya dibereskan sebelum promosi ke `main` / produksi:

| # | Severitas | Lokasi | Temuan | Perbaikan yang Disarankan |
|---|---|---|---|---|
| 1 | **Tinggi** (Keamanan & Stabilitas) | `docker-compose.portainer.yml:693-700` | Volume model `:ro` (`tl_data`, `ollama_data`, `vllm_hf_cache`) dipasang ke container **deployer utama yang memegang `/var/run/docker.sock`**. Di staging (`scripts/model-viewer-stage.py`), inspector sudah dipisah tanpa Docker socket via `MODEL_INSPECT_DEPLOYER_URL`. Parsing header sinkron (≤32 MiB) di deployer utama juga berisiko menahan event loop `/capacity` & kontrol engine. | Tambahkan service terpisah `rantai-model-inspector` di `docker-compose.portainer.yml` (image sama, **tanpa `/var/run/docker.sock`**, RAM cap 768 MiB, 1 CPU, mount `:ro` saja) dan arahkan `MODEL_INSPECT_DEPLOYER_URL` ke sana. |
| 2 | **Tinggi** (Release Gate) | Git worktree & main checkout | Seluruh 26 file di `feat/model-viewer` masih uncommitted; baru lulus 46 targeted tests (belum full `vitest run` seluruh repo & `npm run check:vercel`). Checkout lokal `RantAI-LLMOps` tertinggal di `75166a1` (dirty `release-check`). | Jalankan full regression suite + `npm run check:vercel` di UGM; PR/merge harus langsung ke `origin/main` (`46cb85b`), bukan checkout lokal lama. |
| 3 | **Sedang** (Cakupan Model UGM) | `src/lib/model-inspector.ts:207-214` | Decoder nilai (`sample` & `tile`) baru mendukung **`F32`, `F16`, `BF16`, dan GGUF `Q8_0`**. Model GGUF nyata di UGM (mis. Qwen) berisi campuran `Q4_K`, `Q5_0`, `Q6_K`, `Q8_0`, `F32` sehingga mayoritas tensor model terkuantisasi masih metadata-only. Selain itu `metadata()` allowlist belum mengekspor info tokenizer/chat template yang aman. | Tambah decoder `Q4_0`, `Q5_0`, `Q4_K`, `Q6_K` dengan fixture + numerical oracle; perluas allowlist metadata untuk field tokenizer non-vocab & `chat_template` tersanitasi (bounded). |
| 4 | **Sedang** (Demo / Vercel) | `src/app/api/models/inspect/route.ts:13`, `model-inspect.tsx:88` | Di `DEMO_MODE`, `/api/models/inspect` mengembalikan HTTP `422` sehingga UI menampilkan kotak error merah (`role="alert"`). | Tampilkan info state netral yang jujur di `DEMO_MODE` (atau sample fixture berlabel `Sample`) agar tidak tampak seperti error sistem dan aman terhadap `BAD_TEXT` di `demo-smoke.spec.ts`. |
| 5 | **Sedang** (Maintainability & Dark Mode) | `model-inspect.tsx`, `model-inspect-visuals.tsx` | Warna heatmap (`#0000ff → #ffffff → #ff0000`) & HSL treemap masih hardcoded (titik nol putih menyilaukan di dark mode); file ditulis sangat padat (satu baris banyak statement), menyulitkan perluasan Fase 1A. | Refactor ringan ke struktur terformat bersih, gunakan skala warna diverging yang ramah dark/light (mis. ECharts `visualMap` atau palette token), dan ganti treemap manual dengan squarified layout (`d3-hierarchy`). |
| 6 | **Rendah** (Hygiene) | `src/proxy.ts:25-27` | Env guard khusus staging (`MODEL_VIEWER_STAGE_READ_ONLY === "1"`) ikut masuk di core `proxy.ts`. | Dokumentasikan atau ubah menjadi flag generik `RANTAI_READ_ONLY_MODE` yang rapi jika tetap dipertahankan. |

---

## 2. Audit Kesiapan Integrasi per Fase

### Skor Kesiapan Komponen Inti LLMOps

| Fase / Fitur | Kesiapan | Fondasi yang Sudah Ada | Kesenjangan (Gap) & Prasyarat |
|---|---|---|---|
| **Fase 0: Promosi `feat/model-viewer`** | **85% — Siap setelah 3 fix cepat** | BFF, deployer endpoint, UI Inspect+Visuals, 46 test, CSP & Vercel limits aman | Pisah container inspector di compose, rapikan `DEMO_MODE`, jalankan full regression di UGM |
| **Fase 1A: Model Viewer Plus** (Layer×Role Grid, Tokenizer Card, Extended Stats, Decoder Q4/Q5/Q6, Bounded Health Scan) | **90% — Sangat Siap** | Tabel layout `GGML` (`Q4_0..Q8_K`) & `TensorInfo` sudah ada di `model-inspector.ts`; tile & sample API sudah berbatas aman | Implementasi fungsi decode Q4/Q5/Q6 + oracle test; ekstraktor Layer×Role dari `tensors`; perluas allowlist tokenizer |
| **Fase 1B: Monitoring Analytics** (p50/p95/p99, Phase Split, Time-Series, Engine Load Trends) | **85% — Sangat Siap** | `src/lib/inference-log-store.ts` sudah merekam `ts, model, engine, status, tokens, promptTokens, completionTokens, tokS, ttftMs, totalMs, finishReason` (5.000 event); `src/lib/engine-metrics.ts` sudah scrape Prometheus `/metrics` vLLM/SGLang/Peregrine | Tambah `/api/traces/analytics` (percentile + bucketing), tambah ring-buffer snapshot untuk `EngineLoad` (saat ini hanya nilai sesaat tanpa riwayat), dan tambah rotasi/batas ukuran file `inference-log.jsonl` |
| **Fase 1C: Runtime Console & Session Inspector** | **90% — Sangat Siap** | `engine-catalog.ts`, `inference-engines.ts`, `engine-metrics.ts`, `ollama.ts` sudah rapi; `/api/conversations` & `ChatMessage.metrics` **sudah tersimpan server-side** di TL | Tambah `engine` opsional di `ChatMetrics`, rapikan fallback `—` di `chat-area.tsx`, bangun UI tab Console di `/monitoring` dan Session Inspector Drawer + ekspor JSON/MD di `/playground` |
| **Fase 2A: Model Fit & Engine Compatibility** | **75% — Siap dengan Adaptor** | `getHostCapacity()` (`src/lib/engine-deployer.ts`) sudah membaca RAM/disk/CPU/engine memory aktual; `architectureFacts` sudah tersedia di Model Viewer | Hubungkan `/api/compute` + metadata GGUF/SafeTensors/HF ke rumus VRAM + KV cache; tampilkan `—` saat dimensi tak lengkap & label tegas **Estimasi** |
| **Fase 2B: Unified Benchmark Leaderboard & Sweep** | **60% — Perlu Worker Baru** | `eval-run-store.ts`, `cpu-bench-store.ts`, `EvalCompare` ada | Belum ada runner sweep konkurensi/QPS terisolasi di `origin/main` (`46cb85b`); perlu kontrak comparability (dataset hash, warmup, quant identity) |
| **Fase 2C: Linux Diagnostics Matrix (`/settings`)** | **85% — Sangat Siap** | `settings-page.tsx` masih minimal (Theme + HF Token); `/capacity` & `/api/serve/info` sudah tersedia | Tambah probe read-only status mount volume inspector + warning swap/disk Linux ARM64/x86 |
| **Fase 2D: 2D Norm/Outlier Profile** | **70% — Siap Terbatas** | Pipeline bounded tile/sample siap | Butuh endpoint profil norm baris/kolom terbatas; **dynamic activation/attention tetap 0% (tidak didukung engine)** |
| **Fase 3A–3B: Weight Edit Sandbox & Quantise/Slim** | **25% — Belum Siap Produksi** | `ROADMAP.md` W0–W6 & `scripts/serve/rantai_export_gguf.sh` ada | Belum ada sandbox worker, candidate volume, atau bukti W1–W4; host UGM memiliki **RAM kosong ~13,2 GiB & swap hampir penuh** (berisiko tinggi untuk job berat tanpa preflight ketat) |

---

## 3. Rekomendasi Penambahan Library (React 19.2.4 + Next.js 16.2.6 + ARM64 Alpine)

Karena penambahan library diperbolehkan, berikut paket **pure JS/TS** (nol native binary `node-gyp`, aman untuk `node:22-alpine` ARM64, 100% offline/tanpa CDN, berlisensi terbuka jelas, dan **kompatibel penuh dengan React 19.2.4**):

### Paket yang Direkomendasikan

| Library | Lisensi | Peran di Integrasi Smiley | Kenapa Layak Dipilih |
|---|---|---|---|
| **`echarts`** (`^5.6+`) | Apache-2.0 | **Chart terpadu Fase 1A, 1B, 2B, 2D:** time-series Analytics (TTFT/tok/s/KV cache), percentile band, stacked phase split, **Weight Heatmap Canvas2D + visualMap + zoom/pan**, Layer×Role Matrix, dan Benchmark Leaderboard scatter/bar | **Framework-agnostic (0 risiko konflik React 19)**, mendukung renderer **Canvas2D murni** (tanpa WebGL), dark/light theme, interaksi zoom/tooltip matang, bisa di-tree-shake (`echarts/core`) + lazy-load via `next/dynamic({ ssr: false })` agar first-load JS `/learn` & `/dashboard` tidak naik. |
| **`d3-hierarchy`** (`^3.1.2`) + `@types/d3-hierarchy` | ISC | **Squarified Treemap** di Model Viewer (`TensorTreemap`) | ~4 KB gzip, nol ketergantungan React, menggantikan layout slice-and-dice manual dengan squarified treemap yang rasio kotaknya jauh lebih rapi. |
| **`@tanstack/react-virtual`** (`^3.13+`) | MIT | **Virtual scrolling** untuk Tensor Browser ribuan baris, Layer×Role Matrix model 80+ layer, dan tabel Traces / Session Transcript panjang | Peer dependency mendukung React 19 secara resmi; menjaga performa DOM saat inspeksi model besar. |
| **`zod`** (`^3.24+`) *(opsional)* | MIT | Validasi schema kontrak API baru (`/api/traces/analytics`, `/api/serve/console`, Fit/Benchmark config) | Mengurangi validasi manual rawan bug sekaligus memberi tipe TypeScript otomatis. |

> **Alternatif untuk `echarts`:** Bila ingin chart React-idiomatic yang lebih ringan khusus line/area/bar Analytics (tanpa mengganti Canvas2D heatmap kustom yang sudah jadi), **`recharts` (`^3.x`, MIT)** kompatibel React 19. Namun jika ingin satu library visualisasi yang menangani **Analytics + Heatmap + Matrix + Treemap** sekaligus dengan performa Canvas2D tinggi, **`echarts/core`** adalah pilihan paling kuat.

### Paket yang Tetap Harus Dihindari
- **`@visx/*` 3.12** (dipakai Smiley): peer dependency React 18, tidak cocok React 19. Jangan pakai `--legacy-peer-deps`.
- **Bundle LabViz / React 18 Smiley**: konflik runtime React 18 vs 19. (Lisensi bukan hambatan: Smiley dimiliki Pak Risman/ParagonCorp; source boleh di-port dengan review dan kredit `Adapted from Smiley (ParagonCorp)`.)
- **`three` / `@react-three/fiber` (WebGL 3D)**: tidak diperlukan untuk Fase 1–2, berat, dan rawan masalah context/GPU.
- **Native Node addons (C++/Rust N-API)**: berisiko gagal build di `node:22-alpine` ARM64 (`Dockerfile.frontend`) dan menambah kompleksitas rilis.

### Aturan Bundle & Build saat Menambah Library
1. Seluruh modul chart (`echarts/core` atau `recharts`) wajib dimuat lewat `next/dynamic(..., { ssr: false })` di client component sehingga budget `/learn` (≤345 KB gzip) dan halaman lain tidak terdampak.
2. Gunakan modular import `echarts/core` (hanya register komponen yang dipakai: `LineChart`, `BarChart`, `HeatmapChart`, `TreemapChart`, `GridComponent`, `TooltipComponent`, `VisualMapComponent`, `DataZoomComponent`, `CanvasRenderer`).
3. Instalasi, `npm ci`, `vitest`, `tsc --noEmit`, `eslint`, `npm run check:vercel`, dan `npm run build` dieksekusi di UGM (bukan build berat lokal).

---

## 4. Kesimpulan & Rekomendasi Langkah Eksekusi

**Kesiapan keseluruhan:** Fondasi LLMOps (`v0.69.0` + `feat/model-viewer`) **SIAP TINGGI (85–90%)** untuk langsung mengeksekusi **Fase 0 + Fase 1 (1A, 1B, 1C)** dengan tambahan library minimal (`echarts/core` + `d3-hierarchy` + `@tanstack/react-virtual`).

**Urutan paling aman dan cepat:**
1. **Perapian cepat `feat/model-viewer` (pra-merge):** pisahkan service `rantai-model-inspector` (tanpa Docker socket) di `docker-compose.portainer.yml`, rapikan `DEMO_MODE` state pada tab Inspect, dan jalankan full regression + `check:vercel` di UGM.
2. **Pasang library inti** (`echarts`, `d3-hierarchy`, `@tanstack/react-virtual`) lalu langsung bangun **Fase 1A** (Layer×Role Matrix, Tokenizer/Template Card, Extended Stats, decoder `Q4_0/Q5_0/Q4_K/Q6_K`, Squarified Treemap) + **Fase 1B & 1C** (Monitoring Analytics + Runtime Console + Session Inspector).
3. **Tahan Fase 3 (Weight Edit & Quantise/Slim)** sampai kapasitas memori/swap UGM diaudit ulang dan gerbang riset W1–W4 lulus.
