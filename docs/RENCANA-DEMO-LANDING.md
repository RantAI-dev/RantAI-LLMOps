# Rencana: build demo Vercel hijau, demo lengkap, landing diperbarui, rilis v0.62.0

Disusun 11 Des 2026 (UTC+7) oleh planner. Eksekutor: Sonnet. Penguji: Haiku.
Repo app: `/media/idham/Data/Project/NQRust-LLMOps` (origin `RantAI-dev/RantAI-LLMOps`).
Repo landing: `/media/idham/Data/Project/RantAI-LLMOps-Landing` (origin `RantAI-dev/RantAI-LLMOps-Landing`).

Aturan yang berlaku di semua tahap:
- Commit: `git -c user.name="Idham Multazam" -c user.email="idhammultazam7@gmail.com" commit ...`, **tanpa** baris Co-Authored-By atau atribusi AI apa pun. Push hanya ke `origin`.
- Jangan pernah mencetak secret (env container, token HF, S3, `APP_PASSWORD` box). Jangan dekripsi env Vercel.
- Jangan ubah VPN box. Jangan sentuh container tim lain (hanya `rantai-frontend`, `rantai-deployer` dan cadangan rollback kita).
- Semantic Duo tidak boleh menyala di demo. App ini bukan untuk ponsel (landing iya).
- Box (DEMO_MODE mati) harus berperilaku persis sama: `/` tetap redirect ke `/dashboard`, tidak ada landing di app.
- Next di app ini 16.2.6 dengan perubahan besar: baca `node_modules/next/dist/docs/` sebelum menulis kode yang menyentuh konfigurasi/route.
- Setiap aktivitas berarti: tambah entri di `AI_KNOWLEDGE_LOG.md` (append-only, UTC+7).

Node 22 untuk build lokal: `export PATH=/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/node/node-v22.11.0-linux-x64/bin:$PATH` (Node sistem 18.19 terlalu tua).

---

## 1. Temuan

### 1.1 Build Vercel (Tugas 1)

| # | Temuan | Bukti | Keparahan |
|---|---|---|---|
| B1 | Build Production Vercel merah sejak **17 Nov 2026**. Deploy sukses terakhir: commit `8709763` (16 Nov). Gagal pertama: `ac73a9b` "Duo page ... (#2)" yang menambah `maxDuration = 900`. Commit terbaru `fee190c` juga gagal (`dpl_BckHKb6hNo5ioNqYGBk2amnkzwc6`). | `gh api repos/RantAI-dev/RantAI-LLMOps/commits/fee190c/status` → `Vercel failure`; riwayat deployment GitHub | S1 |
| B2 | Tiga route melebihi batas Hobby 300 dtk: `src/app/api/duo/chat/route.ts` (900), `src/app/api/duo/gw/[...path]/route.ts` (900), `src/app/api/duo/rooms/[id]/live/route.ts` (3600). Route lain sudah ≤ 300 (decision/models 300, evals/submit 300, finetune/export 300, finetune/submit 300, models/download 300, serve/sglang 300, serve/vllm 300, transcribe 150, generations/complete 120, speak 90). | `grep -rn maxDuration src` | S1 |
| B3 | `maxDuration` **tidak berpengaruh** di box: server Next (`next start`/standalone) tidak membacanya sama sekali; string itu hanya ada di `typegen.js` dan aturan TS plugin (`node_modules/next/dist/server/...`). Dokumen Next: "Deployment platforms can use maxDuration from the build output". Jadi menurunkan ke 300 aman untuk box. Catatan: nilai harus literal statis (tidak bisa `DEMO_MODE ? 300 : 900`). | `grep -rln maxDuration node_modules/next/dist/server` | info |
| B4 | Peringatan Turbopack "Encountered unexpected file in NFT list": `dataDir()` di `src/lib/json-dir-store.ts` (`path.join(process.cwd(), ".rantai-data")`) membuat tracer menyertakan **seluruh proyek** ke 84 fungsi (diukur di build lokal: `backend/`, `trainers/`, `docs/`, `AI_KNOWLEDGE_LOG.md`, `package-lock.json`, ~18 MB per fungsi tanpa file yang tidak di-commit). Belum melampaui 250 MB, tetapi memperlambat deploy dan ikut membawa dokumen internal ke bundle fungsi. Kemungkinan besar sumber sebagian dari "6 warnings" di Vercel. | `scratchpad/demobuild.log`; `.next/server/app/api/evals/asr/route.js.nft.json` | S2 |
| B5 | Log build Vercel tidak bisa dibaca dari sesi ini: Vercel MCP mendapat 403 untuk scope `idhamtrycodes-projects` (perlu `authorize_team_access` oleh user). Jalur pengganti: status commit GitHub (pass/fail) dan `npx vercel inspect <dpl> --logs` oleh user. Keenam warning belum terverifikasi satu per satu. | error MCP 403 | info |
| B6 | Hal lain yang ditolak Hobby sudah dicek: tidak ada `runtime = "edge"`, tidak ada `preferredRegion`, tidak ada `vercel.json` (cron/functions), `.vercelignore` hanya `backend/`. Build lokal `NEXT_PUBLIC_DEMO_MODE=true next build` **lulus** (Turbopack, 1 warning B4). | build lokal 11 Des | info |
| B7 | `experimental.proxyClientMaxBodySize: "110mb"` tidak berlaku di Vercel (batas body fungsi 4,5 MB); hanya runtime, bukan error build. Di demo semua upload harus no-op sebelum body besar terkirim. | `next.config.ts` | S3 |

### 1.2 URL demo dan landing yang sedang live

| # | Temuan | Keparahan |
|---|---|---|
| U1 | Demo yang live (`https://rant-ai-llm-ops.vercel.app`) adalah build ~25 hari lalu: sidebar lama (Interact, Hub, Notes, Workflows, Compute); `/deploy?tab=edge` dan `/playground?tab=speech` → 404. | S1 |
| U2 | URL yang diberikan, `rant-ai-llm-ops-git-main-idhamtrycodes-projects.vercel.app`, dilindungi Vercel Deployment Protection (302 ke `vercel.com/sso-api`): **tidak publik**. URL publik yang benar: `https://rant-ai-llm-ops.vercel.app` (307 ke `/login`). | S1 |
| U3 | Landing live `https://llmops.rantai.dev` (Vercel, project `rantai-llmops-landing` di tim yang sama, deploy otomatis dari `main` via integrasi GitHub; Production terakhir 23 Sep `4e46040`). Semua tombol "View demo" menunjuk ke `https://demo.llmops.rantai.dev` yang **tidak punya DNS**: link mati hari ini. | S1 |
| U4 | Repo landing punya cabang teman tim yang belum di-merge: `origin/feat/landing-revamp` (6 commit, 1–8 Des, mtharreqq, ~6.000 baris, EN di `/` + ID di `/id`, aturan "mock netral, tanpa skor nyata", tanpa link demo) dan `origin/feat/analytics-snippet` (2 Des, collector analitik). Mengubah `main` tanpa koordinasi akan bentrok. Ada juga perubahan lokal belum di-commit: `public/logo/rantai-mark.svg`. | S1 (blokir L) |

### 1.3 Celah demo per halaman (Tugas 2)

Diaudit di build demo lokal (`next start` port 3917, env backend dikosongkan, `RANTAI_DATA_DIR` kosong) dengan curl ke semua route GET dan Playwright ke 31 URL (1440×900). Hasil mentah: `scratchpad/demo-api-probe.txt`, `scratchpad/demo-audit/audit.txt`, screenshot di `scratchpad/demo-audit/shots/`. Tidak ada `pageerror` di halaman mana pun; masalahnya isi kosong, pesan "not set up", dan data yang tidak aman dipublikasikan.

Skala: **S1** error/terblokir atau merusak kesan; **S2** kosong atau "not configured" di fitur jualan; **S3** kosmetik/basi.

| Halaman / tab | Keadaan di demo sekarang | Kep. |
|---|---|---|
| Global: sidebar | Grup "Apps → Semantic Duo" tampil bila `DUO_ENABLED` tidak di-set (default nyala). `/duo` menampilkan "Not configured" + 3 × 503 (`/api/duo/gw/healthz`, `/v1/conversations`, `/v1/kb/status`). Demo live lama tidak menampilkan Duo. | S1 |
| Global: data fixture | Tidak aman publik: `s3://buku-korpus/...` (nama korpus klien), `amal-malware-v4` / `rantai-amal-classifier-v4` (proyek lain), id job mirip prefiks id TL asli (`c653fc81-demo`, `b95ccad0-demo`, `26f5f0fa-demo`, `0a7acadf-demo`, ...), id provider `56b5f6dc-demo`, email `admin@rantai.ai`, deskripsi "kurikulum SD/SMP/SMA". File: `src/lib/demo/tl.ts`, `src/lib/demo/stores.ts`, `src/lib/demo/traces.ts`. | S1 |
| Global: tulis di Vercel | Store berbasis file (`json-dir-store`, set eval ASR/TTS/VLM/decision, edge machines, cpu bench, rating TTS, chat images, gen history) menulis ke `/var/task/.rantai-data` yang read-only di Vercel → POST berisiko 500. `job-log-store` sudah menelan error. | S2 |
| Login | "Mode demo — akses terbuka" (teks Indonesia di UI berbahasa Inggris). | S3 |
| Dashboard | Terisi. "Last eval score 98.0% rantai-ask-4b · arc_easy,winogrande,hellaswag": skor grounding diberi label tugas benchmark; `ask-8b` juga 98.0%. | S3 |
| Models → Your models | Hanya 3 model Ollama GGUF; tidak ada baris speech (Whisper, MMS-TTS) yang masuk di v0.60/v0.61. | S2 |
| Models → Hugging Face | Daftar trending langsung dari HF (bekerja). Bisa menampilkan nama pihak ketiga yang canggung (mis. repo "Uncensored"). | S3 |
| Datasets | 4 dataset teks, semua "ROWS 0 / VALID ROWS 0" (terlihat rusak); tidak ada dataset audio (ASR/TTS). | S2 |
| Fine-tune → Single run | Kartu metode lengkap (SFT, GRPO, TTS, Decision, Vision, Speech recognition). Riwayat hanya job teks; tidak ada job ASR/TTS/Vision, jadi pemutar sampel TTS (Before/After) dan hasil WER tidak pernah tampil. `/api/finetune/<id>/artifacts` → `samples: []`. | S2 |
| Fine-tune → Sweep / Compare | Terisi. | – |
| Evaluate → Benchmarks (Run / Compare / Base vs fine-tune) | Terisi untuk Run; Compare dan Base vs fine-tune perlu dicek setelah klik (tidak dari URL). | S3 |
| Evaluate → Grounding / Classification | Riwayat terisi; "Load from S3/MinIO" memberi pesan "S3/MinIO is not configured" (wajar). Nama model classifier perlu diganti (lihat fixture). | S3 |
| Evaluate → Side-by-side | Form terisi, riwayat kosong (`/api/generations/history` → `[]`). | S3 |
| Evaluate → Advanced → Decision | "This workspace has no decision server configured". | S2 |
| Evaluate → Advanced → Vision | Kosong (tidak ada set/run). | S2 |
| Evaluate → Advanced → Speech (ASR) | "Speech recognition is not set up", tidak ada set/run, tidak ada Compare dengan interval. | S2 (fitur unggulan v0.60) |
| Evaluate → Advanced → Speech (TTS) | "Text to speech is not set up", tidak ada set/run/compare/MOS-lite. | S2 (fitur unggulan v0.61) |
| Prompts | Terisi. | – |
| Playground → Chat | Terisi, balasan canned streaming. | – |
| Playground → Speech (Transcribe / Speak) | "Speech recognition is not set up"; Speak dan "Check with speech recognition" tidak bisa dicoba. | S2 |
| Deploy → Engines | vLLM + Ollama aktif. Tidak ada kartu Peregrine/SGLang (boleh). | – |
| Deploy → Adapters | Terisi (base + ask/learn/practice). | – |
| Deploy → Speech | "Deploying speech models needs the RantAI deployer ... not connected". Tidak ada kartu ASR/TTS. | S2 |
| Deploy → CPU / Edge | "needs rantai-deployer", tabel benchmark kosong, mesin edge kosong, tautan unduh bertanda tangan tidak bisa ditunjukkan. | S2 |
| Deploy → API access | Terisi (2 kunci tersamar). Base URL `http://localhost:11435/v1` tampak seperti dev. | S3 |
| Deploy → Hardware | GPU terisi; panel kapasitas tidak tampil (`/api/serve/capacity` → `configured:false`). Teks "refresh tiap ~2,5 dtk" berbahasa Indonesia. | S2 |
| Jobs / Monitoring / Settings | Terisi. | – |

### 1.4 Angka nyata yang boleh dipakai (label jujur)

| Klaim | Angka | Sumber |
|---|---|---|
| ASR Whisper base vs fine-tune, FLEURS Indonesia test (300 ujaran, tidak pernah dilatih) | WER **17,9% → 16,6%**; ΔWER −1,29 poin, interval 95% **[−2,06; −0,44]**; CER fine-tune 4,5%; median latensi 171 vs 172,5 ms | `AI_KNOWLEDGE_LOG.md` (v0.60.2, baris "Base vs fine-tune (fleurs-id-test 300)") |
| TTS suara dasar MMS-TTS Indonesia, 100 kalimat FLEURS, juri Whisper fine-tune | CER round-trip **4,9%** (WER 19,6%, RTF 0,48). Fine-tune 1 penutur ±9 menit justru lebih buruk (CER 10,2%, ΔCER +5,31 [+4,50; +6,15], verdict "worse") | `docs/RENCANA-TTS.md` §7.1 |
| CPU bench (Peregrine, CPU Grace ARM di NVIDIA GB10), prefill / decode tok/s, RAM puncak | Qwen2.5-0.5B Q4_K_M 731,6 / 180,5, 503 MB; Q8_0 1147,8 / 158,6, 617 MB; Qwen3-1.7B Q4_K_M 291,1 / 60,1, 1,29 GB; ekspor fine-tune 0.5B q4_k_m 732,7 / 171,1, 479 MB | `AI_KNOWLEDGE_LOG.md` 9 Des (CPU/Edge v0.59.0) |
| Tautan unduh bertanda tangan | berlaku 1 jam; signature salah/kedaluwarsa → 401 | idem |

Jangan pakai: skor grounding 98% (data klien), angka khas deployment UGM, logo pelanggan, testimoni, jumlah pengguna. Untuk landing, sebut perangkat keras dan ukuran set di setiap angka. Catatan lisensi: MMS-TTS dan INDspeech berlisensi non-komersial, jadi **jangan** menyajikan audio buatan MMS di demo/landing; sebut namanya saja sebagai teks hasil ukur internal.

---

## 2. Tahap V: build Vercel hijau

Semua di repo app, satu commit per langkah boleh digabung jadi 2–3 commit.

**V1. Batasi `maxDuration` ke 300.**
- `src/app/api/duo/chat/route.ts`, `src/app/api/duo/gw/[...path]/route.ts`, `src/app/api/duo/rooms/[id]/live/route.ts`: ganti nilainya menjadi `300` dan ganti komentar menjadi: `// Vercel Hobby rejects more than 300 s. A self-hosted Next server ignores maxDuration, so the box keeps its long Duo streams.`
- Pastikan relay Duo tidak bergantung pada nilai itu (grep sudah memastikan tidak ada pemakaian runtime).

**V2. Cek statis yang menggagalkan CI.**
- Buat `scripts/check-vercel-limits.mjs` (Node, tanpa dependensi): telusuri `src/app/**/{route,page,layout}.{ts,tsx}`, cari `export const maxDuration = <x>`; gagal (exit 1, cetak `file:line nilai`) bila `<x>` bukan bilangan bulat literal atau > 300. Juga gagal bila ada `export const runtime = "edge"` atau `export const preferredRegion` berisi array (multi-region perlu Pro). Batas dibaca dari `VERCEL_MAX_DURATION` (default 300).
- `package.json`: script `"check:vercel": "node scripts/check-vercel-limits.mjs"`.
- `.github/workflows/ci.yml`: langkah `- name: Vercel limits` → `run: npm run check:vercel` sebelum "Build".
- Unit test kecil `scripts/check-vercel-limits.test.mjs` atau `src/lib/...test.ts` tidak wajib; cukup uji manual di bawah.
- Terima bila: di commit sebelum V1, `npm run check:vercel` keluar 1 dan menyebut tepat 3 file; setelah V1 keluar 0.

**V3. Hilangkan trace seluruh proyek (B4).**
- Cari semua `process.cwd()` di `src/lib` (`grep -rn "process.cwd()" src/lib`): minimal `json-dir-store.ts` (`dataDir`), `job-log-store.ts` (`DATA_DIR`), dan store lain yang membangun path dari cwd. Ubah menjadi `path.join(/*turbopackIgnore: true*/ process.cwd(), ".rantai-data")` (lihat `node_modules/next/dist/docs/01-app/02-guides/lazy-loading.md` dan `03-api-reference/08-turbopack.md`, bagian magic comments).
- Docker build (`DOCKER_BUILD=1`, webpack) tidak terpengaruh; data box ada di volume `RANTAI_DATA_DIR`.
- Terima bila: log build tidak lagi berisi "Encountered unexpected file in NFT list", dan `python3 -c` cek `.next/server/app/api/evals/asr/route.js.nft.json` tidak memuat path `backend/`, `trainers/`, `docs/`, `AI_KNOWLEDGE_LOG.md`.

**V4. Duo mati di demo.**
- `src/lib/duo-enabled.ts`: bila `NEXT_PUBLIC_DEMO_MODE === "true"`, kembalikan `true` **hanya** jika `DUO_ENABLED` eksplisit `true/1/on`; selain itu `false`. Di luar demo perilaku tetap (default nyala).
- Tambah kasus di `src/lib/duo-enabled.test.ts`: "demo mode hides Duo unless DUO_ENABLED is on", "outside demo the default stays on".
- Cek apa yang terjadi bila `/duo` dibuka saat Duo mati (redirect atau pesan). Terima bila sidebar demo tanpa grup "Apps" dan `/duo` tidak menghasilkan request 503.

**V5. Build lokal mode demo.**
```bash
cd /media/idham/Data/Project/NQRust-LLMOps
export PATH=<node22>/bin:$PATH
npm run check:vercel
npx tsc --noEmit && npm test
NEXT_PUBLIC_DEMO_MODE=true NEXT_TELEMETRY_DISABLED=1 npx next build 2>&1 | tee /tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/demobuild-v.log
npx next build   # build normal juga harus lulus (perilaku box)
```
Catatan: `.env.local` ikut terbaca saat build; untuk `next start` demo, kosongkan env backend agar tidak memanggil box: `INFERENCE_BASE_URL= OLLAMA_BASE_URL= APP_PASSWORD= RANTAI_DATA_DIR=<scratchpad>/demo-data NEXT_PUBLIC_DEMO_MODE=true npx next start -p 3917`. Setelah selesai hapus `.next` atau build ulang normal, agar `.next` tidak tertinggal dalam mode demo.

**V6. Push dan verifikasi Vercel.**
- Commit, push ke `origin main` (ini juga memicu CI dan GHCR hanya saat release, bukan saat push).
- Cek: `gh api repos/RantAI-dev/RantAI-LLMOps/commits/<sha>/status --jq '.statuses[]|.context+" "+.state'` → `Vercel success`. Bila masih gagal, minta user menjalankan `npx vercel inspect <dpl> --logs` atau mengizinkan akses tim Vercel MCP, lalu perbaiki error berikutnya.
- Terima bila: `curl -sI https://rant-ai-llm-ops.vercel.app/login` → 200 dan halaman `/deploy?tab=edge` (setelah login `rantai-admin`) 200 dengan sidebar baru.
- Env Vercel: pastikan (lewat dashboard, tanpa membaca nilai rahasia) `NEXT_PUBLIC_DEMO_MODE=true` ada di Production. `DUO_ENABLED` tidak perlu setelah V4.

---

## 3. Tahap D: fixture demo + smoke

Pola yang sudah ada: titik potong di lib (`tlFetch` → `src/lib/demo/tl.ts`; `inference-engines`, `gateway-store` → `src/lib/demo/stores.ts`). Teruskan pola itu: **cabang DEMO di modul lib, bukan di komponen**, fixture di `src/lib/demo/*.ts`, impor dinamis (`await import("@/lib/demo/...")`) agar build box tidak membawa fixture ke jalur panas. Semua bentuk data mengikuti tipe yang diekspor modul aslinya (impor `type` saja).

### D0. Bersihkan fixture lama (S1)
Ganti di `src/lib/demo/tl.ts`, `stores.ts`, `traces.ts`:
- `s3://buku-korpus/{ask,learn,practice}/...` → `s3://datasets/edu-qa/v2/`, `s3://datasets/tutor-dialogues/v5/`, `s3://datasets/quiz-gen/v1/`; dataset id sejajar (`edu-qa/v2`, ...); deskripsi netral bahasa Inggris ("Grounded QA over course material", ...).
- `amal-malware-v4`, `rantai-amal-classifier-v4`, `amal-classifier-v4`, `retention-amal-v4` → `ticket-intent-v1`, `support-intent-classifier`, label `Billing/Technical/Account/Sales/Other` (hapus tema malware).
- Id job/provider → jelas sintetis: `job-demo-train-01`, `job-demo-eval-01`, ..., `provider-local`.
- `user_info.email` → `demo@example.com`, nama `Demo admin`.
- Dashboard: job eval grounding pakai skor grounding dengan `tasks` = `"grounding"`; job benchmark pakai skor ARC/WinoGrande. `ask-8b` diberi skor berbeda atau tanpa skor.
- Gateway base URL demo: `https://llm.example.com/v1`.
- UI chrome: "Mode demo — akses terbuka" → "Demo mode — open access, password is prefilled"; "refresh tiap ~2,5 dtk" → "refreshes every ~2.5 s". Isi percakapan/prompt boleh tetap Bahasa Indonesia (produk untuk pasar Indonesia) asalkan generik.
- Terima bila: `grep -rniE "buku-korpus|amal|c653fc81|b95ccad0|26f5f0fa|0a7acadf|6dcd6da9|e17c9a20|e2f4b881|56b5f6dc|rantai\.ai|kurikulum" src/lib/demo` kosong.

### D1. Mutasi read-only di demo
- Tambah `demoWriteBlocked()` di `src/lib/demo.ts` yang mengembalikan `demoOk({ note: "Demo: changes are not saved" })`.
- Pakai di awal handler POST/PUT/PATCH/DELETE route yang menulis file atau memanggil backend dan belum punya cabang demo: `datasets/upload`, `datasets/speech/*`, `datasets/vision/*`, `evals/{asr,tts,vlm,decision}` (+ `sets`, `cases/[n]` PATCH), `edge/machines` (+ `[id]`, `probe`), `edge/benchmarks` (+ `accuracy`), `edge/artifacts/sign`, `serve/speech/{asr,tts}` (+ `stop`), `serve/peregrine` (+ `bench`), `chat-images`, `generations/complete` (sudah canned), `settings`, `prompts` (cek apakah sudah demo).
- Untuk upload, cek `DEMO_MODE` di **klien** sebelum mengirim file (hindari body > 4,5 MB ke Vercel): tampilkan toast "Uploads are disabled in the online demo".
- Terima bila: di build demo, `curl -X POST` ke tiap route di atas (dengan cookie) → 200 `{"demo":true}` dan tidak ada file baru di `RANTAI_DATA_DIR`.

### D2. Speech (ASR + TTS) — fixture `src/lib/demo/speech.ts`
Titik potong:
- `src/lib/speech-engines.ts`: `speechEngine()` → `configured:true` di demo; `listSpeechModels("asr")` → `whisper-small`, `whisper-small-id`; `listSpeechModels("tts")` → `mms-tts-ind`; `transcribe()` → teks canned; `synthesize()` → lihat Audio di bawah.
- `src/lib/deployer-client.ts`: `engineDeployerConfigured()` → `true` di demo; `engineDeployerCall(path)` → respons fixture per `DeployerPath`: `/engines/asr/status` (phase `ready`, model `whisper-small-id`, memori 1,6 GiB), `/engines/tts/status` (phase `ready`, device `cpu`, model `mms-tts-ind`), `/capacity` (CPU/RAM/GPU host + `speech[]` asr dan tts), `/engines/peregrine/status` dan `/engines/peregrine/bench/status` (idle, model `qwen2.5-0.5b-instruct-q4_k_m`), `/models/trained/speech` (1 ASR fine-tune, 1 TTS fine-tune), `/engines/{vllm,sglang}/status` (konsisten dengan `demoEngines()`), mutasi → `demoOk`.
- `src/lib/asr-eval-store.ts`, `asr-eval-set-store.ts`: list/read → set `fleurs-id-test` (300 ujaran, bahasa `id`, sumber "Google FLEURS, CC BY 4.0") dan 2 run selesai: `whisper-small` WER 0,1787 dan `whisper-small-id` WER 0,1659 CER 0,045, median 171 / 172,5 ms. Baris per kasus: ±12 baris contoh berlabel `illustrative` di fixture (komentar di kode), sisanya tidak ditampilkan; pastikan UI tidak menghitung ulang WER dari 12 baris itu (kalau UI menghitung dari `cases`, sediakan field ringkasan yang dipakai UI).
- `/api/evals/asr/compare`: di demo kembalikan objek perbandingan tetap: ΔWER −0,0129, interval [−0,0206; −0,0044], verdict `better` (bentuk mengikuti tipe hasil `pairedBootstrapDelta`/route compare). Jangan menghitung bootstrap dari baris ilustratif.
- `tts-eval-store.ts`, `tts-eval-set-store.ts`: set `fleurs-id-tts-100` (100 kalimat); run `mms-tts-ind` CER 0,0488 WER 0,196 RTF 0,48 dengan juri `whisper-small-id`; run fine-tune (nama netral `voice-ft-demo`) CER 0,1019 dan compare ΔCER +0,0531 [+0,0450; +0,0615] verdict `worse` — ini contoh jujur bahwa evaluasi menangkap regresi. MOS-lite: "not rated" (n = 0).
- `/api/serve/speech/models`: baris Registry `whisper-small` (HF), `whisper-small-id` (fine-tune, WER 16,6%, served), `mms-tts-ind` (HF, served). Pastikan Models → Your models ikut menampilkannya (cek `src/lib/models-catalog.ts` atau sumber baris speech di registry).
- Datasets: tambah 2 dataset audio di fixture TL atau di store speech dataset: `fleurs-id-train` (ASR, 16 kHz, ±2.600 klip) dan `voice-demo-150` (TTS, 150 klip, 24 kHz). Perbaiki "ROWS 0" dengan mengisi jumlah baris fixture dataset teks.
- Fine-tune jobs: tambah ke `allJobs()` di `src/lib/demo/tl.ts` satu job `subtype: "ASR"` (base `openai/whisper-small`, dataset `fleurs-id-train`, COMPLETE, skor WER) dan satu job `subtype: "TTS"` (base `facebook/mms-tts-ind`, dataset `voice-demo-150`, COMPLETE). Cek field yang dipakai `src/lib/finetune.ts` (sekitar baris 1240–1275) dan `job-list.tsx`.
- `src/lib/finetune-artifacts.ts`: `fetchJobSamples(jobId)` untuk job TTS demo → 2 sampel (`sample_a_before_training.wav`, `sample_a_after_training.wav`).

**Audio di demo — keputusan:** tidak ada audio sintetis MMS (lisensi non-komersial) dan tidak ada nada beep palsu. Default: **pemutar dinonaktifkan dengan penjelasan** — komponen pemutar (Playground Speak, sampel fine-tune TTS, kasus eval TTS, klip set ASR) menampilkan tombol play non-aktif dan teks "Audio playback is off in the online demo. On your server you hear the clip here." Transkrip, CER/WER dan durasi tetap tampil. Playground → Transcribe: tombol "Try a sample clip" memberi transkrip canned dengan label "Demo result"; upload/rekam mikrofon nonaktif dengan penjelasan yang sama. Opsi lanjutan (bukan bagian rencana ini): rekaman suara milik sendiri berlisensi jelas di `public/demo-audio/` bila user menyediakannya.

### D3. CPU / Edge — fixture `src/lib/demo/edge.ts`
- `cpu-bench-store.ts` `listBenchmarks()` → 4 record dari tabel 1.4 (label host "NVIDIA GB10 · Grace CPU (Arm)" (jangan menambah detail yang tidak diukur), tanggal 9 Des 2026, satu record punya akurasi tertaut bila tipe mendukung).
- `edge-machine-store.ts` `listMachines()` → 2 mesin sintetis: `store-kiosk-01` (Online, model `qwen2.5-0.5b-q4_k_m`, `https://edge-01.example.com:8201`), `field-laptop-02` (Offline, "No answer within 3 s"). Tanpa IP privat.
- `edge-link.ts` / `api/edge/artifacts/sign`: di demo kembalikan URL contoh `https://demo.example.com/api/edge/artifacts/download?...` dengan `exp` +1 jam; route download di demo → 404 dengan pesan "Downloads are disabled in the online demo".

### D4. Decision + Vision
- `decision-server.ts` `decisionServerState()` → `configured:true`, 1 model sintetis `support-triage-v1`; `decision-eval-*` list → 1 set + 1 run selesai dengan angka netral berlabel demo (tanpa klaim pemasaran).
- `vlm-eval-*` list → 1 set `chart-qa-mini` (20 baris, tanpa gambar asli: pratinjau gambar non-aktif seperti audio) + 1 run selesai. Angka dari `docs/UJI-END-TO-END.md` hanya bila jelas set publik (ChartQA 57,7% → 59,3%); bila ragu, pakai angka netral tanpa nama benchmark.
- Lainnya: `generations/history` → 2 entri contoh side-by-side.

### D5. Halaman yang dicek ulang setelah D0–D4
Dashboard (label skor), Models (baris speech), Datasets (baris > 0, audio), Fine-tune (job ASR/TTS, sampel TTS non-aktif-dengan-penjelasan), Evaluate (Benchmarks Compare + Base vs fine-tune setelah klik; Advanced: Decision, Vision, ASR + Compare, TTS + Compare + MOS-lite), Playground Speech, Deploy (Speech, CPU/Edge, Hardware dengan panel kapasitas, API access).

### D6. Playwright smoke demo
- Buat `tests/demo-smoke.spec.ts` (pakai `playwright.config.ts` dan `tests/global-setup.ts` yang ada; login demo memakai `APP_PASSWORD=rantai-admin`). Lewati otomatis bila halaman login tidak menampilkan teks demo (`test.skip`), agar tidak pernah berjalan terhadap box.
- Untuk tiap URL di daftar ini, buka, tunggu `networkidle` (maks 15 dtk), lalu assert: tidak ada `pageerror`; tidak ada respons `/api/*` ≥ 500; `main` innerText ≥ 200 karakter; tidak ada teks `not set up|not configured|not connected|No .* yet|Failed to` di `main` (kecuali daftar pengecualian eksplisit, mis. "S3/MinIO is not configured" di Grounding); sidebar tanpa "Semantic Duo".
  - `/dashboard`, `/models`, `/models?tab=huggingface`, `/datasets`, `/datasets?tab=huggingface`, `/finetune`, `/finetune?tab=sweep`, `/finetune?tab=compare`, `/evals`, `/evals?tab=grounding`, `/evals?tab=classification`, `/evals?tab=side-by-side`, `/evals?tab=advanced`, `/evals?tab=advanced&adv=asr`, `/evals?tab=advanced&adv=tts`, `/prompts`, `/playground`, `/playground?tab=speech`, `/deploy`, `/deploy?tab=adapters`, `/deploy?tab=speech`, `/deploy?tab=edge`, `/deploy?tab=access`, `/deploy?tab=hardware`, `/jobs`, `/monitoring`, `/settings`.
  - Sub-tab yang hanya bisa diklik: Benchmarks → "Compare runs" dan "Base vs fine-tune"; Advanced → "Decision model", "Vision model"; Playground Speech → "Speak".
- Juga: `/` (setelah login) → `/dashboard`; `/duo` tidak memicu 503.
- Jalankan:
```bash
# lokal (server demo port 3917 dari V5)
BASE_URL=http://localhost:3917 APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts
# Vercel (URL publik, BUKAN alias git-main yang dilindungi SSO)
BASE_URL=https://rant-ai-llm-ops.vercel.app APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts
```
- Catatan rate limit login (10/5 menit/IP): global-setup sudah login sekali.

### D7. Commit, push, verifikasi
- Commit per kelompok (D0, D1, D2, D3–D4, D6). `npx tsc --noEmit`, `npm test`, `npm run check:vercel`, build normal dan build demo lulus sebelum push.
- Setelah push: status Vercel `success`, smoke D6 terhadap URL Vercel lulus.

---

## 4. Tahap L: landing

### L0. Gerbang keputusan (wajib sebelum kode)
Cabang dasar. Default yang disarankan bila user tidak memilih lain: **kerjakan di cabang baru `feat/product-screens` dari `origin/feat/landing-revamp`** (arah desain terbaru, sudah EN + ID), hanya **menambah** bagian tangkapan layar, Speech, CPU/Edge dan CTA demo tanpa menulis ulang bagian teman tim; buka PR ke `main`, jangan push ke `main` (push ke `main` = Production `llmops.rantai.dev`). Alternatif: perbarui desain `main` (handoff `design_handoff_llmops_landing/`) di cabang `feat/demo-refresh`. Pemetaan bagian di bawah ditulis untuk keduanya. Perubahan lokal `public/logo/rantai-mark.svg` jangan ikut ter-commit tanpa konfirmasi.

Kebijakan cabang revamp ("tanpa skor nyata", "tanpa link demo") bertentangan dengan tugas ini; angka di §1.4 hanya dipakai dengan label perangkat keras dan ukuran set. Bila user memilih revamp, beri tahu mtharreqq lewat PR description.

### L1. Cara deploy landing
- Vercel project `rantai-llmops-landing` (tim `idhamtrycodes-projects`), integrasi GitHub: push ke cabang mana pun → Preview (`rantai-llmops-landing-<hash>-idhamtrycodes-projects.vercel.app`, kemungkinan dilindungi SSO); merge ke `main` → Production `https://llmops.rantai.dev`.
- Tanpa `vercel.json`; build `next build` (bun). Dev: `bun install && bun run dev` (port 3005).

### L2. URL demo
- `src/lib/branding.ts` (`main`) atau `src/lib/site.ts` (revamp): `demoUrl = "https://rant-ai-llm-ops.vercel.app"` (publik, sudah dicek 307 → `/login`). Jangan pakai alias `-git-main-` (SSO).
- Opsional bila user mau domain rapi: tambahkan domain `demo.llmops.rantai.dev` ke project Vercel `rant-ai-llm-ops` + CNAME `cname.vercel-dns.com` di DNS `rantai.dev` (butuh pemilik DNS), lalu ganti `demoUrl`.

### L3. Tangkapan layar dari build DEMO
- Skrip `scripts/capture-screens.mjs` di repo landing (pakai devDependency `playwright` yang sudah ada). Env `DEMO_URL` (default `http://localhost:3917`, lalu ulang terhadap `https://rant-ai-llm-ops.vercel.app` setelah D7 live). Login sekali (`rantai-admin`).
- Ukuran: viewport **1440×900**, `deviceScaleFactor: 2`, `colorScheme: "light"`, `reducedMotion: "reduce"`; tunggu `networkidle` + 1,5 dtk; sembunyikan kursor/caret; tangkap **area konten** (`main`) atau satu panel bila disebut. Varian gelap hanya untuk 2 gambar hero.
- Simpan ke `public/screens/<nama>.png` (lalu konversi ke `.webp` kualitas 82 dengan `sharp` atau `cwebp`, target ≤ 250 KB per gambar; simpan PNG asli di luar repo).
- Sebelum menangkap: pastikan tidak ada nama internal di layar (jalankan cek teks D0 pada `main.innerText`).

| Nama | URL / state | Area |
|---|---|---|
| `dashboard` (+ `dashboard-dark`) | `/dashboard` | penuh (sidebar + konten) |
| `finetune-methods` | `/finetune` | kartu "Training method" (SFT, GRPO, TTS, Decision, Vision, Speech recognition) |
| `finetune-live` (+ `finetune-live-dark`) | `/finetune`, klik job RUNNING → "Log & loss" terbuka | panel job dengan kurva loss |
| `finetune-tts-samples` | `/finetune`, buka job TTS demo | panel sampel Before/After (dengan catatan demo audio) |
| `evals-benchmarks` | `/evals` | form + Run history |
| `evals-retention` | `/evals`, klik "Base vs fine-tune" | konten |
| `evals-asr-compare` | `/evals?tab=advanced&adv=asr`, pilih kedua run → Compare | tabel WER + interval |
| `evals-tts-compare` | `/evals?tab=advanced&adv=tts`, Compare | ΔCER + verdict |
| `playground-chat` | `/playground`, kirim "Jelaskan apa itu teks berita." tunggu stream selesai | konten |
| `playground-speech` | `/playground?tab=speech`, "Try a sample clip" | konten |
| `deploy-engines` | `/deploy` | konten |
| `deploy-adapters` | `/deploy?tab=adapters` | konten |
| `deploy-speech` | `/deploy?tab=speech` | kartu ASR + TTS |
| `deploy-edge` | `/deploy?tab=edge` | tabel benchmark + mesin |
| `deploy-access` | `/deploy?tab=access` | gateway + kunci tersamar |
| `deploy-capacity` | `/deploy?tab=hardware` | panel kapasitas + GPU |
| `models-registry` | `/models` | tabel termasuk baris speech |
| `monitoring` | `/monitoring` | konten |

### L4. Bagian dan copy (English, nada sales, angka jujur)

Pertahankan design system yang ada (token warna, tipografi, radius, window chrome, eyebrow mono). Gambar tangkapan layar ditaruh di dalam window chrome yang sudah ada (`shared.tsx` di revamp; gaya "Run mock" di `main`) dengan `next/image`, `sizes` responsif, `alt` deskriptif, `loading="lazy"` kecuali hero.

1. **Nav** — anchor: Product · Speech · Edge · Serve · FAQ. Tombol kanan: "Try the demo" (primer, ke `demoUrl`, `target="_blank" rel="noopener"`) + "Contact sales".
2. **Hero**
   - Eyebrow: "Self-hosted · your data never leaves your infrastructure"
   - H1 (kata berputar tetap): "**Fine-tune / Evaluate / Serve** open models on your own hardware"
   - Sub: "RantAI LLMOps takes an open model from your data to a live, OpenAI-compatible endpoint — for text, vision and speech — on a GPU server you control, with CPU and edge export when you need it."
   - CTA: "Try the demo →" · "Contact sales". Mikrokopi di bawah CTA: "Live demo with sample data. No sign-up; the password is filled in for you."
   - Spec strip: Your GPU · Any open model · OpenAI-compatible · CPU & edge ready.
   - Visual: `main` → pertahankan mock animasi tetapi samakan sidebar dengan app (Dashboard; Build: Models, Datasets, Fine-tune, Evaluate, Prompts; Run: Playground, Deploy; Monitor: Jobs, Monitoring). Revamp → pertahankan `run-screens.tsx`, samakan label sidebar.
3. **Product tour** (baru, `#product`) — tab: Fine-tune · Evaluate · Playground · Deploy · Monitor; tiap tab 1 tangkapan layar + 3 poin.
   - Fine-tune: "One form for every method: instruction tuning (SFT), reasoning (GRPO), vision, decision models, speech recognition and voice." / "Watch loss and GPU live; every run keeps its settings." / "Sweeps and side-by-side run comparison built in."
   - Evaluate: "Standard benchmarks, grounding and classification checks on your own test sets." / "Base vs fine-tune with 95% confidence intervals, so you know a gain is real." / "Side-by-side answers for a human read."
   - Playground: "Chat with any served model or adapter." / "Transcribe audio and speak text with your speech models." / "Saved prompts with versions and aliases."
   - Deploy: "vLLM and Ollama on GPU, Peregrine on CPU." / "Many LoRA adapters on one base model — clients pick one with the model field." / "Capacity panel shows what still fits before you deploy."
   - Monitor: "Every request: model, engine, tokens, latency." / "Every job: status, logs, outputs."
4. **Platform (bento)** — kartu diperbarui:
   - "Your data stays put" (tetap).
   - "Text, vision and speech" — "Fine-tune chat models, vision-language models, Whisper speech recognition and VITS voices from the same console."
   - "Proof, not vibes" — "Speech recognition fine-tune on FLEURS Indonesian (300 held-out clips): WER 17.9% → 16.6%, and the 95% interval of the drop excludes zero." Label kecil: "Measured on our test server, Dec 2026."
   - "Catches regressions too" — "The voice evaluation reads synthesized speech back with Whisper. Our first one-speaker voice fine-tune scored worse than the base voice (CER 4.9% vs 10.2%) — the report said so before anyone shipped it." (Bila user menilai ini terlalu jujur untuk sales, ganti dengan kalimat tanpa angka fine-tune.)
   - "Bring your own engine" — vLLM, Ollama, Peregrine CPU.
   - "Dataset to endpoint, one place" — pipeline: import → fine-tune → evaluate → export → serve.
5. **Workflow (sticky)** — 5 langkah dengan tangkapan layar: 01 Get a model and data (`models-registry`), 02 Fine-tune (`finetune-live`), 03 Evaluate (`evals-retention`), 04 Try it (`playground-chat`), 05 Deploy (`deploy-adapters`).
6. **Speech** (baru, `#speech`) — H2 "Speech, end to end". Sub: "Upload recordings, fine-tune Whisper for your accent and vocabulary, measure word error rate with confidence intervals, and serve transcription and text-to-speech behind the same gateway." Poin: upload audio datasets (WAV/MP3/FLAC, checked on upload) · fine-tune speech recognition and voices · WER/CER evaluation with base-vs-fine-tune compare · `/v1/audio/transcriptions` and `/v1/audio/speech`. Gambar: `evals-asr-compare`, `deploy-speech`.
7. **CPU & edge** (baru, `#edge`) — H2 "Runs where there is no GPU". Sub: "Export a fine-tune to GGUF, benchmark it on CPU, and hand edge machines a signed download link that expires in an hour." Angka: "Qwen2.5-0.5B Q4_K_M: 180 tokens/s decode, 503 MB RAM" dengan label "CPU of an NVIDIA GB10 (Arm), measured Dec 2026". Gambar: `deploy-edge`.
8. **Serving** — tetap; tab kode tambah "Transcribe" (`curl .../v1/audio/transcriptions -H "Authorization: Bearer $KEY" -F file=@clip.wav -F model=whisper-small-id`). Poin tambah: "Per-client API keys; revoke one without touching the rest." Gambar kecil `deploy-access`.
9. **FAQ** — tetap + 3 baru:
   - "Does it handle speech?" → "Yes. Speech recognition (Whisper) and text-to-speech can be fine-tuned, evaluated and served from the same console, behind the same OpenAI-compatible gateway."
   - "Do we need a GPU for everything?" → "Training needs a GPU. Small models can be exported to GGUF and served on CPU or edge machines; the console benchmarks them for you first."
   - "How do we know a fine-tune actually helped?" → "Every evaluation can compare base and fine-tune on the same test set, with a 95% confidence interval on the difference."
10. **CTA** — H2 "See it running with sample data". Body: "Open the live demo: every screen is the real product, filled with sample data. When you are ready, we install it on your hardware." Tombol: "Try the demo →" · "Contact sales".
11. **Footer** — tambah link "Live demo".

Larangan: tanpa logo pelanggan, testimoni, jumlah pengguna, klaim "x× faster" tanpa sumber, nama klien/proyek internal, angka grounding 98%.

### L5. Pemeriksaan penerimaan landing
- `bun install && bun run build` lulus; `bun run lint` bila ada script-nya.
- Playwright (skrip `scripts/check-landing.mjs`) terhadap `bun run start` lokal dan Preview URL: viewport 1440×900 dan **390×844**: tidak ada scroll horizontal (`document.documentElement.scrollWidth <= innerWidth`), semua `img` `naturalWidth > 0`, tidak ada respons 4xx/5xx untuk aset, semua `a[href^=http]` ke demo memberi 200/307 tanpa redirect ke `vercel.com/sso-api`, tidak ada `pageerror`.
- Lighthouse kasar (`npx lighthouse <url> --preset=desktop` dan mobile default, bila tersedia): Performance ≥ 85 mobile, Accessibility ≥ 95, SEO ≥ 95; total gambar di atas lipatan ≤ 600 KB.
- `alt` semua tangkapan layar terisi; kontras teks pada navy sesuai token.
- `grep -rniE "buku-korpus|amal|ugm|98\.0%|testimonial" src public` kosong.
- Cabang + PR; jangan merge ke `main` tanpa persetujuan user.

---

## 5. Tahap R: rilis v0.62.0 dan swap box

Prasyarat: V dan D selesai, CI hijau, Vercel hijau, smoke demo lulus. User sudah menyetujui rilis v0.62.0 dan swap frontend (deployer hanya bila berubah).

1. **Cek perubahan deployer:** `git diff --stat v0.61.0..HEAD -- src/deployer deployer/` . Kosong → **tidak** swap deployer. Ada isi → swap deployer juga.
2. **Rilis:** `gh release create v0.62.0 --target main --title "v0.62.0" --notes-file <scratchpad>/rel_0620.md` (catatan: Vercel demo fix, demo fixtures, Duo off in demo, Vercel limits check; tanpa atribusi AI). Tunggu workflow "Publish GHCR Image" (`gh run list --workflow ghcr.yml -L 1`) sukses → `ghcr.io/rantai-dev/rantai-llmops-fe:v0.62.0`.
3. **Swap frontend:** `python3 <scratchpad>/swap_fe.py v0.62.0 v0.61.0` (tanpa env tambahan). Kontainer lama jadi `rantai-frontend-v0.61.0` (stopped) = rollback. Skrip tidak mencetak env.
4. **Swap deployer (hanya bila langkah 1 tidak kosong):** `python3 <scratchpad>/swap_dep.py v0.62.0 v0.61.0` (skrip sudah pull dulu; cadangan `rantai-deployer-v0.61.0`).
5. **Smoke box (VPN sudah aktif; jangan diubah):**
   - `curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" http://10.17.254.27:3000/` → 307 ke `/login` (belum login) dan, dengan cookie, `/` → `/dashboard`.
   - `/login` 200 tanpa teks "Demo mode"; `GET /api/speech/engines` (cookie) masih `asr.configured` dan `tts.configured` true; `/api/serve/capacity` `configured:true`; sidebar masih menampilkan Semantic Duo (DEMO_MODE mati → default nyala seperti sebelumnya).
   - `docker logs` frontend bersih 2 menit pertama (lewat `ptr`, tanpa mencetak env).
6. **Rollback bila gagal:** stop `rantai-frontend`, rename jadi `rantai-frontend-v0.62.0-bad`, rename `rantai-frontend-v0.61.0` kembali ke `rantai-frontend`, start. Sama untuk deployer bila di-swap.
7. Catat di `AI_KNOWLEDGE_LOG.md` (versi, digest, kontainer rollback, hasil smoke).

---

## 6. Rencana uji Haiku

Haiku hanya membaca dan menguji; tidak mengubah kode, tidak swap kontainer, tidak mencetak secret. Simpan bukti di `scratchpad/demo-landing-test/`.

### T-A. Demo Vercel (`https://rant-ai-llm-ops.vercel.app`)
1. `gh api repos/RantAI-dev/RantAI-LLMOps/commits/$(git rev-parse origin/main)/status` → `Vercel success`.
2. `curl -sI https://rant-ai-llm-ops.vercel.app/login` → 200, tidak redirect ke `vercel.com/sso-api`.
3. `BASE_URL=https://rant-ai-llm-ops.vercel.app APP_PASSWORD=rantai-admin npx playwright test tests/demo-smoke.spec.ts` → semua lulus.
4. Manual (screenshot 1440×900): sidebar Build/Run/Monitor tanpa Semantic Duo; Evaluate → Advanced → Speech (ASR) menampilkan 17,9% dan 16,6% dan interval; Deploy → Speech dua kartu ready; Deploy → CPU / Edge 4 baris benchmark + 2 mesin; Hardware panel kapasitas tampil; pemutar audio menampilkan catatan demo.
5. Coba 1 mutasi tiap area (buat prompt, tambah mesin edge, upload dataset kecil < 1 MB): toast "Demo: changes are not saved" dan tidak ada error 500.
6. `main.innerText` semua halaman tidak memuat pola larangan D0.

### T-B. Landing (Preview URL PR, lalu Production setelah merge disetujui)
1. Build Vercel Preview landing sukses (status commit GitHub di repo landing).
2. `node scripts/check-landing.mjs <url>` untuk 1440 dan 390: tanpa scroll horizontal, tanpa gambar rusak, tanpa 4xx/5xx, tanpa `pageerror`.
3. Semua tombol "Try the demo" → `https://rant-ai-llm-ops.vercel.app` (200/307 ke `/login`).
4. Lighthouse (bila tersedia) memenuhi ambang L5; catat angka.
5. Periksa tiap angka di halaman punya label perangkat keras/ukuran set dan cocok dengan §1.4; tidak ada logo pelanggan/testimoni.

### T-C. Box (setelah R)
1. `/` → `/dashboard` (dengan login), `/login` tanpa teks demo.
2. `tests/ui.spec.ts` dan `tests/speech.spec.ts` dengan `BASE_URL=http://10.17.254.27:3000` (password dari env box lewat `scratchpad/run_pw.py`, tanpa dicetak) → lulus.
3. Semantic Duo tetap tampil di sidebar box; `/api/speech/engines` asr+tts configured; `/api/serve/capacity` configured.
4. Kontainer rollback `rantai-frontend-v0.61.0` ada dan stopped.

---

## 7. Pertanyaan terbuka

1. **(Memblokir L)** Landing dibangun di atas `origin/feat/landing-revamp` milik mtharreqq (disarankan, via PR) atau di atas `main`? Dan boleh merge ke `main` (= Production `llmops.rantai.dev`) setelah lulus uji, atau hanya PR?
2. (Tidak memblokir) URL demo publik: pakai `https://rant-ai-llm-ops.vercel.app` (default) atau siapkan `demo.llmops.rantai.dev` (butuh akses DNS `rantai.dev`)?
3. (Tidak memblokir) Kartu "Catches regressions too" dengan angka fine-tune TTS yang lebih buruk: tampilkan atau tidak?

## 8. Hasil eksekusi tahap V dan D (11 Des 2026)

**Commit di `origin/main`:** `dd0fce8` (cap maxDuration 300 + `check:vercel` di CI), `cf560a8` (Duo mati di demo kecuali `DUO_ENABLED` eksplisit), `551e749` (tracer tidak lagi menarik seluruh proyek), `565dd2c` (fixture netral + baru), `4226b94` (store dan klien deployer membaca fixture), `824317f` (semua tulis di demo dijawab 200 `demo:true`), `91aee7b` (pemutar audio non-aktif, Playground Speech tanpa audio), `decb1a7` (Playwright smoke demo), `c17eb83` (TTS hanya suara base, sesuai keputusan user).

**Gerbang:** `npx tsc --noEmit` bersih; vitest penuh lulus (178 file, 1821 tes, ditambah `src/lib/demo/fixtures.test.ts`); eslint bersih pada file yang diubah; `npm run check:vercel` OK; `next build` demo dan non-demo lulus **tanpa warning** (0 "unexpected file in NFT list", trace terbesar 3,2 MB, tanpa `backend/`, `trainers/`, `docs/`).

**Smoke demo:** `tests/demo-smoke.spec.ts` (27 halaman + sub-tab Benchmarks/Advanced/Speak, `/` → `/dashboard`, `/duo` 404, satu tulis ditolak sopan) lulus 33/33 di build lokal dan di `https://rant-ai-llm-ops.vercel.app` setelah build baru live. Pengecualian yang disengaja: Evaluate → Base vs fine-tune menampilkan keadaan kosong jujur ("No benchmarks for this model yet") karena tidak ada hasil retensi terukur; "S3/MinIO is not configured" di Grounding.

**Keputusan:** (1) TTS hanya suara base `mms-tts-ind` (CER 4,9%); tidak ada run, model, dataset, job, atau perbandingan fine-tune TTS di data demo. (2) Tautan akurasi CPU-vs-referensi tidak dibuat (tidak ada pasangan terukur). (3) Satu mesin ASR (`whisper-small-id`) dilayani, selaras dengan status deployer. (4) Tulis ke file store di Vercel tidak terjadi: semua handler tulis diblokir lebih dulu; upload (FormData) bahkan tidak dikirim dari browser.

**Sisa celah:** pratinjau gambar Vision tanpa gambar ("no image"); kapasitas host memakai angka terukur untuk memori tersedia dan kontainer ASR, sedangkan ukuran vLLM, load CPU, dan disk diberi label ilustratif di sumber; log pekerjaan menulis ke `RANTAI_DATA_DIR` bila ada (di Vercel ditelan).

**Kode deployer:** `src/deployer/` tidak berubah. Berubah hanya anotasi komentar (`docker-client.ts`, `engine-deployer.ts`) dan wrapper `Reflect.apply` netral di `host-runner.ts`; perilaku sama, tetapi source image deployer berbeda dari v0.61.0 (untuk tahap R).
