# Rencana — Speech lanjutan: pencari model terlatih, Registry, kapasitas, latensi fine-tune

Ditulis 10 Desember 2026, setelah Speech ASR MVP dirilis di **v0.60.1** (lihat `docs/RENCANA-SPEECH.md`). Di box,
`rantai-asr` sedang melayani Whisper-small hasil fine-tune (job `57e9b57e…`) dengan nama `whisper-small-id`.
Dokumen ini menutup empat masalah yang ditemukan saat uji box (`AI_KNOWLEDGE_LOG.md`, entri 10 Des 19:10 dan
entri "Speech box test"):

1. Deploy → Speech: deploy dari sumber **Fine-tune** gagal. Pencari model menjawab "has no speech model saved".
2. Model Registry tidak menampilkan model suara sebagai "Speech Recognition".
3. Panel kapasitas tidak menghitung memori `rantai-asr`.
4. Model fine-tune terukur ±3× lebih lambat dari base di eval (mean 600 ms vs 178 ms per klip, RTF 0,0477 vs 0,0141).

Eksekutor: Claude Sonnet, tanpa konteks lain selain dokumen ini dan repo. Penguji box: Claude Haiku. Peninjau:
Claude Opus dan pengguna. Hal yang belum pasti ditandai **[verifikasi]**: periksa di kode atau di box, jangan menebak.

---

## 0. Kondisi hari ini (sudah dicek di kode)

| Bagian | Fakta | Lokasi |
|---|---|---|
| Host runner di box | Frontend memakai `HOST_RUNNER=sidecar` dan `EXPORT_SIDECAR_URL=http://rantai-backend:8342`. Di mode ini `runHostScript` mengirim perintah ke sidecar backend lewat POST, bukan `docker exec`. | `docker-compose.portainer.yml:632-633`, `src/lib/host-runner.ts:24,99-153,167` |
| Allowlist sidecar | `_ALLOWED = (rantai_merge.sh, rantai_export_gguf.sh, rantai_serve_finetune.sh, nvidia-smi)`. Pemeriksaannya **hanya substring** (`any(tok in cmd …)`). Perintah lain dijawab `forbidden … __RANTAI_EXIT__:126`. | `docker/backend/export-server.py:25-30,47-50` |
| Pencari model suara | `LIST_CMD` = `find "$HOME/.transformerlab/orgs" … -name rantai_speech.json` + `sed`. Tidak ada token allowlist, jadi ditolak sidecar. `listTrainedSpeechModels` menelan error lalu mengembalikan `[]`. | `src/lib/trained-speech-models.ts:12-18,44-50` |
| Akibat di Deploy | `POST /api/serve/speech/asr` dengan `source:"finetune"` → 400 "Job … has no speech model saved (no rantai_speech.json)". Daftar pilihan di dialog diambil dari `/api/finetune/jobs` (job `kind==="asr"` yang COMPLETE), bukan dari pencari model. Jadi dialog tidak bisa membedakan "belum ada model" dari "pencari gagal". Untuk sementara, model di box di-deploy dengan `source:"hf"` + path TL (deployer menerimanya). | `src/app/api/serve/speech/asr/route.ts:64-67`, `src/modules/serve/components/speech-tab.tsx:73-77`, log 10 Des 19:10 |
| Pencari adapter teks | **Masalah yang sama.** `LIST_CMD` (`find … -name adapter_config.json`) tidak memuat token allowlist, sehingga di box selalu `[]`. Dipakai `/api/adapters` (daftar adapter di disk, tab Deploy → adapters) dan `/api/duo/deploy`. | `src/lib/trained-adapters.ts:9-35`, `src/app/api/adapters/route.ts:12`, `src/app/api/duo/deploy/route.ts:24` |
| Deployer | `rantai-deployer` memakai **image frontend** (`FRONTEND_IMAGE`, `node deployer/deployer.cjs`). Hanya me-mount `docker.sock`, **tidak** me-mount volume TL. Ia ikut diganti di setiap rilis frontend, sehingga perubahan deployer **tidak** membutuhkan image backend baru. | `docker-compose.portainer.yml:670-698` |
| Container pembantu | `runHelperContainer(name, script, env, binds, timeoutMs)` menjalankan `curlimages/curl:8.11.1` (alpine/busybox, `User 0:0`) sampai selesai, lalu menghapusnya di `finally`. Pola baca-saja volume TL sudah dipakai: `${tlVolume}:/tl:ro` (`FINETUNE_PROBE_SCRIPT`). Batasannya: log hanya **20 baris terakhir** (`dockerLogs(name, 20)`), dan byte kontrol dibuang dengan regex. Header multiplex Docker 8 byte bisa memuat byte yang bisa dicetak, jadi tidak aman untuk JSON. Belum ada `NetworkMode: none`. | `src/lib/serve-peregrine-deployer.ts:67,71,324-355,363-374,419-446`, `src/lib/docker-client.ts:154-161` |
| Volume TL | `PEREGRINE_TL_VOLUME` / `VLLM_TL_DATA_VOLUME`, default `rantai-llmops_tl_data`. `rantai-asr` me-mount-nya ke `/root/.transformerlab:ro`. Path model TL: `/root/.transformerlab/orgs/<org>/workspace/experiments/<exp>/jobs/<id>/models/<name>`. | `serve-speech-deployer.ts:44,54,298` |
| Rute deployer | Tabel `if (req.method … && path === …)`. `DeployerPath` adalah union tertutup **tanpa query string** (`engineDeployerCall(path, body)`). Build: `npm run build:deployer` → `deployer/deployer.cjs` (gitignored, dibuat oleh build Docker). | `src/deployer/server.ts:84-160`, `src/lib/deployer-client.ts:32-80` |
| Backend image | Box menjalankan image lokal `rantai-llmops-backend:fix7`, dibuat dari `docker/backend/Dockerfile.patch` (lapisan tipis, di-build di box lewat Portainer). Image ini tidak dibuat oleh CI. `export-server.py` jalan dari `/opt/rantai/export-server.py` (`entrypoint.sh:103`). Skrip `rantai_*.sh` disalin ke `/root/` (`Dockerfile:115-119`). Workflow GHCR saat rilis membuat image frontend dan backend-*slim*, tetapi box tidak memakai backend slim. | `docker/backend/Dockerfile.patch`, `.github/workflows/ghcr.yml`, log 8503-8517 |
| Registry | Halaman Model Registry hanya memetakan `data.servable` dari `/api/models/catalog`, yaitu **model Ollama**. Whisper tidak pernah ada di sana, sehingga pemetaan `taskOf` (speech → "Speech Recognition") dari S8 tidak pernah terpakai. `isTrainJob` sengaja `false` untuk ASR, dan `fetchFineTuned` khusus tag Ollama/GGUF chat (benar, jangan diubah). `speech` di `fetchDownloaded` hanya berlaku untuk model unduhan TL. | `src/modules/model-registry/services/model-registry-service.ts:34-39`, `src/modules/model-registry/lib/from-tl.ts:28-33`, `src/lib/finetune.ts:1163-1171,1357-1384`, `src/lib/models-catalog.ts:193-219`, `src/app/api/models/catalog/route.ts:23-35` |
| Hapus di Registry | `deleteModels`: id tanpa `/` yang bukan tag Ollama dianggap **sukses tanpa melakukan apa pun**. Bila baris suara bisa dihapus dari UI, pengguna akan melihat "berhasil" palsu. | `src/lib/models-catalog.ts` (`deleteModels`) |
| Kapasitas | `getHostCapacity` hanya memeriksa `ENGINE_IDS = ["ollama","vllm","sglang","peregrine"]`. `enginesMemoryBytes` = jumlah memori cgroup engine yang hidup. `findGpuFraction` hanya mengenal `VLLM_GPU_UTIL`/`SGLANG_MEM_FRACTION` (≥ 0,05). `rantai-asr` membawa `ASR_GPU_UTIL` (0,02–0,12) di env. Panel UI: `host-capacity.tsx:66,117,143`. **ASR tidak boleh masuk `ENGINE_IDS`** (Playground, metrics, dan LoRA membaca daftar itu). | `src/lib/engine-catalog.ts:17`, `src/lib/engine-deployer.ts:126-174,266-337`, `src/lib/engine-deployer-types.ts:27-78`, `serve-speech-deployer.ts:121-145,186,215` |
| Trainer Whisper | LoRA: bobot dimuat **bf16** lalu di-merge, sehingga yang tersimpan bf16. Full FT: **fp32**. `forced_decoder_ids=None`; `generation_config.language/task` di-set; disimpan `save_pretrained` + `processor` + `feature_extractor` + `generation_config`. Eval di trainer: greedy, `num_beams 1`. | `trainers/whisper-asr-train/train.py:191,317-325,419-437` |
| Eval ASR | 2 worker (`ASR_CONCURRENCY`), **tanpa permintaan pemanasan**. Laporan hanya `meanLatencyMs` dan `rtf = total latensi / total detik audio`. Tidak ada median/p90. Latensi per klip tersimpan di `cases[].latencyMs`. | `src/lib/asr-eval-runner.ts:20,45-55`, `src/lib/asr-eval.ts:65-79` |
| Deploy ASR | Ready = `/v1/models` menjawab. **Tidak ada transkripsi pemanasan.** Fase 0.3 mencatat permintaan pertama ±60 dtk (pemanasan vLLM, `--enforce-eager`). | `serve-speech-deployer.ts:229-250,312-318`; `RENCANA-SPEECH.md` Fase 0.3 |
| Angka latensi yang sudah ada | Base `whisper-small` (Fase 0.3, server hangat): 0,12 dtk untuk klip 9 dtk. Fine-tune (uji box §4, server hangat): **130–163 ms untuk klip 9,72 dtk**. Eval 300 klip: base run `909fa19d` mean 178 ms, fine-tune run `43ade15f` mean 600 ms. | log "Speech box test", log 10 Des 19:10 |

**Kesimpulan awal untuk butir 4 (perlu dibuktikan di L0).** Saat hangat, fine-tune melayani satu klip secepat base.
Selisih mean (600 − 178) × 300 klip ≈ 127 dtk. Angka ini hampir sama dengan **dua permintaan pertama (2 worker) yang
masing-masing kena pemanasan ±60 dtk**. Hipotesis utama: run fine-tune dijalankan tak lama setelah deploy, dan mean
tertarik oleh dua outlier. Hipotesis trainer (dtype, `generation_config`, berkas tokenizer, keluaran yang tidak berhenti)
tetap diperiksa, tetapi diperlakukan sebagai hipotesis kedua.

---

## 1. Lingkup

**Masuk:**
- **A. Pencari model terlatih tanpa sidecar backend.** Model suara (penanda `rantai_speech.json`) dan adapter teks
  (`adapter_config.json`) dicari oleh **deployer** lewat container pembantu yang me-mount volume TL read-only.
  Deploy → Speech memakai daftar ini, dan kegagalan pencari ditampilkan apa adanya (bukan "tidak ada model").
- **B. Registry**: model ASR fine-tune (dan base HF yang sedang dilayani `rantai-asr`) tampil dengan task
  "Speech Recognition", baca-saja (tidak bisa dihapus dari Registry).
- **C. Kapasitas**: `rantai-asr` dihitung di `/api/serve/capacity` sebagai layanan terpisah (`speech[]`), tanpa
  masuk `ENGINE_IDS`.
- **D. Latensi**: diagnosis baca-saja (L0), pemanasan setelah deploy ASR, permintaan pemanasan tak-dinilai di eval ASR,
  median/p90 latensi di laporan. Pengerasan trainer: dtype dicatat di penanda, `generation_config` dicek sama dengan
  base. Perbaikan trainer yang membutuhkan retrain **hanya** dikerjakan bila L0 membuktikan penyebabnya di trainer.
- Rilis **v0.60.2** (frontend + deployer). **Tidak ada image backend baru** (lihat §2.1).

**Tidak masuk:**
- Mengubah `export-server.py` atau allowlist sidecar. Pengerasan allowlist yang berbasis substring dicatat sebagai
  risiko (§6) dan dikerjakan terpisah.
- TTS, gateway suara, Ollama/Peregrine untuk audio.
- Menghitung ulang memori vLLM/SGLang chat dengan rumus baru. Hanya ASR yang memakai rumus `max(cgroup, reservasi)`.
- Menghapus model suara dari UI.

---

## 2. Desain

### 2.1 Butir 1: pilihan rute (keputusan)

| Opsi | Cara | Perlu image backend baru? | Menilai |
|---|---|---|---|
| **B (dipilih): deployer + container pembantu** | Endpoint deployer baru menjalankan skrip tetap di `curlimages/curl` dengan `tl_data:/tl:ro`, `NetworkMode: none`. Hasilnya diparse di Node. | **Tidak.** Ikut image frontend (v0.60.2). | Pola yang sudah terbukti (probe/copy Peregrine). Penanda D10 tetap jadi sumber kebenaran. Bisa ikut membaca `config.json`/`generation_config.json`, sehingga diagnosis butir 4 bisa dijalankan dari app. Input pengguna nol (jenis dipilih dari path tetap). Rollback = swap balik frontend/deployer, rutinitas yang sudah ada. |
| A: API HTTP TL | `GET /experiment/{exp}/jobs/{id}/models` → `{name, full_path}` (`backend/transformerlab/routers/experiment/jobs.py:1817`, `services/job_service.py:1047-1059`). | Tidak | Tidak bisa membaca isi penanda maupun `adapter_config.json`, jadi kembali menebak dari nama folder (melanggar D10). `full_path` bergantung pada storage TL (lokal vs s3). Dicatat sebagai **cadangan** bila deployer tidak dikonfigurasi. Tidak diimplementasikan sekarang. |
| C: skrip allowlist baru di backend | `rantai_find_models.sh` + entri `_ALLOWED`, image `fix8` dari `Dockerfile.patch`, swap `rantai-backend`. | **Ya** | Mengganti container TL produksi (antrian job, DB) demi sebuah `find`. Allowlist substring membuat setiap perintah yang memuat nama skrip lolos, jadi menambah entri berarti memperluas permukaan eksekusi shell. Hanya dipakai bila B gagal di box (prosedur di §2.6). |

Pengguna sudah mengizinkan penggantian `rantai-backend`. Izin itu **tidak dipakai** kecuali B gagal di box.

### 2.2 Deployer: pemindai model terlatih (butir 1)

Berkas baru `src/lib/serve-trained-models.ts` (berjalan di deployer):

- Rute (didaftarkan di `src/deployer/server.ts`, ditambahkan ke `DeployerPath`):
  `GET /models/trained/speech` dan `GET /models/trained/adapters` → `{ kind, scannedAt, models: [...], truncated: boolean }`.
  Tanpa query string (union `DeployerPath` tidak memuatnya).
- `runHelperContainer` diperluas dengan argumen opsional ke-6
  `opts?: { tail?: number | "all"; tty?: boolean; networkNone?: boolean; maxLogBytes?: number }`. Pemanggil lama tidak
  berubah perilakunya (default sama). `dockerLogs` menerima `tail: number | "all"`. Dengan `tty: true` (`Tty: true`
  di config), log **tidak** dimultiplex dan aman diparse. Pembersih byte kontrol yang lama tetap hanya untuk mode non-tty.
  `\r\n` dinormalkan.
- Skrip tetap (`TRAINED_SCAN_SCRIPT`). `KIND` hanya `speech` atau `adapters`, dipilih dari rute, tidak pernah dari input.
  Skrip ditulis dengan editor, bukan heredoc:
  ```sh
  set -eu
  case "$KIND" in speech) want=rantai_speech.json ;; adapters) want=adapter_config.json ;; *) exit 2 ;; esac
  n=0
  find /tl/orgs -mindepth 1 -maxdepth 10 -type f -name "$want" -path '*/jobs/*/models/*' 2>/dev/null | sort | while IFS= read -r f; do
    n=$((n+1)); [ "$n" -le 500 ] || { echo "@@TRUNCATED"; break; }
    d=$(dirname "$f")
    echo "@@MODEL $d"
    echo "@@MARKER"; head -c 65536 "$f"; echo
    if [ "$KIND" = speech ]; then
      for x in config.json generation_config.json; do
        [ -f "$d/$x" ] && { echo "@@FILE $x"; head -c 262144 "$d/$x"; echo; }
      done
      echo "@@SIZES"
      for x in "$d"/*; do [ -f "$x" ] && echo "$(stat -c %s "$x") $(basename "$x")"; done
    fi
    echo "@@END"
  done
  ```
  **[verifikasi]**: `find -path`/`-maxdepth`, `sort`, `stat -c`, `head -c` ada di busybox `curlimages/curl:8.11.1`
  (stat/head sudah dipakai skrip Peregrine). Bila `-path` tidak didukung, pakai glob shell untuk dua tata letak
  (`/tl/orgs/*/workspace/experiments/*/jobs/*/models/*/$want` dan `/tl/orgs/*/workspace/jobs/*/models/*/$want`).
- Parser murni `parseTrainedScan(text, kind)`:
  - prefiks `/tl/` → `/root/.transformerlab/`; path wajib cocok dengan
    `^/root/\.transformerlab/orgs/[A-Za-z0-9._-]+/workspace/(experiments/[A-Za-z0-9._-]+/)?jobs/([A-Za-z0-9-]+)/models/[A-Za-z0-9._-]+$`
    (selain itu dibuang). Sesudah prefiks diganti, untuk speech path harus lolos juga `TL_MODEL_PATH_RE` deployer ASR
    (ekspor regex itu, jangan disalin);
  - `JSON.parse` penanda (gagal → baris dibuang dan dihitung di `skipped`);
  - speech: `{ jobId, path, kind: marker.kind ("asr"|"tts", selain itu dibuang), base, language, merged, werBefore,
    werAfter, createdAt, dtype: config.dtype ?? config.torch_dtype ?? null, modelType: config.model_type ?? null,
    generation: pick(generation_config, ["max_length","num_beams","do_sample","language","task","forced_decoder_ids",
    "decoder_start_token_id","eos_token_id","pad_token_id","no_timestamps_token_id","is_multilingual",
    "suppress_tokens_count","begin_suppress_tokens"]) , weightsBytes: jumlah *.safetensors, files: string[] }`
    (`suppress_tokens_count` = panjang array; array besar seperti `lang_to_id` dan `alignment_heads` tidak dikirim);
  - adapters: `{ jobId, path, base: marker.base_model_name_or_path ?? "" }` (bentuk sama dengan `TrainedAdapter`).
- Cache per jenis 30 dtk + *single-flight* (pemanggil bersamaan menunggu janji yang sama). Nama container tetap
  `rantai-trained-scan-<kind>`. **Tidak** memakai `acquireEngineOp`, karena ini baca-saja dan tidak boleh memblok
  deploy. Timeout 60 dtk. Gagal → `DeployerError(502, "Could not scan the Transformer Lab volume: <alasan>")`.
- Volume: `process.env.TRAINED_SCAN_TL_VOLUME ?? DEFAULT_TL_VOLUME` (pakai konstanta yang sudah ada).

### 2.3 Frontend: pencari, Deploy → Speech, adapter (butir 1)

- `src/lib/trained-speech-models.ts`: fungsi baru `locateTrainedSpeechModels(): Promise<{ models: TrainedSpeechModelInfo[]; error?: string }>`.
  - `engineDeployerConfigured()` → `engineDeployerCall("/models/trained/speech", undefined, { timeoutMs: 70_000 })`.
  - Bila tidak, dan `HOST_RUNNER !== "sidecar"`: pakai `LIST_CMD` lama (dev WSL/docker/local tetap jalan).
  - Bila tidak, dan `HOST_RUNNER === "sidecar"`: `error: "Finding saved models needs rantai-deployer (DEPLOYER_URL)."`.
  - `listTrainedSpeechModels()` tetap ada sebagai pembungkus (mengembalikan `models`), supaya pemanggil lama tidak patah.
- `src/lib/trained-adapters.ts`: pola yang sama (`locateTrainedAdapters`, `/models/trained/adapters`). Bentuk
  `TrainedAdapter` tidak berubah. `/api/adapters` dan `/api/duo/deploy` otomatis ikut.
- `src/app/api/serve/speech/asr/route.ts` (POST finetune): bila pencari mengembalikan `error` → **502** dengan pesan
  itu. Bila berhasil tapi job tidak ada di daftar → 400 seperti sekarang.
- Rute baru `GET /api/serve/speech/models` (`guardApi`):
  `{ models: [{ jobId, name, status, base, kind, path, language, werBefore, werAfter, dtype, weightsBytes, served }], error? }`.
  Isinya gabungan `fetchTrainingJobs()` (job `kind` `asr`/`tts`) dan `locateTrainedSpeechModels()` (berdasarkan `jobId`).
  `served` = `path === status.model` dari `/engines/asr/status` (best effort, timeout 10 dtk). Job COMPLETE tanpa
  penanda tetap dikirim dengan `path: null`. `generation` dan `files` hanya dikirim bila `?details=1`, untuk diagnosis.
- `speech-tab.tsx`: dialog sumber Fine-tune memakai `/api/serve/speech/models`:
  - job dengan `path` bisa dipilih, menampilkan WER sebelum→sesudah bila ada;
  - job COMPLETE tanpa `path` ditampilkan nonaktif dengan "No saved model found for this job";
  - bila ada `error`, tampilkan pesan itu (bukan "No finished … yet");
  - prefill `?job=` tetap berjalan.

### 2.4 Registry (butir 2)

- `src/modules/model-registry/lib/from-tl.ts`: fungsi baru `speechToRegistryModel(m, now)` untuk entri dari
  `/api/serve/speech/models`:
  - `id`: `speech-ft-<jobId>`, atau `speech-hf-<owner>--<repo>` untuk base HF yang sedang dilayani; tanpa `:` atau `/`;
  - `modelName`: nama job, atau id HF;
  - `task`: "Speech Recognition" untuk `asr`, "Text-to-Speech" untuk `tts`;
  - `libraryName "transformers"`, `modelFormat "Safetensors"`, `tags ["speech", "fine-tuned"?]`, `localPath: path`,
    `totalModelSize` dari `weightsBytes`;
  - `deployment.servingEngine "vLLM"`, `deployment.status` = `"Running"` bila `served`, selain itu `"Not Deployed"`;
  - `supportsChatTemplate: false`, `supportsStreaming: false`, `parameterSize` dari nama base (`paramSizeFromName`).
  Ikuti tipe `RegistryModel` apa adanya. Field yang tidak ada datanya diisi default "—"/0, seperti `tlToRegistryModel`.
- `model-registry-service.ts` `fetchModels()`: ambil `/api/models/catalog` dan `/api/serve/speech/models` secara
  paralel. Kegagalan suara tidak menggagalkan daftar (baris suara dilewati). Base HF yang dilayani ikut ditambahkan bila
  `/api/serve/speech/asr` melaporkan `ready` dengan model id HF. Ambil dari route yang sama: `/api/serve/speech/models`
  menambahkan entri `{ kind:"asr", source:"hf", base:model, served:true }`.
- Baris suara **baca-saja**: aksi Hapus disembunyikan/nonaktif untuk `task` speech (cek `model-table.tsx`,
  `model-detail-toolbar.tsx`, `delete-model-dialog.tsx`). Selain itu, `deleteModels` mengembalikan id `speech-*` di
  `failed` (jangan pernah "sukses" palsu).
- `isTrainJob` dan `fetchFineTuned` **tidak diubah**.

### 2.5 Kapasitas (butir 3)

- `engine-deployer-types.ts`:
  - tipe baru `SpeechServiceStatus = { id: "asr"; label: "Speech recognition"; containerName; exists; running; state;
    image; memoryBytes; reservedBytes; gpuUtil: number | null; model: string | null; servedName: string | null }`;
  - `HostCapacity.speech?: SpeechServiceStatus[]`, opsional supaya frontend baru tahan terhadap deployer lama;
  - `memory.speechMemoryBytes?: number`.
- `engine-deployer.ts` `getHostCapacity()`: inspect `asrContainerName()` (impor dari `serve-speech-deployer.ts`).
  - `memoryBytes` = memori cgroup (`extractContainerMemoryBytes`).
  - `reservedBytes` = `ASR_GPU_UTIL × totalBytes + 1 GiB`, rumus yang sama dengan `evaluateAsrDeployGuardrails`.
    Ekspor helper `estimateAsrMemoryBytes(gpuUtil, total)` dan pakai di keduanya.
  - Untuk yang hidup, `speechMemoryBytes = max(memoryBytes, reservedBytes)`. Alasannya: alokasi CUDA di memori unified
    belum tentu tercatat di cgroup **[verifikasi di box: catat keduanya]**.
  - `enginesMemoryBytes` = engine chat + `speechMemoryBytes`. `otherHostMemoryBytes` tetap `max(0, used − enginesMemoryBytes)`.
  - `engines[]` **tetap** hanya `ENGINE_IDS`.
- `host-capacity.tsx`: tooltip/legend "Engines" menyebut "incl. speech recognition X GiB" bila `speechMemoryBytes > 0`.
  Daftar engine di panel (bila ada) mendapat satu baris "Speech recognition" dengan status, tanpa tombol Start/Stop
  (Stop ASR sudah ada di tab Speech).
- Pemakai `capacity.engines` (`serve-gpu-deployer.ts:207`, `serve-peregrine-deployer.ts:242`, dialog-dialog)
  **tidak diubah**.

### 2.6 Rencana cadangan C (hanya bila B gagal di box; butuh izin pengguna per langkah)

1. `scripts/serve/rantai_find_models.sh <speech|adapters>`: argumen tunggal divalidasi `case`, isi = skrip §2.2 dengan
   `/root/.transformerlab` sebagai akar. `export-server.py`: tambah `rantai_find_models.sh` ke `_ALLOWED`.
   Frontend: `LIST_CMD` = `bash ~/rantai_find_models.sh "$@"`.
2. `docker/backend/Dockerfile.patch`: `BASE=rantai-llmops-backend:fix7`, plus `COPY docker/backend/export-server.py
   /opt/rantai/export-server.py` dan `COPY scripts/serve/rantai_find_models.sh /root/` (+ `sed -i 's/\r$//'`, `chmod +x`).
   Build di box lewat Portainer (seperti fix6/fix7) → tag `rantai-llmops-backend:fix8`.
3. Sebelum swap: pastikan tidak ada job TL RUNNING. Backup DB (`llmlab.sqlite3.bak-<tanggal>-fix8`, cara log 8503).
4. Swap: `python3 <scratchpad>/swap_backend.py rantai-llmops-backend:fix8 fix7` (container lama disimpan sebagai
   `rantai-backend-fix7`). Rollback: stop `rantai-backend`, hapus, rename `rantai-backend-fix7` → `rantai-backend`, start.
5. Catat tag `fix8` di `docker-compose.portainer.yml` (komentar) dan `backend/README.VENDORED.md`.

### 2.7 Latensi (butir 4)

**Perbaikan yang tidak bergantung pada hasil L0** (murah, benar dalam kasus apa pun):
- **Pemanasan di deployer** (`serve-speech-deployer.ts`, di dalam `try` swap, setelah `waitForHealth` OK dan sebelum
  `dockerUpdate` restart policy): status `message: "Warming up the model (first transcription)…"`. Lalu POST multipart
  ke `asrTranscribeUrl()` (= `ASR_HEALTH_URL` dengan `/models` diganti `/audio/transcriptions`, atau env
  `ASR_WARMUP_URL`) dengan WAV hening 1 dtk 16 kHz (`encodeWavPcm16` dari `src/lib/wav.ts`), `model=<servedName>`,
  `language=en`, timeout `DEPLOYER_ASR_WARMUP_TIMEOUT_MS` (default 180 000).
  - Non-2xx atau timeout → gagal dan rollback. Ini juga menangkap pustaka audio yang hilang (pelajaran Fase 0.2).
  - Catat `warmupMs` di status (`AsrDeployStatus.warmupMs?: number`).
- **Pemanasan di eval** (`asr-eval-runner.ts`): sebelum worker mulai, satu `predict(rows[0])` yang **tidak dinilai**
  dan tidak disimpan (galat → lanjut; run tetap jalan). Tambah opsi `warmup?: boolean` (default `true`, tes bisa mematikan).
- **Laporan** (`asr-eval.ts` `buildAsrReport`): tambah `medianLatencyMs`, `p90LatencyMs`, `maxLatencyMs` (dari klip
  yang dinilai). `meanLatencyMs`/`rtf` tetap. Field baru opsional supaya run lama tetap terbaca. UI
  (`asr-eval.tsx:143,292`): hint "median x s · p90 y s per clip" bila ada.
  Bandingkan (`compare`): tampilkan median kedua run berdampingan.

**Pengerasan trainer tanpa retrain (L6a):**
- `asr_train_utils.build_marker`: tambah `dtype` (string bobot yang disimpan, mis. `"bfloat16"`).
- Helper murni `generation_drift(base: dict, saved: dict) -> list[str]`: kunci yang berbeda antara
  `generation_config.json` base dan yang disimpan, **kecuali** `language`, `task`, `forced_decoder_ids`,
  `transformers_version`, `_from_model_config`. `train.py` memuat `GenerationConfig.from_pretrained(p.model_name)`
  (base) sebelum menyimpan. Drift pada `max_length`, `num_beams`, `do_sample`, `eos_token_id`, `decoder_start_token_id`,
  `suppress_tokens`, `begin_suppress_tokens`, `no_timestamps_token_id` → `_fail` (job FAILED, bukan model diam-diam
  berbeda). Kunci lain hanya dicatat di log.
- `check_saved`: wajib ada `generation_config.json` dan `tokenizer.json` atau (`vocab.json` + `merges.txt`). **[verifikasi]**
  Cek dulu apa yang sudah diwajibkan agar tidak dobel.

**Perbaikan trainer bersyarat (L6b, hanya bila L0 menunjukkan penyebab di trainer):**

| Temuan L0 | Perbaikan |
|---|---|
| `config.json` fine-tune ber-dtype `float32` (full FT) dan vLLM memuat fp32 | Sebelum `save_pretrained`: `model.to(torch.bfloat16)` (hanya untuk penyimpanan; WER after tetap diukur sebelum konversi, lalu sekali lagi sesudahnya pada 10 klip untuk memastikan tidak berubah > 0,005). Penanda `dtype: "bfloat16"`. |
| `generation_config.json` beda dari base (mis. `max_length`, `suppress_tokens`, `begin_suppress_tokens` hilang) | Simpan `generation_config` = salinan base + `language`/`task` + `forced_decoder_ids=None` (helper murni `merged_generation_config(base, language, task)`). |
| Klip lambat = keluaran panjang/berulang (prediksi ≫ referensi, n-gram berulang) | Pastikan label berakhir dengan `<|endoftext|>` (tes `test_labels_end_with_eos` memakai tokenizer palsu yang meniru `set_prefix_tokens`). Bila memang tidak ada, tambahkan di `asr_data` lalu retrain. |
| Berkas tokenizer/preprocessor hilang | `processor.save_pretrained` + cek di `check_saved` (L6a) lalu retrain. |

Retrain murah: dataset `fleurs-id-train` (1.000 baris), 2 epoch, LoRA default, sama dengan job `57e9b57e`. Estimasi
±20–40 menit GPU. Butuh izin pengguna, trainer sudah di `origin/main`, dan GPU terlihat di `rantai-backend` (jebakan
NVML, log 10 Des 12:05).

---

## 3. Tahapan

Setiap tahap eksekutor diakhiri dengan: `npx tsc --noEmit`, `npx eslint <berkas yang diubah>`,
`npx vitest run <tes terkait>`, dan pytest bila menyentuh Python. Semuanya harus hijau. Node:
`PATH=/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/node/node-v22.11.0-linux-x64/bin:$PATH NODE_OPTIONS=--experimental-require-module`.

### L0 — Diagnosis baca-saja (Haiku/peninjau, sebelum atau paralel dengan L1; **izin pengguna per langkah**)

| # | Langkah | Cara | Catat |
|---|---|---|---|
| 0.1 | Sebaran latensi | `GET /api/evals/asr/909fa19d…` dan `/43ade15f…` (lewat app, sesi login, skrip di scratchpad `speechtest`). Dari `cases[]` hitung mean, median, p90, max, latensi 4 klip pertama menurut indeks, jumlah klip > 5 dtk, dan panjang `pred` vs `gold` (rasio kata) untuk 10 klip terlambat | Tabel per run. **H1 terbukti** bila median fine-tune ≤ 1,25× median base dan ≥ 1 klip awal ±30–90 dtk |
| 0.2 | Isi folder model | Container sekali pakai lewat Portainer: `curlimages/curl:8.11.1`, `tl_data:/tl:ro`, `vllm_hf_cache:/hf:ro`, `NetworkMode none`. Perintah: `cat` `config.json`, `generation_config.json`, `rantai_speech.json`, `training_config.json`, `ls -l` folder model (path dari `GET /api/serve/speech/asr` → `status.model`, prefiks `/root/.transformerlab` → `/tl`). Hal yang sama untuk `/hf/hub/models--openai--whisper-small/snapshots/*/`. Hapus container sesudahnya | dtype kedua model, beda kunci `generation_config`, berkas tokenizer, `use_lora` |
| 0.3 | Gejala pemilih | `GET /api/finetune/jobs` → job ASR `57e9b57e` ada dengan `kind:"asr"`, status COMPLETE. `GET /api/adapters?engine=vllm` → daftar on-disk kosong | Konfirmasi §0 |

Hasil dicatat di dokumen ini (tabel "Hasil L0" di bawah §6) dan di `AI_KNOWLEDGE_LOG.md`. Bila 0.2 tidak bisa (Portainer
menolak), lewati. Setelah v0.60.2, `GET /api/serve/speech/models?details=1` menjawab hal yang sama.

### L1–L8 (eksekutor)

| # | Tahap | Berkas utama | Tes minimal (`it(...)` yang wajib ada) | Gerbang |
|---|---|---|---|---|
| L1 | Pemindai di deployer | `src/lib/serve-trained-models.ts` (+`.test.ts`), `serve-peregrine-deployer.ts` (opsi `runHelperContainer`), `docker-client.ts` (`dockerLogs` tail `"all"`), `src/deployer/server.ts`, `src/lib/deployer-client.ts` | "parses a speech marker with config and generation subset", "maps /tl to /root/.transformerlab", "drops a path outside jobs/*/models", "drops an invalid marker JSON and counts it", "drops a marker whose kind is not asr or tts", "parses adapters with base_model_name_or_path", "reports truncated after 500", "tty helper is created with Tty true and NetworkMode none", "existing helpers keep tail 20 and no Tty", "concurrent calls share one scan", "cache expires after 30 s", "the scan container is removed when the scan fails", "an unknown /models/trained/<x> path is 404", "routes are behind the bearer token" | Tes hijau + `npm run build:deployer` sukses dan memuat dua rute baru |
| L2 | Pencari frontend + Deploy → Speech | `trained-speech-models.ts`, `trained-adapters.ts` (+tes), `src/app/api/serve/speech/models/route.ts` (+tes), `src/app/api/serve/speech/asr/route.ts`, `speech-tab.tsx`, `use-speech.ts` | "uses the deployer when it is configured", "falls back to the host runner outside sidecar mode", "sidecar without deployer returns an explanatory error, not an empty list", "asr deploy from a fine-tune returns 502 with the locator error", "asr deploy finds the job through the deployer list", "models route joins jobs with located models and marks served", "a COMPLETE job without a marker has path null", "details=1 adds generation and files", "401 when signed out"; `speech-tab.test.tsx`: "lists fine-tunes from /api/serve/speech/models", "a job without a saved model is disabled with the reason", "shows the locator error instead of the empty message" | Tes hijau |
| L3 | Registry | `from-tl.ts` (+tes), `model-registry-service.ts`, komponen hapus di registry, `models-catalog.ts` (`deleteModels`) | "a fine-tuned whisper becomes Speech Recognition", "the served HF whisper is Running", "a tts marker becomes Text-to-Speech", "speech ids carry no slash or colon", "registry still loads when the speech route fails", "speech rows offer no delete", "deleteModels reports speech ids as failed" | Tes hijau |
| L4 | Kapasitas | `engine-deployer.ts`, `engine-deployer-types.ts`, `serve-speech-deployer.ts` (`estimateAsrMemoryBytes`), `host-capacity.tsx` (+tes yang ada) | "capacity lists rantai-asr under speech, not engines", "speech memory is the larger of cgroup and reservation", "engines memory includes speech", "a missing rantai-asr gives exists false and adds nothing", "ASR guardrail and capacity use the same estimate", "panel shows the speech share" | Tes hijau |
| L5 | Latensi: pemanasan + laporan | `serve-speech-deployer.ts` (+tes), `asr-eval-runner.ts`, `asr-eval.ts`, `asr-eval.tsx`, compare route bila perlu | "deploy sends one warm-up transcription before ready", "a warm-up 400 rolls back to rantai-asr-prev", "a warm-up timeout fails the deploy", "warmupMs is in the status"; runner: "sends one unscored warm-up request first", "a failed warm-up does not fail the run", "warm-up can be turned off"; report: "median, p90 and max latency over scored clips", "an old report without median still renders" | Tes hijau |
| L6a | Pengerasan trainer (tanpa retrain) | `trainers/whisper-asr-train/{asr_train_utils.py,train.py,test_asr_train_utils.py}` | pytest: `test_marker_has_dtype`, `test_generation_drift_ignores_language_task`, `test_generation_drift_flags_max_length_and_suppress_tokens`, `test_check_saved_requires_generation_config_and_tokenizer` | `python -m pytest trainers/whisper-asr-train` hijau |
| L6b | (bersyarat L0) perbaikan trainer | sesuai tabel §2.7 | pytest sesuai perbaikan (mis. `test_merged_generation_config_keeps_base_keys`, `test_labels_end_with_eos`, `test_save_dtype_bf16_for_full_ft`) | pytest hijau. Retrain di box **bukan** tugas eksekutor tanpa izin |
| L7 | Dokumen + e2e + log | `docs/ARSITEKTUR.md` (rute deployer baru, pencari lewat deployer, `speech[]` di kapasitas), `docs/DEPLOY-PORTAINER.md` (catatan: pencari tidak lagi lewat sidecar; env `TRAINED_SCAN_TL_VOLUME`, `ASR_WARMUP_URL`, `DEPLOYER_ASR_WARMUP_TIMEOUT_MS`), `.env.example`, `docs/ROADMAP.md` §3, `scripts/e2e.js` (area Speech: `/api/serve/speech/models` 401 tanpa sesi + bentuk respons), `tests/api-surface.spec.ts` (rute baru di daftar gated), `AI_KNOWLEDGE_LOG.md` | — | Dokumen konsisten dengan kode |
| L8 | Gerbang penuh, commit, rilis | — | `npx vitest run` penuh + `npx tsc --noEmit` + `next build` + `npm run build:deployer` + `python -m pytest trainers/whisper-asr-train docker/backend` | Commit lokal. Push `origin main`, tag/rilis `v0.60.2` (`gh release create v0.60.2`, tunggu workflow GHCR sukses), swap frontend+deployer: **hanya setelah izin pengguna** (§5) |

Urutan: L1 → L2 → L3 (butuh L2) → L4 → L5 → L6a → (L6b) → L7 → L8. L0 boleh berjalan paralel dengan L1–L5.

---

## 4. Uji di box (Haiku, setelah v0.60.2 di-swap dan pengguna mengizinkan)

Prasyarat (peninjau/eksekutor dengan izin):
- `python3 <scratchpad>/swap_fe.py v0.60.2 v0.60.1` dan `python3 <scratchpad>/swap_dep.py v0.60.2 v0.60.1`.
  Container lama disimpan sebagai `rantai-frontend-v0.60.1` / `rantai-deployer-v0.60.1`. Kedua skrip tidak mencetak env.
- `MemAvailable` ≥ 8 GiB + 7 GiB sebelum langkah yang men-deploy ASR. Hentikan dan laporkan bila < 8 GiB.
- Jangan sentuh container tim lain (socratic, ugm-kb-*, rantai-agents-*, ollama) maupun `rantai-vllm-*`/`rantai-sglang-*`.
  `rantai-asr` dan container pemindai tidak terlihat oleh token Portainer: periksa lewat API app/deployer.

| # | Langkah | Lulus bila |
|---|---|---|
| 1 | `GET /api/serve/speech/models?details=1` | Job `57e9b57e…` ada dengan `path` `/root/.transformerlab/orgs/…/jobs/57e9b57e…/models/…`, `kind:"asr"`, `base:"openai/whisper-small"`, `dtype`, dan `served:true`. Panggil 3× berturut-turut: semua 200, panggilan ke-2/3 < 1 dtk (cache) |
| 2 | `GET /api/duo/deploy` (kunci `adapters`) | Daftar adapter di disk **tidak kosong** (box punya 65 job TRAIN; diukur 10 Des setelah v0.60.2: 65). Path berbentuk `/root/.transformerlab/…/models/…`. Catatan: `GET /api/adapters?engine=vllm` mengisi `available` **hanya bila vLLM chat menjawab**; di box vLLM chat mati, jadi jawabannya kosong menurut rancangan, bukan tanda pencari rusak |
| 3 | Deploy → Speech (UI/Playwright): dialog Fine-tune | Job tampil dan bisa dipilih, dengan WER sebelum→sesudah. Tidak ada pesan "No finished …" |
| 4 | Deploy base: HF `openai/whisper-small`, nama `whisper-small`, gpuUtil 0,05 | Ready. Status memuat `warmupMs`. Catat waktu sampai ready |
| 5 | Eval base di `fleurs-id-test` | Done. Catat WER, mean, median, p90 |
| 6 | Deploy fine-tune lewat **sumber Fine-tune** (bukan HF + path), nama `whisper-small-id` | 202 → ready (bukti butir 1). `warmupMs` ada |
| 7 | Eval fine-tune di `fleurs-id-test`, lalu Compare dengan langkah 5 | Verdict `better` (interval ΔWER seluruhnya < 0). **Median fine-tune ≤ 1,25× median base** dan **mean ≤ 1,5× mean base**. Bila latensi gagal, laporkan angka beserta sebaran 10 klip terlambat (panjang `pred`), tanpa mengubah apa pun |
| 8 | Registry `/models` | Ada baris "Speech Recognition" untuk fine-tune (status Running) dan tidak ada aksi Hapus di baris itu. Filter task "Speech Recognition" menyaringnya |
| 9 | `GET /api/serve/capacity` + panel Deploy | `capacity.speech[0]` `running:true`, `memoryBytes` dan `reservedBytes` tercatat. `enginesMemoryBytes` ≥ `speechMemoryBytes`. `engines[]` tetap 4 id. Panel menyebut porsi speech recognition |
| 10 | Playwright `tests/speech.spec.ts` + `tests/ui.spec.ts`, `scripts/e2e.js` area Speech (dari container frontend) | Semua lulus |
| 11 | Keadaan akhir | `rantai-asr` melayani fine-tune sebagai `whisper-small-id` (sama seperti sebelum uji). `MemAvailable` kembali ± angka awal |
| 12 | (hanya bila L6b dikerjakan dan pengguna mengizinkan training) | Fine-tune ulang dengan parameter job `57e9b57e` → COMPLETE. Penanda memuat `dtype`. Ulangi langkah 6–7 dengan job baru |

Laporan Haiku: tabel langkah (OK/GAGAL, angka, waktu), WER dan latensi base vs fine-tune (mean/median/p90), serta
semua penyimpangan. Tambahkan entri ke `AI_KNOWLEDGE_LOG.md`.

Rollback bila v0.60.2 bermasalah: hentikan `rantai-frontend`/`rantai-deployer` baru, hapus, rename `*-v0.60.1` ke
nama asli, start. `rantai-asr` tidak tersentuh oleh rollback ini.

---

## 5. Aturan untuk eksekutor

- Commit dengan `git -c user.name="Idham Multazam" -c user.email="idhammultazam7@gmail.com" commit …`. **Tanpa
  `Co-Authored-By` dan tanpa atribusi Claude** di commit, tag, maupun catatan rilis.
- Push hanya ke `origin` (`RantAI-dev/RantAI-LLMOps`). **Jangan pernah push ke `nafsaql`.**
- Rilis: patch berikutnya **v0.60.2** (`gh release create v0.60.2` di `main` setelah semua gerbang L8 hijau). Workflow
  GHCR membangun `ghcr.io/rantai-dev/rantai-llmops-fe:v0.60.2`, yang juga menjadi image deployer. Tag image backend
  (`fix8`) **hanya** bila rencana cadangan C dipakai.
- Setiap aksi di box (swap, deploy, eval, training, container pembantu Portainer) butuh **izin pengguna per aksi**.
  Swap memakai skrip scratchpad yang menyimpan container lama untuk rollback: `swap_fe.py`, `swap_dep.py`,
  `swap_backend.py` (C saja) di
  `/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/`.
- Jangan mencetak secret (token Portainer, `DEPLOYER_TOKEN`, `HF_TOKEN`, `APP_PASSWORD`, kunci API). Skrip yang
  menyentuh env hanya mencetak **nama** env.
- Pertahankan `MemAvailable` ≥ 8 GiB di box. Jangan sentuh container tim lain atau keamanan host.
- Token Portainer tidak bisa melihat container buatan deployer (`rantai-asr`, `rantai-peregrine`, container pemindai).
  Untuk itu pakai API app (`/api/serve/*`) atau deployer.
- `backend/` (Transformer Lab) dan `docker/backend/export-server.py` **tidak diubah** kecuali rencana C dipakai.
- Tambah entri `AI_KNOWLEDGE_LOG.md` (append-only, UTC+7; berkas ini gitignored) per tahap: tugas, tindakan,
  berkas, hasil, langkah berikut.
- Node 22 dari scratchpad (`…/scratchpad/node/node-v22.11.0-linux-x64/bin`). vitest butuh
  `NODE_OPTIONS=--experimental-require-module`.
- Next.js 16: baca `node_modules/next/dist/docs/` sebelum menulis route baru.
- Ikuti pola yang ada: `guardApi`, `engineDeployerCall` + `DeployerPath`, `runHelperContainer`, `DeployerError`,
  tes di samping berkas. Tanpa dependensi npm/Python baru.
- Tulis skrip shell dan validator lewat editor, bukan heredoc. Uji validator dengan kasus yang wajib ditolak.
- Bila asumsi di sini ternyata salah di kode atau di box (busybox `find -path`, `Tty` pada helper, field status
  ASR, tipe `RegistryModel`), ikuti kenyataannya, catat penyimpangannya di log, dan laporkan di akhir.
- UI berbahasa Inggris, tanpa jargon internal. Tidak ada data atau tombol palsu.

---

## 6. Risiko

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Busybox di `curlimages/curl` tidak mendukung opsi `find` yang dipakai | Pemindai kosong | **[verifikasi]** di L1 dengan tes skrip lokal memakai image yang sama bila Docker lokal ada. Cadangan: glob shell dua tata letak (§2.2). Uji box langkah 1–2 |
| Header multiplex log Docker merusak JSON | Penanda terbaca salah | `Tty: true` untuk container pemindai, tes khusus. Penanda tidak valid dibuang dan dihitung, tidak pernah ditebak |
| Pemindaian berulang membuat banyak container | Beban Docker | Cache 30 dtk + single-flight + nama tetap + hapus di `finally` |
| Volume TL besar (ratusan job) | Pemindaian lambat | `-maxdepth 10`, batas 500 entri (`truncated`), timeout 60 dtk |
| Allowlist sidecar berbasis substring (perintah apa pun yang memuat `nvidia-smi` lolos) | Permukaan eksekusi shell di backend | Tidak diperluas oleh rencana ini (opsi B). Pengerasan (cocokkan perintah persis) dicatat sebagai pekerjaan terpisah |
| Pemanasan gagal pada model yang sebenarnya sehat (mis. lambat > 180 dtk) | Deploy di-rollback | Timeout lewat env, pesan jelas, rollback otomatis ke model sebelumnya |
| Memori ASR di cgroup tidak mencerminkan memori unified | Panel salah | `max(cgroup, reservasi)`. Uji box mencatat keduanya |
| Frontend baru dengan deployer lama (atau sebaliknya) saat swap | Field hilang | `speech?`, `speechMemoryBytes?`, `warmupMs?`, dan field laporan baru semuanya opsional. Swap frontend dan deployer dilakukan berurutan dalam satu sesi |
| Penyebab latensi ternyata di trainer dan butuh retrain | Waktu GPU bersama | L6b bersyarat, ±20–40 menit, izin pengguna, jam sepi, `MemAvailable` dicek |
| Eval ulang menggeser angka WER | Klaim butir MVP berubah | Set yang sama (`fleurs-id-test`), compare berpasangan. Angka lama (run `909fa19d`, `43ade15f`) tetap disimpan |

### Hasil L0 (dikerjakan eksekutor, 10 Des 2026, baca-saja)

| # | Hasil |
|---|---|
| 0.1 | **H1 terbukti.** Base `909fa19d` (300 klip): mean 178 ms, median 172, p90 244, max 389, 0 klip > 1 dtk. Fine-tune `43ade15f`: mean 601 ms, median 174, p90 250, max 63 119, tepat **2 klip > 5 dtk: indeks 0 (63 119 ms) dan indeks 1 (63 058 ms)**, yaitu dua permintaan pertama dari 2 worker (pemanasan vLLM ±63 dtk). Tanpa dua klip itu: mean 181 ms, median 173 (hampir sama dengan base). Median fine-tune 1,01× base. Klip terlambat selain dua itu hanya 322–397 ms dan hanya klip terpanjang. Rasio kata `pred`/`gold` untuk 10 klip terlambat 0,98–1,10 (tidak ada keluaran panjang atau berulang). 4 klip pertama base: 214/145/149/156 ms (server sudah hangat), fine-tune: 63119/63058/154/156 ms. |
| 0.2 | Fine-tune `57e9b57e`: `config.json` `dtype: bfloat16` (LoRA digabung, bf16), `model_type whisper`, `forced_decoder_ids null`; `generation_config.json` sama dengan base untuk `max_length 448`, `suppress_tokens` (88), `begin_suppress_tokens [220,50257]`, `no_timestamps_token_id`, `eos/decoder_start/pad`; beda hanya `language id`, `task transcribe`, `forced_decoder_ids null` (disengaja). Berkas: `model.safetensors` 483 525 680 B (bf16), `tokenizer.json`, `tokenizer_config.json`, `preprocessor_config.json`, `processor_config.json`, `rantai_speech.json` (`merged true`, `lora r32 alpha64`, `train_rows 996`, `wer_before 0.1724`, `wer_after 0.1487`, tanpa `dtype`), `training_config.json`. Base `openai/whisper-small`: `torch_dtype float32`, safetensors 966 995 080 B. Jadi fine-tune justru separuh ukuran base; tidak ada bukti masalah trainer, **L6b tidak diperlukan**. |
| 0.3 | `GET /api/finetune/jobs`: job `57e9b57e…` `kind:"asr"`, `COMPLETE`, nama `whisper-id-fleurs-1000`. `GET /api/adapters?engine=vllm`: `available: []`, `reachable: false`. **Koreksi (setelah v0.60.2):** jawaban kosong itu tidak membuktikan pencari rusak, karena rute itu hanya memanggil pencari bila vLLM chat menjawab (di box tidak). Bukti yang benar: `GET /api/duo/deploy` (memakai pencari yang sama) memuat 65 adapter setelah v0.60.2; pencari lewat sidecar ditolak allowlist (§0, dibaca dari kode). Sumber: `src/app/api/adapters/route.ts` |
