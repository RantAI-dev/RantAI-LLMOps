# Rencana — Sisa CPU/Edge: Benchmark CPU dan Mesin Edge

Ditulis 9 Desember 2026. Menutup dua butir roadmap CPU/Edge yang belum selesai setelah Peregrine
(lihat `docs/ROADMAP.md` §2): **butir 3 (benchmark)** dan **butir 5 (registrasi mesin edge)**, plus
sisa **butir 2** (perintah satu baris untuk memasang model di mesin lain).

Eksekutor: Claude Sonnet 5.5. Peninjau: Claude Opus 5.5 + pengguna.

**Status (9 Desember 2026):** selesai dan dirilis di v0.59.0, diuji di box (lihat `docs/ROADMAP.md` §2). Perbaikan angka RAM benchmark di v0.59.1: "RAM puncak" di bawah kini "RAM needed (est.)" = ukuran file + memori anonim puncak, karena page cache model yang di-mmap membuat angka container tidak stabil. Belum diuji: perintah pasang di mesin x86 non-GPU sungguhan.

---

## 0. Kondisi hari ini (sudah dicek di kode)

| Bagian | Fakta | Lokasi |
|---|---|---|
| Deploy Peregrine | Deployer (`rantai-deployer`, punya Docker socket) mengunduh GGUF dari HF atau menyalin export fine-tune ke volume `peregrine_home`, lalu swap container `rantai-peregrine` dengan rollback. Mutex satu operasi (`acquireEngineOp`). Guardrail RAM 8 GiB, disk 20 GiB. | `src/lib/serve-peregrine-deployer.ts`, `src/lib/engine-deployer.ts`, `src/deployer/server.ts` |
| Image | `ghcr.io/rantai-dev/peregrine:0.4.2`, multi-arch (amd64 + arm64), distroless, uid 65532. `pickPeregrineImage()` memilih image. | `serve-peregrine-deployer.ts:74` |
| Export fine-tune | `rantai_merged/<tag>/<tag>.<quant>.gguf` di volume TL `rantai-llmops_tl_data`; quant `q8_0, f16, bf16, q4_k_m, q5_k_m`. Probe/copy lewat container pembantu (`FINETUNE_PROBE_SCRIPT`, `FINETUNE_COPY_SCRIPT`). | `src/lib/finetune.ts:1107`, `serve-peregrine-deployer.ts:368-395` |
| Frontend | **Tidak punya Docker socket.** Bicara ke deployer lewat `engineDeployerCall(path, body)` dengan `DEPLOYER_URL` + `DEPLOYER_TOKEN`. Tipe `DeployerPath` adalah union tertutup. | `src/lib/deployer-client.ts` |
| Penyimpanan | `createJsonDirStore` di `dataDir()` (`RANTAI_DATA_DIR`, di box `/data`). | `src/lib/json-dir-store.ts` |
| Eval | Grounding dan Classification sudah bisa memakai engine `peregrine` (dan Ollama/vLLM/SGLang); setiap run tersimpan dengan `engine`, `model`, skor. | `src/lib/eval-run-store.ts`, `src/lib/classification-eval-store.ts`, `src/lib/eval-engine.ts` |
| Halaman Deploy | Tab `engines`, `adapters`, `access`, `hardware` (`useUrlTab`). | `src/modules/serve/components/serve-page.tsx` |
| Peregrine CLI | `peregrine bench -m <MODEL> --json [--threads N] [--prompt-tokens N] [--tokens N]` → JSON `prefill_tok_s`, `decode_tok_s`, `bytes_per_token`, `prefill_s`, `decode_s`, `simd_tier`, `config.threads`. **Tidak ada RAM puncak** di keluaran. `peregrine serve` tanpa autentikasi; bind default `127.0.0.1`, image memakai `--host 0.0.0.0`. Installer: `curl -fsSL https://peregrine.rantai.dev/install.sh \| sh -s -- --version v0.4.2`. `/health` → `{"status":"ok"}`, `/v1/models`, `/metrics`. | repo `/media/idham/Data/Project/peregrine`: `crates/peregrine/src/bench.rs`, `README.md`, `docs/docker.md` |

Konsekuensi desain: semua yang menyentuh Docker (menjalankan bench, membaca file export) **harus lewat
deployer**. Frontend hanya menyimpan hasil, menampilkan, dan mem-probe mesin edge lewat HTTP.

---

## 1. Lingkup

**Masuk:**
- **A. Benchmark CPU** untuk satu GGUF (dari HF, dari export fine-tune, atau model Peregrine yang sedang jalan):
  prefill tok/s, decode tok/s, perkiraan TTFT, RAM puncak, ukuran file, tier SIMD, jumlah thread.
  Riwayat hasil tersimpan dan bisa dibandingkan antar kuantisasi.
- **B. Selisih akurasi**: tempelkan dua run eval yang sudah ada (CPU vs referensi GPU, dataset sama) ke
  satu hasil benchmark, tampilkan skor dan selisihnya.
- **C. Mesin edge**: daftar mesin (nama, URL Peregrine, catatan), status hidup lewat probe HTTP,
  model yang sedang dilayani, waktu terakhir terlihat.
- **D. Perintah pasang satu baris** untuk mesin tujuan (binari dan Docker), untuk model HF maupun
  export fine-tune (lewat tautan unduh bertanda tangan yang kedaluwarsa).

**Tidak masuk (alasan dicatat):**
- **Deploy "dorong" ke mesin edge dari UI.** Peregrine tidak punya API kontrol jarak jauh dan
  autentikasi; mendorong butuh agen di mesin tujuan. Diganti perintah satu baris (D) + status (C).
- **Benchmark di mesin edge dari UI.** Angka di box adalah angka box (ARM GB10). Untuk mesin lain,
  perintah `peregrine bench --json` ditampilkan agar bisa dijalankan di sana dan hasilnya ditempel (A6).
- **Menjalankan eval baru otomatis.** B hanya menautkan run yang sudah ada; menjalankan eval tetap
  dari halaman Evaluate.
- Model keputusan di ONNX, cron probe di latar.

---

## 2. Desain

### 2.1 UI — tab baru "CPU / Edge" di halaman Deploy

`serve-page.tsx`: tambah tab `{ id: "edge", label: "CPU / Edge" }` (setelah `adapters`). Isi tab
komponen baru `src/modules/serve/components/edge-tab.tsx` dengan dua bagian:

1. **CPU benchmarks**
   - Tombol **Run benchmark** → dialog: sumber (`Hugging Face GGUF` | `Fine-tune export` |
     `Currently served by Peregrine`), pilih file/quant (pakai ulang pemilih dari
     `peregrine-model-dialog.tsx`: daftar file GGUF HF dan daftar export fine-tune), thread
     (default = thread Peregrine saat ini, maks `maxPeregrineCpus`), prompt tokens (default 512),
     decode tokens (default 128). Tampilkan perkiraan RAM dan sisa RAM di atas buffer 8 GiB.
   - Status berjalan (fase: `downloading` / `copying` / `running` / `done` / `failed`) dengan polling
     tiap 2 detik, sama seperti status deploy Peregrine.
   - Tabel riwayat: Model · Quant · Ukuran · Prefill tok/s · Decode tok/s · TTFT ≈ · RAM puncak ·
     Thread · Tier · Akurasi (CPU vs ref, Δ) · Tanggal · Mesin (`box` atau nama mesin edge) · aksi
     (Hapus, Tautkan akurasi).
   - Pengelompokan per model dasar supaya baris kuantisasi bersebelahan (Q4_K_M vs Q8_0 vs F16), dengan
     penanda "tercepat" dan "akurasi terbaik".
   - Tombol **Paste result from another machine**: tempel JSON `peregrine bench --json`, pilih mesin
     edge, simpan (A6).
2. **Edge machines**
   - Tombol **Add machine** → nama, URL (`http://host:8201`), catatan, token Bearer opsional (untuk
     reverse proxy; disimpan di server, tidak pernah dikirim balik ke browser utuh).
   - Kartu per mesin: status (Online / Offline / Unknown), model yang dilayani (dari `/v1/models`),
     latensi probe, terakhir terlihat, tombol **Check now**, **Install command**, **Edit**, **Remove**.
   - Dialog **Install command**: pilih model (HF GGUF atau export fine-tune), pilih cara (binari atau
     Docker), thread, port; hasil perintah siap salin (§2.5).

Mengikuti aturan yang sudah ada: `src/lib/feature-status.ts` (fitur baru `live` hanya setelah terbukti di
box), tidak ada data palsu, bahasa UI Inggris seperti halaman lain, tanpa jargon internal (nama container
mentah tidak ditampilkan kecuali di tooltip).

### 2.2 Deployer — endpoint benchmark

File baru `src/lib/serve-peregrine-bench.ts` (dijalankan di `rantai-deployer`), didaftarkan di
`src/deployer/server.ts`:

- `POST /engines/peregrine/bench` → 202 + status; `GET /engines/peregrine/bench/status` → status terakhir.
- Request (divalidasi seperti `parsePeregrineDeployRequest`):
  ```ts
  type PeregrineBenchRequest = {
    source: "hf" | "finetune" | "served";
    hfRepo?: string; hfFile?: string; hfToken?: string; fileSizeBytes?: number; // source=hf
    fineTuneTag?: string; quant?: (typeof EXPORT_OUTTYPES)[number];             // source=finetune
    threads: number;        // 1..maxPeregrineCpus
    promptTokens: number;   // 32..4096
    tokens: number;         // 16..512
  };
  ```
- Alur:
  1. Guardrail sinkron: RAM bebas ≥ perkiraan model + 8 GiB buffer (`estimatePeregrineMemoryBytes`),
     disk ≥ 20 GiB setelah unduh (hanya untuk sumber HF yang belum ada di cache), thread dalam batas.
  2. `acquireEngineOp("bench:peregrine")` — benchmark tidak boleh berbarengan dengan deploy/start/stop.
  3. Siapkan file: HF → pakai ulang `FETCH_GGUF_SCRIPT` (cache di `peregrine_home/models/`); fine-tune →
     pakai ulang probe + `FINETUNE_COPY_SCRIPT` dengan quant yang diminta (bukan urutan preferensi) ;
     served → baca path model dari `parsePeregrineCmd` container `rantai-peregrine`.
  4. Jalankan container sekali pakai `rantai-peregrine-bench` dari image yang sama
     (`pickPeregrineImage`), volume `peregrine_home` read-only, `NetworkMode: none`, `NanoCpus` =
     thread, `Memory` = perkiraan + 2 GiB, user 65532, perintah
     `bench -m <path> --json --threads N --prompt-tokens P --tokens T`. **Cek entrypoint image**
     (`docs/docker.md` di repo Peregrine): bila entrypoint sudah `peregrine serve`, override `Entrypoint`
     ke binari `peregrine`.
  5. Selama container hidup, poll `GET /containers/<id>/stats?stream=false` tiap 500 ms; RAM puncak =
     maks `memory_stats.usage - memory_stats.stats.inactive_file` (cgroup v2). Tambah helper
     `dockerStats` di `src/lib/docker-client.ts` bila belum ada.
  6. `dockerWait`, ambil `dockerLogs`, parse JSON terakhir di stdout (fungsi murni
     `parseBenchOutput(logs)` yang toleran terhadap baris log sebelum JSON). Hapus container (juga saat
     gagal, di `finally`). `releaseEngineOp()`.
  7. Status akhir: `{ phase: "done", result: { prefillTokS, decodeTokS, ttftMsApprox, peakRamBytes,
     fileBytes, file, quant, simdTier, threads, promptTokens, tokens, image, startedAt, finishedAt } }`
     atau `{ phase: "failed", error }`. `ttftMsApprox = prefill_s * 1000` (prefill `promptTokens` + satu
     langkah decode; diberi label "≈" di UI).
- **Catatan kontensi:** bench dijalankan saat `rantai-peregrine` mungkin hidup dan melayani. UI
  menampilkan peringatan "results are lower while Peregrine is serving traffic"; tidak menghentikan
  Peregrine otomatis.
- `DeployerPath` di `deployer-client.ts` ditambah dua path ini.
- Jalankan `npm run build:deployer` (menghasilkan `deployer/deployer.cjs`); berkas hasil build ikut
  di-commit seperti rilis sebelumnya.

### 2.3 Frontend — penyimpanan dan BFF

- Store `src/lib/cpu-bench-store.ts` (`createJsonDirStore`, dir `cpu-bench`, keep 500):
  ```ts
  type CpuBenchRecord = StoredRecord & {
    createdAt: number;
    machine: { kind: "box" } | { kind: "edge"; machineId: string; name: string };
    model: { label: string; source: "hf" | "finetune" | "served" | "pasted";
             hfRepo?: string; file: string; quant: string | null; fineTuneTag?: string; fileBytes: number | null };
    result: { prefillTokS: number; decodeTokS: number; ttftMsApprox: number | null;
              peakRamBytes: number | null; simdTier: string | null; threads: number | null;
              promptTokens: number; tokens: number };
    accuracy?: { kind: "classification" | "grounding"; dataset: string;
                 cpuRunId: string; refRunId: string; cpuScore: number; refScore: number; metric: string };
  };
  ```
  Quant diturunkan dari nama file (pakai ulang helper di `src/lib/hf-hub.ts:169`).
- Route `src/app/api/serve/peregrine/bench/route.ts`:
  - `GET` → `{ configured, status }` dari deployer. **Saat `status.phase === "done"` dan hasilnya
    belum tersimpan** (kunci idempoten: `startedAt` + file), simpan ke store. Dengan begitu hasil
    tidak hilang walau tab ditutup, asal ada satu GET setelah selesai; UI juga memicu GET saat dibuka.
  - `POST` → validasi ringan, sisipkan token HF server-side (seperti route Peregrine deploy), teruskan.
    Untuk `source: "finetune"` terima `fineTuneJobId` + `quant` dan resolusikan tag di server
    (`fetchTrainingJob`, `fineTuneTag`) seperti `src/app/api/serve/peregrine/route.ts`.
- Route `src/app/api/edge/benchmarks/route.ts`: `GET` daftar, `POST` tempel hasil mesin lain
  (validasi JSON keluaran `peregrine bench --json`), `DELETE ?id=`.
- Route `src/app/api/edge/benchmarks/[id]/accuracy/route.ts`: `PUT { kind, cpuRunId, refRunId }` →
  baca kedua run dari store eval yang sesuai, **tolak** bila dataset berbeda atau run belum selesai,
  tolak bila run CPU bukan engine `peregrine`; simpan skor + metrik utama (Classification: accuracy;
  Grounding: metrik utama yang sudah dipakai halaman Evaluate). `DELETE` melepas tautan.
- Semua route memakai `guardApi(req)`.

### 2.4 Mesin edge

- Store `src/lib/edge-machine-store.ts` (`createJsonDirStore`, dir `edge-machines`, keep 200):
  `{ id, name, url, notes, token?: string, createdAt, lastProbe?: { at, ok, latencyMs, models: string[],
  error?: string }, lastSeenAt?: number }`. `list()` tidak pernah mengembalikan `token` (hanya
  `hasToken: boolean`).
- Validasi URL: hanya `http`/`https`, tanpa kredensial di URL, tanpa path selain `/`. Karena probe
  dilakukan dari server (SSRF), **tolak** host `localhost`, `127.0.0.0/8`, `169.254.0.0/16`, `::1`, dan
  nama container internal stack (`rantai-*`, `ollama`, `peregrine`, `vllm*`, `sglang*`, `transformerlab*`)
  kecuali env `EDGE_ALLOW_INTERNAL=true` (untuk uji e2e). Jaringan LAN privat (10/8, 172.16/12,
  192.168/16) **diizinkan** karena itu kasus pakainya.
- Probe (`src/lib/edge-probe.ts`, fungsi murni + fetch yang bisa di-mock): `GET /health` (timeout 3 s,
  harus `{"status":"ok"}`), lalu `GET /v1/models` (timeout 3 s) → daftar id. Ikuti redirect: tidak.
- Routes: `src/app/api/edge/machines/route.ts` (`GET` daftar, `POST` tambah),
  `src/app/api/edge/machines/[id]/route.ts` (`PATCH`, `DELETE`),
  `src/app/api/edge/machines/[id]/probe/route.ts` (`POST` → probe dan simpan `lastProbe`). Halaman
  mem-probe semua mesin saat tab dibuka (paralel, maks 8 sekaligus) dan lewat tombol Check now.

### 2.5 Perintah pasang dan tautan unduh export

- Fungsi murni `src/lib/edge-install.ts` → `buildInstallCommands({ model, method, threads, port, version })`:
  - Binari (Linux/macOS):
    ```sh
    curl -fsSL https://peregrine.rantai.dev/install.sh | sh -s -- --version v0.4.2
    peregrine serve -m hf:<owner>/<repo>/<file>.gguf --host 0.0.0.0 --port 8201 -t <threads> --background
    ```
  - Docker:
    ```sh
    docker run -d --name peregrine --restart unless-stopped -p 8201:8201 \
      -v peregrine-models:/models ghcr.io/rantai-dev/peregrine:0.4.2 \
      -m hf:<owner>/<repo>/<file>.gguf --host 0.0.0.0 --port 8201 -t <threads>
    ```
    (Bentuk argumen Docker **harus dicocokkan** dengan `docs/docker.md` repo Peregrine dan dengan
    `parsePeregrineCmd`; cek apakah image menerima `hf:` dan di mana cache HF ditulis untuk uid 65532.)
  - Export fine-tune: baris tambahan `curl -fL -o model.gguf '<signed-url>'` lalu `-m ./model.gguf`
    (Docker: unduh ke folder yang di-mount ke `/models`, `-m /models/model.gguf`).
  - Versi diambil dari tag `pickPeregrineImage` (`0.4.2` → `v0.4.2`), bukan ditulis mati di dua tempat.
  - Selalu tampilkan peringatan: "Peregrine has no authentication. Keep port 8201 on a private network
    or behind a reverse proxy." dan perintah verifikasi `curl http://<host>:8201/health`.
  - Plus perintah `peregrine bench -m ... --json` untuk diukur di mesin tersebut (lalu ditempel, A6).
- Tautan unduh export fine-tune:
  - Deployer: `GET /artifacts/finetune?tag=<tag>&quant=<q>` → stream file. Implementasi: buat container
    pembantu (berhenti, tidak dijalankan) yang me-mount volume TL read-only, lalu Docker API
    `GET /containers/<id>/archive?path=/tl/rantai_merged/<tag>/<tag>.<quant>.gguf` (tar satu berkas);
    stream isi berkas dari tar ke respons (`Content-Length` dari header tar), hapus container setelahnya.
    Validasi `tag` dengan `FINETUNE_TAG_RE`, `quant` dengan `EXPORT_OUTTYPES`. Satu unduhan sekaligus
    cukup (kunci sederhana, terpisah dari `acquireEngineOp` agar tidak memblok deploy). Tambahkan path
    ke `DeployerPath` dan dukung respons stream di `engine-deployer-client` (fungsi terpisah, jangan
    mengubah `engineDeployerCall` yang JSON).
  - Frontend: `POST /api/edge/artifacts/sign { fineTuneJobId, quant }` (guardApi) → URL
    `/api/edge/artifacts/download?tag=&quant=&exp=&sig=` dengan HMAC-SHA256 atas `tag|quant|exp`
    memakai secret server (env baru `EDGE_LINK_SECRET`; bila kosong turunkan dari secret sesi yang
    sudah ada di `src/lib/auth.ts` — cek nama env-nya, jangan pernah dicetak). Kedaluwarsa 1 jam.
  - `GET /api/edge/artifacts/download` **tidak** memakai `guardApi` (mesin edge tidak punya cookie), tapi
    wajib signature valid + belum kedaluwarsa, bandingkan dengan `timingSafeEqual`. Proxy stream dari
    deployer. Pastikan middleware auth (`src/proxy.ts` atau `middleware.ts`, cek mana yang dipakai Next
    versi ini) mengecualikan path ini **saja**.
  - URL dasar untuk perintah: `PUBLIC_BASE_URL` bila di-set, bila tidak dari header `Host` permintaan.

### 2.6 Feature status dan dokumen

- `src/lib/feature-status.ts`: entri `cpu-bench` dan `edge-machines` mulai `planned`; naik ke `live`
  setelah uji di box (§4) lolos.
- `docs/ROADMAP.md` §2: tandai butir 1–5 sesuai kondisi akhir; `docs/ARSITEKTUR.md`: tab CPU / Edge,
  endpoint deployer baru, dua store baru; `docs/DEPLOY-PORTAINER.md` / `.env.example`:
  `EDGE_LINK_SECRET`, `PUBLIC_BASE_URL`, `EDGE_ALLOW_INTERNAL`.

---

## 3. Tahapan eksekusi (untuk Sonnet)

Setiap tahap diakhiri `npx tsc --noEmit`, `npx eslint <berkas yang diubah>`, dan `npx vitest run <tes
terkait>` hijau. Node lokal v18 terlalu tua: pakai
`PATH=/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/node/node-v22.11.0-linux-x64/bin:$PATH NODE_OPTIONS=--experimental-require-module`.

| # | Tahap | Berkas utama | Tes minimal |
|---|---|---|---|
| E1 | Fungsi murni: `parseBenchOutput`, validasi request bench, `buildInstallCommands`, validasi URL mesin (SSRF), sign/verify link, derivasi quant | `serve-peregrine-bench.ts`, `edge-install.ts`, `edge-probe.ts`, `edge-link.ts` | unit: JSON dengan log di depan, JSON rusak, batas thread/token, URL ditolak/diterima, signature kedaluwarsa/salah/benar, perintah HF vs export vs Docker |
| E2 | Deployer: endpoint bench + `dockerStats` + endpoint artifact stream; build deployer | `serve-peregrine-bench.ts`, `docker-client.ts`, `src/deployer/server.ts`, `deployer/deployer.cjs` | unit dengan docker-client di-mock: sukses, gagal parse, container selalu dihapus, mutex dilepas saat gagal, 409 saat op lain jalan, guardrail RAM menolak |
| E3 | Store + BFF bench & akurasi | `cpu-bench-store.ts`, `api/serve/peregrine/bench`, `api/edge/benchmarks/**` | route test: simpan idempoten saat done, tempel JSON, tautan akurasi menolak dataset beda / engine bukan peregrine |
| E4 | Store + BFF mesin edge + probe | `edge-machine-store.ts`, `api/edge/machines/**` | route test: token tidak pernah bocor di GET, probe online/offline/timeout, URL internal ditolak |
| E5 | Link unduh export | `api/edge/artifacts/**`, pengecualian middleware | route test: tanpa sig 401, sig kedaluwarsa 401, sig benar → proxy dipanggil; path lain tetap butuh login |
| E6 | UI tab CPU / Edge | `edge-tab.tsx` + subkomponen, `serve-page.tsx`, `nav.ts` (kata kunci pencarian "edge", "benchmark") | tes komponen ringan (render tabel kosong/berisi, dialog install menghasilkan perintah), Playwright: tab terbuka tanpa error |
| E7 | Dokumen + feature status + `AI_KNOWLEDGE_LOG.md` | §2.6 | — |
| E8 | Commit lokal (belum push/rilis) | — | `npx vitest run` penuh + `npx tsc --noEmit` + `next build` |

Rilis dan deploy ke box **bukan** bagian Sonnet: peninjau yang melakukannya setelah izin pengguna.

---

## 4. Uji di box (oleh peninjau, setelah izin)

1. Rilis `v0.59.0`; ganti `rantai-frontend` dan `rantai-deployer` (simpan container lama untuk rollback);
   set `EDGE_LINK_SECRET`.
2. Benchmark `qwen3-1.7b` yang sedang dilayani Peregrine (source `served`), lalu satu HF GGUF dalam dua
   quant (mis. Qwen2.5-0.5B Q4_K_M dan Q8_0). Cek: angka masuk akal (decode Q4 > Q8), RAM puncak terisi,
   container bench terhapus, Peregrine tetap melayani chat selama dan sesudah bench.
3. Benchmark export fine-tune yang ada (mis. `rantai-e2e-ok-muf17k0e-f7c2ce1d`).
4. Tautkan akurasi: satu run Classification engine Peregrine + satu run referensi GPU di dataset sama.
5. Tambah mesin edge: `http://peregrine:8201` dengan `EDGE_ALLOW_INTERNAL=true` sementara → Online,
   model terbaca; URL ngawur → Offline dengan pesan jelas.
6. Link unduh export: unduh lewat `curl` tanpa cookie dengan URL bertanda tangan → berkas utuh (cek
   ukuran); URL diubah satu karakter → 401.
7. Perintah pasang Docker dijalankan di container sementara di box **hanya dengan izin pengguna**; bila
   tidak, cukup verifikasi bentuk perintah terhadap `docs/docker.md`.
8. Playwright `ui.spec` + tes tab baru; `feature-status` naik ke `live`; `EDGE_ALLOW_INTERNAL` dimatikan lagi.

---

## 5. Aturan untuk eksekutor

- Commit dengan `git -c user.name="Idham Multazam" -c user.email="idhammultazam7@gmail.com"`.
  **Tanpa baris `Co-Authored-By` atau atribusi Claude** di commit.
- Jangan push, jangan tag, jangan rilis, jangan sentuh box (Portainer, deployer, container apa pun).
- Jangan mengubah repo Peregrine maupun RantAI-Agents; repo Peregrine hanya dibaca.
- Jangan mencetak secret/token/password apa pun.
- Next.js di repo ini versi 16 dengan perubahan besar: baca panduan terkait di
  `node_modules/next/dist/docs/` sebelum menulis route/middleware.
- Ikuti pola yang ada (guardApi, createJsonDirStore, engineDeployerCall, SegmentedTabs/useUrlTab,
  komponen UI di `src/components/ui`). Jangan menambah dependensi baru tanpa alasan kuat.
- Tambah entri `AI_KNOWLEDGE_LOG.md` (append-only, UTC+7) per tahap.
- Bila ada asumsi di rencana ini yang ternyata salah di kode (mis. bentuk entrypoint image, nama env
  secret sesi, middleware), ikuti kode dan catat penyimpangannya di log + laporan akhir.

## 6. Risiko

| Risiko | Mitigasi |
|---|---|
| Bench berebut CPU dengan Peregrine yang melayani | Peringatan di UI; thread dibatasi; mutex mencegah bentrok dengan deploy |
| Memori box mepet (GB10 unified memory) | Guardrail 8 GiB + limit memori container bench |
| Link unduh bocor | HMAC, kedaluwarsa 1 jam, hanya file export yang tervalidasi, hanya-baca |
| SSRF lewat probe mesin | Validasi URL + blokir host internal; hanya GET `/health` dan `/v1/models`, timeout pendek |
| Angka box ≠ angka mesin tujuan | Kolom Mesin di tabel; tempel hasil dari mesin tujuan |
