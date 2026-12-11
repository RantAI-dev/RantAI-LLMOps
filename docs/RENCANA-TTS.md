# Rencana — Gerbang suara, TTS bahasa Indonesia (latih, layani, evaluasi), dan bersih-bersih disk box

Ditulis 11 Desember 2026 dari pembacaan kode di `main` (commit `fa03da2`), `docs/RENCANA-SPEECH.md`,
`docs/RENCANA-SPEECH-LANJUTAN.md`, `AI_KNOWLEDGE_LOG.md` (entri Speech 9–11 Des dan riwayat TTS 26 Sep), dan
**pemeriksaan baca-saja di box** pada hari yang sama (angka di §2 diukur, bukan ditebak).

Eksekutor kode: Claude Sonnet (tanpa konteks lain selain dokumen ini dan repo). Penguji box: Claude Haiku.
Peninjau: Claude Opus dan pengguna. Hal yang belum pasti ditandai **[verifikasi]**: periksa di kode, di dokumentasi
versi yang dipakai, atau di box (dengan izin), jangan menebak. Langkah box yang butuh izin pengguna **per aksi**
ditandai **IZIN-xx**. Tanpa jawaban "ya" dari pengguna untuk butir itu, langkahnya tidak dijalankan.

Urutan kerja (permintaan pengguna): **G** gerbang suara → **T2** latih TTS → **T3** layani TTS (Deploy + Playground)
→ **T4** evaluasi TTS → **D** dokumen/e2e → **R** rilis + swap. **Fase 0** (cek baca-saja + daftar kandidat
bersih-bersih) jalan duluan karena disk box tinggal 48 GB.

---

## 1. Ringkasan dan keputusan

**Singkatnya.**
1. Gerbang suara (`rantai-gateway-speech`, port 11442) sudah ada kodenya. Tinggal build image gateway dari `main`
   sekarang, buat kontainernya dengan kunci API baru, lalu uji 200/401/403. Ini tidak perlu rilis app.
2. Tile **TTS** di form fine-tune sekarang menjalankan **trainer galeri upstream Transformer Lab**
   `unsloth-text-to-speech-train` apa adanya, dengan base **`unsloth/orpheus-3b-0.1-ft`** (Llama 3B + kodek SNAC,
   bahasa **Inggris**) dan dataset contoh `bosonai/EmergentTTS-Eval`. Di box sudah pernah COMPLETE sekali
   (job `ecc5e62c`, `s0-tts-smoke-orpheus-4`, 26 Sep), tetapi hanya setelah vLLM chat dimatikan. Job itu punya 4
   sampel WAV (dicek hari ini lewat `GET /api/finetune/<id>/artifacts`), jadi pemutar T1 bisa diuji tanpa training.
   Orpheus **tidak realistis untuk bahasa Indonesia**: base-nya Inggris, 3B, butuh puluhan jam data untuk bahasa baru,
   dan tidak punya jalur serving di aarch64 selain `generate` Transformers yang lambat.
3. Pilihan baru: **MMS-TTS Indonesia (`facebook/mms-tts-ind`, VITS, ±36 juta parameter, 16 kHz, satu penutur)**.
   Bisa bicara bahasa Indonesia **tanpa** training (jadi ada base yang layak untuk dibandingkan), kecil, jalan di
   **CPU** GB10, dan bisa di-fine-tune untuk adaptasi suara dengan 80–150 klip satu penutur (±20 menit GPU).
4. Serving: server Python kecil `docker/speech/tts_server.py` dengan endpoint OpenAI **`POST /v1/audio/speech`**,
   dijalankan deployer sebagai `rantai-tts` di **image vLLM yang sudah ada di box** (torch + transformers sudah
   ada, tanpa unduhan image), **di CPU** (tanpa GPU, batas memori cgroup 4 GiB).
5. Evaluasi: **CER/WER round-trip** (TTS bicara → Whisper kita yang sedang dilayani mentranskrip → dibandingkan
   dengan teks masukan), dengan perbandingan dua model memakai **bootstrap berpasangan** yang sama dengan eval ASR.
   Ditambah pemeriksaan murah (durasi, senyap, clipping, latensi/RTF) dan **MOS-lite** (nilai dengar manusia 1–5,
   opsional, dilaporkan terpisah dan tidak dianggap metrik otomatis).
6. Bersih-bersih: kandidat milik kita yang terukur **±134 GiB aman** (cache dan rollback lama) + **±49 GiB perlu
   keputusan**. Tidak ada yang dihapus tanpa izin per butir. Lihat §2.3.

### 1.1 Keputusan

| # | Hal | Keputusan | Alasan | Alternatif yang ditolak |
|---|---|---|---|---|
| K1 | Model TTS | **`facebook/mms-tts-ind`** (VITS). Base = model itu sendiri. Fine-tune = adaptasi suara satu penutur | Bicara bahasa Indonesia tanpa training (`config.json`: `sampling_rate 16000`, `num_speakers 1`, `vocab_size 35`; `tokenizer_config.json`: `language "ind"`, `is_uroman false`, `phonemize false`, jadi tidak butuh `uroman`/`phonemizer`). 36M parameter: muat di CPU, training ±20 menit. Jalur fine-tune publik ada (`ylacombe/finetune-hf-vits`, 80–150 klip) | **Orpheus 3B** (tile sekarang): base Inggris, 3B, butuh vLLM dimatikan untuk training, tidak ada serving aarch64 yang cepat. **CSM-1B**: Inggris. **XTTS-v2/Kokoro/Parler/F5**: tidak ada bahasa Indonesia atau lisensi non-komersial juga. **SpeechT5** (MIT): base Inggris, butuh x-vector penutur (speechbrain + torchaudio, yang justru patah di box), dan belajar bahasa baru dari <1 jam data hasilnya lemah. Dicatat sebagai **cadangan lisensi** (K9) |
| K2 | Trainer | Trainer milik sendiri **`trainers/vits-tts-train/`**: kode latih VITS dari `ylacombe/finetune-hf-vits` (Apache-2.0) disalin dan dirapikan (deviasi dicatat di docstring, aturan `trainers/README.md`). Diskriminator dikonversi dari `facebook/mms-tts` `full_models/ind/D_100000.pth` lewat `hf_hub_download` (logika `convert_original_discriminator_checkpoint.py`). Keluaran: `VitsModel` bersih (generator saja) + `rantai_speech.json` `kind:"tts"` | Pola sama dengan `whisper-asr-train` (gagal = exit≠0, penanda D10, deployer scan sudah mengenali `kind:"tts"`). Kode upstream ±2 tahun dan memakai internal Transformers 4.x | Checkpoint `-train` pihak ketiga di Hub (`dhavalgala/…`, `fadhilamri/…`, `syml/mms-tts-ind-train`): asal tidak bisa diverifikasi; kita konversi sendiri dari repo resmi Meta |
| K3 | Versi Transformers di venv trainer | **Coba `transformers==5.17.0`** (stack Whisper yang terbukti). Bila smoke CPU lokal gagal karena impor internal (`_prepare_4d_attention_mask`, `add_start_docstrings`, `replace_return_docstrings`, `is_deepspeed_zero3_enabled`), **pakai `transformers==4.57.3`** (terbukti di box bersama `torch==2.10.0` oleh trainer SFT). Keputusan diambil di T2.0 dan dicatat | Venv job TL dibuat per job dari `setup`, jadi pin di trainer tidak mengganggu yang lain. Model keluaran tetap dimuat oleh Transformers 5.x di serving **[verifikasi di Fase 0.4 dan T2.0]** | Mem-port semua kode latih ke 5.x sekarang: mahal dan belum tentu perlu |
| K4 | Serving | `docker/speech/tts_server.py` (stdlib `http.server` + torch + transformers `VitsModel`/`VitsTokenizer`), kontainer **`rantai-tts`** (alias `tts`, port 8300) dibuat deployer, image `TTS_IMAGE ?? VLLM_IMAGE ?? vllm/vllm-openai:cu130-nightly`, **CPU** (`TTS_DEVICE=cpu`, `TTS_THREADS=4`, cgroup `Memory` 4 GiB, `NanoCpus` 4 core). Bisa memuat **sampai 3 model sekaligus** (mis. base + fine-tune) | vLLM tidak melayani VITS. Image vLLM sudah ada di box (23 GB, dipakai `rantai-asr`), jadi tanpa tarikan image baru. CPU: memori CUDA di GB10 hanya menghitung RAM yang benar-benar bebas, dan CPU menghindari masalah itu sepenuhnya. Model kecil, jadi dua model sekaligus murah dan membuat Playground/eval A-B tanpa redeploy | Image `python:3.12-slim` + pip torch CPU saat start (unduh ±1 GB per kontainer baru, butuh internet); image baru yang di-build (CI aarch64 + CUDA belum ada) |
| K5 | API | OpenAI **`POST /v1/audio/speech`** `{model, input, voice?, response_format?:"wav", speed?, seed?}` → `audio/wav` (PCM16 mono 16 kHz). `GET /v1/models`, `GET /health` | Klien OpenAI yang ada langsung bisa pakai; gateway cukup meneruskan | Format lain (mp3/opus) butuh ffmpeg; ditunda |
| K6 | Gateway | **Satu gateway suara** (port 11442) untuk ASR dan TTS: `gateway.py` belajar **rute per path** (`GATEWAY_ROUTES=/v1/audio/speech=http://tts:8300`), `/v1/models` digabung dari semua upstream, balasan biner diteruskan utuh dan **tidak** ditulis ke log isi | Satu kunci, satu URL untuk aplikasi lain. Tahap G (sekarang) tidak menunggu perubahan ini; perubahan ikut rilis R | Instance gateway terpisah per jenis (port 11443): lebih banyak kunci untuk dikelola |
| K7 | Metrik eval TTS | **CER round-trip korpus** (utama) + WER, juri = model ASR yang sedang dilayani `rantai-asr` (dicatat di run). Bandingkan dua run hanya bila **set dan juri sama**. Δ CER dengan bootstrap berpasangan (1000 sampel, seed 3407, `pairedBootstrapDelta` diperluas dengan `metric:"cer"`). Pemeriksaan murah per kasus: durasi vs panjang teks, senyap (RMS), clipping (puncak), latensi sintesis, RTF. **MOS-lite** opsional | CER lebih stabil dari WER untuk kalimat pendek bahasa Indonesia. Juri sudah ada di box dan sudah diukur (fine-tune `whisper-small-id`: CER 4,5% pada audio manusia FLEURS test). Jujur: ini mengukur **keterbacaan**, bukan kealamian atau kemiripan suara | Kemiripan penutur (WavLM x-vector) dan MOS prediktor (UTMOS dsb.): model tambahan, lisensi dan dependensi baru. Dicatat sebagai lanjutan, tidak masuk rencana ini |
| K8 | Teks masukan | Normalisasi teks Indonesia di server: angka → kata (0 s.d. 999.999.999), `%` → "persen", karakter di luar kosakata tokenizer dibuang (dihitung, dilaporkan di header `X-Dropped-Chars`), kalimat panjang dipotong per kalimat ≤ 400 karakter lalu disambung dengan jeda 150 ms. Fungsi yang sama disalin ke trainer (sampel before/after) dan dites dengan satu fixture bersama | Kosakata MMS 35 simbol, tanpa angka: "2026" akan dibuang diam-diam | — |
| K9 | Lisensi | `facebook/mms-tts-ind` dan diskriminator MMS: **CC-BY-NC 4.0** (non-komersial). Hasil fine-tune mewarisi lisensinya. Dataset `SEACrowd/indspeech_news_tts`: **CC-BY-NC-SA 4.0**. UI menampilkan catatan lisensi di kartu TTS dan di Registry. **Pengguna memutuskan** sebelum T2 apakah ini cukup (riset/demo/UGM) | Jujur sejak awal. Bila butuh komersial: cadangan SpeechT5 (MIT) + rekaman sendiri, dengan kualitas yang lebih rendah | — |
| K10 | Dataset latih | Utama: **rekaman satu penutur** dari `SEACrowd/indspeech_news_tts` (ATR/A-STAR, korpus untuk TTS Indonesia) **[verifikasi jumlah penutur, jam, format, cara unduh di T2.0, di mesin lokal]**, 150 klip latih + 20 klip held-out, dibuat skrip `scripts/speech/make_tts_dataset.py` menjadi ZIP format Speech kita (purpose `tts`). Cadangan: pengguna merekam 100–150 kalimat sendiri (skrip mencetak daftar kalimat dari FLEURS train) dan mengunggahnya lewat Datasets | Format ZIP dan unggah `tts` (24 kHz) sudah ada sejak S2. Trainer me-resample ke 16 kHz dengan `soxr` | FLEURS untuk latih TTS: banyak penutur tanpa id penutur, hasilnya suara rata-rata yang kabur |
| K11 | Set eval TTS | Teks saja (`{id, text}` JSONL). Demo: **100 kalimat FLEURS id test** (`raw_transcription`, 20–200 karakter, **tanpa angka**), dibuat `scripts/speech/make_tts_eval_set.py`. Tidak pernah dipakai untuk latih TTS maupun ASR | Teks test FLEURS juga belum pernah dilihat juri (Whisper dilatih di split train) | — |

### 1.2 Apa yang tidak masuk

- Kemiripan suara (speaker similarity), prediktor MOS otomatis, voice cloning zero-shot.
- Format audio selain WAV di API (mp3/opus/aac).
- Serving TTS di GPU (bisa dinyalakan lewat `device:"cuda"`, tetapi bawaan dan yang diuji adalah CPU).
- Orpheus: tile lama tetap jalan untuk base Orpheus/CSM (job lama dan T1 tidak rusak), tetapi tidak dikembangkan.
- Menghapus apa pun milik tim lain, build cache bersama, atau volume yang tidak bisa diakses token Portainer (§2.3.3).
- UI pengelolaan kunci gateway (tetap lewat env, seperti gateway lain).

---

## 2. Fase 0 — Cek baca-saja dan kandidat bersih-bersih

### 2.1 Sudah diukur (11 Des 2026, baca-saja, oleh perencana)

Cara: `ptr.req GET /containers/json?all=1&size=1`, `/images/json`, `/system/df`, inspect kontainer kita,
`exec` baca-saja (`df`, `du`, `free`, `ls`, `stat`) di `rantai-backend`, dan `GET` API app (`/api/serve/capacity`,
`/api/finetune/jobs`, `/api/speech/engines`, `/api/serve/speech/asr`, `/api/finetune/<id>/artifacts`). Skrip dan
keluaran mentah: `/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/tts-plan/`
(`inv.txt`, `df.txt`, `du*.txt`, `runs*.txt`, `fix5.txt`, `vols.txt`, `mem.txt`, `systemdf.json`).

| Hal | Hasil |
|---|---|
| Disk host | `/dev/nvme0n1p2` 916G, terpakai 821G, **bebas 48G (95%)**. `/api/serve/capacity`: `freeBytes` 51,3 GB, guardrail deploy minimal 20 GiB. (Plan sebelumnya mencatat 91%; makin penuh.) |
| Memori | `MemAvailable` ±22–23 GiB dari 121 GiB; **swap 16 GiB penuh (±20 MB bebas)**. `speechMemoryBytes` (rantai-asr) 7,6 GB (reservasi). |
| Docker | Lapisan image total 139,6 GB; build cache 43,2 GB (259 entri, hanya **0,03 GB** dari build kita; sisanya `bun install`/`go install` tim lain); volume `rantai-llmops_tl_data` **154,6 GB**, `rantai-llmops_vllm_hf_cache` 46,9 GB (dipakai juga oleh kontainer tim lain: refs=6). |
| Isi `tl_data` | `local_provider/local_provider_runs` **106 GiB** (137 folder run job: `venv` 52,5 GiB di 19 run, `.nv` cache CUDA 29,1 GiB, `output` 21,5 GiB, sisanya kecil), `orgs/.../experiments/rantai-ft/jobs` 29 GiB (178 job; folder `checkpoint-*` 18,9 GiB di 53 folder), `envs` 11 GiB (venv TL sendiri, jangan disentuh). |
| `rantai-backend` | image `fix7`, jalan; lapisan tulis 15 GB (`/root/.cache/uv` 6,0 GiB, `/root/.cache/huggingface` 8,2 GiB: hub 4,6, datasets 2,8, xet 0,96). `gcc`/`g++` ada, `Python.h` ada untuk python miniforge 3.13 (relevan untuk build Cython di T2). Tidak ada job fine-tune yang sedang jalan (semua status final). |
| Kontainer rollback kita | `rantai-backend-fix5` (berhenti sejak 8 Des, **lapisan tulis 54,56 GB**: `/root/.cache/uv` 50.335 entri, `/root/.cache/huggingface`, `/tmp/torchinductor_root`), `rantai-backend-fix6` (0,11 GB), `rantai-frontend-v0.58.1…v0.60.1`, `rantai-deployer-v0.56.3…v0.60.1` (lapisan tulis 0). |
| Gateway | Port host terpakai di rentang 11xxx: 11435, 11438, 11439, 11441. **11442 bebas.** Image `rantai-gateway:latest` (24 Okt, lama, tanpa dukungan multipart) jangan dipakai. Pola build lewat Portainer sudah ada: `scratchpad/build_gw.py`, pola buat kontainer: `scratchpad/create_gw_pg.py`. |
| Speech | `rantai-asr` siap, melayani `whisper-small-id`. `GET /api/speech/engines` → `tts: configured false`. Job TTS Orpheus `ecc5e62c…` COMPLETE dengan 4 sampel (`sample_{dataset,default}_{before,after}_training.wav`); tiga job TTS lain FAILED tanpa sampel. |

### 2.2 Cek baca-saja yang masih perlu (Haiku/peninjau, sebelum G)

| # | Langkah | Cara | Lulus bila |
|---|---|---|---|
| 0.1 | Ulang ukur disk/memori | Skrip `inv.py`, `df.py`, `du*.py` di folder scratchpad `tts-plan/` (baca-saja) | Angka masih dalam ±5% dari §2.1; bila tidak, perbarui tabel §2.3 sebelum minta izin |
| 0.2 | Job yang jalan | `GET /api/finetune/jobs` (lewat `scratchpad/app.py`) | Tidak ada status selain COMPLETE/FAILED/STOPPED. Bila ada yang jalan, kandidat A3/A4/B1 ditunda |
| 0.3 | Adapter produksi tidak menunjuk ke folder run | `GET /api/serve/vllm` dan `GET /api/duo/deploy` (lewat app) serta env `VLLM_LORA_MODULES`/argumen kontainer vLLM 8B lewat deployer status. Cari string `local_provider_runs` | **Tidak ada** path aktif di bawah `local_provider/local_provider_runs`. Bila ada, B1 (`output/`) untuk job itu dikeluarkan dari daftar |
| 0.4 | **IZIN-01** Probe TTS di image vLLM (CPU) | Kontainer sekali pakai `tts-p0-probe` dari `vllm/vllm-openai:cu130-nightly`, **tanpa GPU**, `HostConfig.Memory` 4 GiB, network `rantai-llmops_llmops` (butuh internet untuk unduh ±150 MB ke `rantai-llmops_vllm_hf_cache`), entrypoint `python3 -c` yang: cetak versi torch/transformers; `VitsModel.from_pretrained("facebook/mms-tts-ind")`; sintesis "Selamat pagi, apa kabar?" dengan seed 0; catat waktu muat, waktu sintesis, durasi audio, RSS proses; `hf_hub_download("facebook/mms-tts", "full_models/ind/D_100000.pth")` **hanya ukurannya** (pakai `HfApi().get_paths_info`, tanpa unduh). WAV tidak dikirim keluar: cukup cetak RMS dan durasi. Kontainer dihapus di akhir | Model termuat di transformers versi image (5.6.0) tanpa paket tambahan; RTF CPU < 0,5; RSS < 2 GiB. Hasil dicatat di §2.4. Gagal → lihat Risiko R1 |

### 2.3 Kandidat bersih-bersih (milik kita saja; **setiap baris = satu izin terpisah**)

Satuan GiB (2^30) kecuali disebut lain. "Hemat" = ukuran yang terukur hari ini. Semua penghapusan dilakukan
Haiku/peninjau **setelah** pengguna menyetujui baris itu, satu per satu, dengan `MemAvailable` dan disk dicatat
sebelum/sesudah. Eksekutor kode tidak menghapus apa pun.

#### 2.3.1 Tingkat A — aman (cache atau rollback lama), total ±134 GiB

| ID | Butir | Hemat | Kenapa aman | Rollback | Cara (bila diizinkan) |
|---|---|---|---|---|---|
| **A1** IZIN-A1 | Kontainer `rantai-backend-fix5` (berhenti sejak 8 Des) | **50,8 GiB** (54,56 GB lapisan tulis) | Isinya hanya cache (`/root/.cache/uv`, cache HF, `/tmp/torchinductor_root`) dari masa jalan 12 Nov–8 Des. Volume `tl_data` tidak ikut terhapus (named volume, hapus tanpa `v=1`). Rollback untuk `fix7` tetap ada: `rantai-backend-fix6` | Image `rantai-llmops-backend:fix5` tetap ada (dipakai sebagai base `fix6`/`fix7`), jadi kontainer fix5 bisa dibuat ulang dari image bila perlu | `ptr.req("DELETE", D + "/containers/rantai-backend-fix5")` (tanpa `force`, tanpa `v`) |
| **A2** IZIN-A2 | Cache JIT CUDA `.nv` di folder run job: `local_provider_runs/orgs/<org>/*/workspace/.nv` | **29,1 GiB** | `ComputeCache` NVIDIA dibuat ulang otomatis saat job berikutnya (beberapa menit lebih lambat di job pertama). Tidak dipakai oleh job yang sudah selesai | Tidak perlu (cache) | `exec` di `rantai-backend`: `cd <R> && rm -rf -- */workspace/.nv` (cek 0.2 dulu: tidak ada job jalan) |
| **A3** IZIN-A3 | `venv` di folder run job yang sudah selesai: `*/workspace/venv` (19 venv, semuanya dari job Desember: ASR dan eval) | **52,5 GiB** | Venv job dibuat ulang TL dari `setup` di setiap job baru (folder run per id job, tidak dipakai ulang). Isinya paket pip, bukan hasil. Diukur dengan satu `du -c` (hardlink antar-venv dihitung sekali) | Tidak perlu (job yang sama bisa dijalankan ulang dan akan membuat venv baru) | `exec`: `rm -rf -- <R>/<run>/workspace/venv` hanya untuk run yang job-nya berstatus final (daftar dibuat ulang saat itu dari `/api/finetune/jobs` + run tanpa job di daftar yang `stdout.log`-nya > 2 hari) |
| **A4** IZIN-A4 | Kontainer rollback frontend/deployer lama: `rantai-frontend-v0.58.1`, `-v0.59.0`, `-v0.59.1`, `-v0.60.0`, `rantai-deployer-v0.56.3`, `-v0.59.0`, `-v0.59.1`, `-v0.60.0` (8 kontainer, semua berhenti) | ±0 (lapisan tulis 0) | Rollback yang masih relevan tetap: `rantai-frontend-v0.60.1`, `rantai-deployer-v0.60.1` | Image versi itu masih bisa ditarik dari GHCR | `DELETE /containers/<nama>` per kontainer |
| **A5** IZIN-A5 | Image lama kita yang tidak dipakai kontainer apa pun setelah A4: `ghcr.io/rantai-dev/rantai-llmops-fe:v0.48.0 … v0.60.0` (kecuali v0.60.1 dan v0.60.2), `rantai-llmops-fe:semduo-8816075/-a395e27/-2cc7eb2`, `rantai-llmops-fe:vlm-dev5`, `rantai-llmops-backend:fix3` (31 image) | **1,6 GiB** (1,73 GB unik, dihitung dari `/system/df`) | Semua versi ada di GHCR atau sudah digantikan; tidak ada kontainer yang memakainya | Tarik ulang dari GHCR (`fe`) | `DELETE /images/<id>` per image (tanpa `force`; bila Docker menolak karena dipakai, lewati) |

#### 2.3.2 Tingkat B — perlu keputusan pengguna (±49 GiB)

| ID | Butir | Hemat | Kenapa mungkin aman | Risiko | Rollback |
|---|---|---|---|---|---|
| **B1** IZIN-B1 | `*/workspace/output` di folder run job yang selesai | 21,5 GiB | TL menyalin model akhir ke `orgs/.../jobs/<id>/models` (contoh `65a0555d` `ask-8b-v14`: `models/adapter_model.safetensors` ada). `output/` adalah salinan kerja trainer | Bila ada yang men-deploy langsung dari `output/` (cek 0.3). Bandingkan sha256 `output/final_model/adapter_model.safetensors` dengan `jobs/<id>/models/adapter_model.safetensors` per job; hanya hapus yang sama persis | Tidak ada (hapus permanen); karena itu hanya yang sha-nya sama |
| **B2** IZIN-B2 | Folder `checkpoint-*` di `orgs/.../jobs/<id>/` untuk job COMPLETE | 18,9 GiB (53 folder; terbesar `72543cc8` ask-4b-v6 3,7 GiB, `2642ab99`/`575e9b17`/`8169514d` 1,5 GiB) | Model yang dilayani diambil dari `models/`, bukan checkpoint | Kehilangan kemampuan melanjutkan training dari checkpoint. Job produksi (`65a0555d` ask v14, `cf417628` learn v19, `83228fc6`, `00e4ac75`, `192ce8d5`) sebaiknya **dikecualikan** kecuali pengguna bilang lain | Tidak ada |
| **B3** IZIN-B3 | Cache di lapisan tulis `rantai-backend` yang hidup: `/root/.cache/uv` (6,0 GiB) dan `/root/.cache/huggingface/datasets` (2,8 GiB) | 8,8 GiB | Dibuat ulang saat dibutuhkan | Job pertama setelahnya mengunduh ulang paket/dataset (lebih lambat; butuh internet). Menulis di kontainer produksi (tanpa restart) | Tidak perlu |
| **B4** IZIN-B4 | Kontainer `rantai-frontend-rc` (image `rantai-llmops-fe:rc-audio2`, jalan sejak 15 Nov, asal kode tidak diketahui, RAM 0,07 GiB) | 0,2 GB image + RAM kecil | Fase 0.1 rencana Speech: tidak dipakai, sumber tidak ada di git | Mungkin ada orang yang membuka URL-nya (port?) **[verifikasi port publish sebelum minta izin]** | Stop dulu (bukan hapus) selama seminggu; hapus kemudian |

#### 2.3.3 Bukan wewenang kita (hanya dilaporkan, tidak diminta izin)

| Butir | Ukuran | Kenapa tidak |
|---|---|---|
| Build cache Docker | 43,2 GB | 99,9% dari build tim lain (`bun install` rantai-cloud, `go install goose`). `docker builder prune` akan menghapus cache mereka |
| Image `shirologic/rantai-cloud:v1.15.0…v1.15.13`, `ugm-lab/rantai-kb:ingest-*`, `socratic-poc-web:0.17…0.33`, `<none>` besar (26 GB, 5,4 GB, …) | ±35 GB unik | Milik tim lain. Sampaikan ke pemiliknya |
| Volume `vlm-work` (13,4 GB, milik kita menurut log 8150: venv trainer VLM + dataset), `s0_whisper_hf_cache` (1,6 GB), `loratest_hf` (1,0 GB), `w1-weight-edit` (3,6 GB), `w2-weight-edit` (0,1 GB), volume anonim `5050cd78…` (6,75 GB) | ±26 GB | Token Portainer menjawab **403** untuk volume ini (bukan volume stack kita). Tidak bisa dan tidak boleh diakali. Bila pengguna mau, dia hapus sendiri di host (`vlm-work` aman menurut log) |
| Kontainer `aql-*`, `rantai-aql*` (Rantai-Aql, repo lain) | kecil | Bukan stack `rantai-llmops`; tanya pemilik |
| `rantai-llmops_vllm_hf_cache` (46,9 GB) | — | Dipakai juga oleh kontainer tim lain (refs=6). Isinya hanya bisa dibaca lewat helper deployer; di luar rencana ini |

**Total:** A = 50,8 + 29,1 + 52,5 + 0 + 1,6 = **±134 GiB** (disk bebas 48 GB → ±190 GB). B = 21,5 + 18,9 + 8,8 =
**±49 GiB**. Saran urutan: A1 → A2 → A3 (selesai di sini sudah lebih dari cukup untuk rencana ini) → A4/A5 bila
pengguna mau rapi → B hanya bila diminta.

Catatan swap: swap penuh berasal dari proses host/kontainer lain. Bersih-bersih disk tidak mengosongkan swap.
Rencana ini menjaga `MemAvailable` ≥ 8 GiB lewat guardrail; TTS di CPU memakai ±1–2 GiB.

### 2.4 Hasil Fase 0 (diisi penguji)

Dijalankan 11 Des 2026 oleh eksekutor box (Claude), atas persetujuan pengguna untuk Tingkat A dan B (§2.3.1, §2.3.2).
Skrip: `scratchpad/tts-exec/` (`meas.py`, `a2del.py`, `b1sha.py`, `b1del.py`, `b2del.py`, `a4.py`, `a5del.py`).

| # | Hasil |
|---|---|
| 0.1 | Ukur ulang sebelum hapus: disk bebas 48 GiB (51,3 GB), `MemAvailable` ±22 GiB, swap 16 GiB penuh. Sama dengan §2.1. |
| 0.2 | `/api/finetune/jobs`: 111 job (68 COMPLETE, 42 FAILED, 1 STOPPED), **tidak ada** yang jalan. Tidak ada proses `train`/`uv`/`pip` di `rantai-backend`. Dicek ulang sebelum A2, sebelum A3, dan sebelum B2. |
| 0.3 | Lulus. `GET /api/serve/vllm` → `NONE`; `/api/duo/deploy` → s1/s2 tidak jalan, `adapterPath: null`, semua adapter bertipe `.../experiments/rantai-ft/jobs/<id>/models/...`; `rantai-asr` menyajikan `jobs/57e9b57e…/models/..._whisper_asr_model`. **Tidak ada** path di bawah `local_provider_runs`. |
| 0.4 | **Dijalankan 11 Des 2026 (sesi rilis/box, izin pengguna).** Kontainer `tts-p0-probe` (image vLLM, tanpa GPU, 4 GiB tanpa swap, 4 core, HF cache bersama), dihapus sesudahnya. Versi di image: torch 2.11.0+cu130, transformers 5.6.0, numpy 2.2.6, Python 3.12.13, aarch64; **tanpa paket tambahan**. `facebook/mms-tts-ind` termuat dalam 6,9 dtk (36,3 juta parameter). Sintesis "selamat pagi, apa kabar?" (audio 2,69 dtk): RTF 0,69 pada panggilan pertama, **0,41 dan 0,37** sesudahnya (rms 0,145, puncak 0,83). RSS 1,0 GiB. `D_100000.pth` = 561.109.754 byte. Lulus (RTF hangat < 0,5; panggilan pertama 0,69 hanya karena dingin; RSS < 2 GiB). R1 tidak terjadi. |
| Bersih-bersih | Lihat tabel di bawah. Disk bebas **48 GiB → 193 GiB** (`df`: terpakai 821G → 662G; `/api/serve/capacity` `freeBytes` 51,3 GB → 222,3 GB). `MemAvailable` 22,0 → 22,9 GiB (tidak berubah berarti), swap tetap penuh (bebas ±3 MB). Frontend, backend, deployer, dan `rantai-asr` (`ready`, `whisper-small-id`) tetap sehat. |

| ID | Dijalankan | Hemat terukur | Catatan penyimpangan dari rencana |
|---|---|---|---|
| A1 | `DELETE rantai-backend-fix5` (tanpa `force`/`v`) | 50,8 GiB (disk bebas +54,7 GB) | Sesuai. `fix6` dan image `fix5` tetap |
| A2 | `rm -rf */workspace/.nv`, 108 folder | 28,9 GiB (29.637 MB) | 136 dari 137 run memenuhi syarat; run `2e7a6875` dilewati (berkas `pid`-nya menunjuk proses yang hidup) |
| A3 | `rm -rf */workspace/venv`, 18 folder | 51,2 GiB (52.439 MB) | Sama: 18 dari 19 venv (satu di run `2e7a6875`) |
| A4 | 8 kontainer rollback frontend/deployer dihapus | ±0 | `-v0.60.1` (frontend dan deployer) tetap |
| A5 | 30 tag image diurai (`fe:v0.48.0…v0.60.0`, `semduo-*`, `vlm-dev5`, `backend:fix3`), tanpa `force` | 1,3 GiB (`LayersSize` 139,6 → 137,5 GB) | `fe:v0.60.1`, `fe:v0.60.2`, `fe:rc-audio2`, `backend:fix5/fix6/fix7/latest` tetap. Tidak ada yang ditolak Docker |
| B1 | `rm -rf */workspace/output` hanya bila **semua** `.safetensors` bukan-checkpoint di `output/` punya sha256 identik di `jobs/<id>/models/` | **8,2 GiB** (8.376 MB, 32 folder) | Jauh di bawah 21,5 GiB: 61 dari 93 `output/` **tidak** punya salinan di `jobs/<id>/models` (run tanpa catatan job atau tanpa `models/`), jadi dibiarkan |
| B2 | `rm -rf jobs/<id>/checkpoints/checkpoint-*`, 39 folder, job COMPLETE | 13,4 GiB (13.701 MB) | Dikecualikan sesuai saran rencana: job produksi `65a0555d`, `cf417628`, `83228fc6`, `00e4ac75`, `192ce8d5` dan job ASR yang sedang dilayani `57e9b57e` (5,5 GiB tersisa) |
| B3 | `rm -rf /root/.cache/uv /root/.cache/huggingface/datasets` di `rantai-backend` | 8,8 GiB (6,0 + 2,8) | Tanpa restart; `hub`, `xet`, `token` tidak disentuh |
| B4 | `rantai-frontend-rc` **dihentikan, tidak dihapus** | ±0 | Sesuai kolom Rollback (stop dulu seminggu). Mem-publish port 3001, mount `rantai-llmops_ui_data`; log hanya jejak 15 Nov |

---

## 3. Tahap G — gerbang suara di box (tanpa rilis app)

Kode sudah ada di `main` (commit `4ca4a7e`): `docker/backend/gateway.py` membaca `model` dari multipart, compose
service `rantai-gateway-speech` (profil `speech`), dokumen di `docs/DEPLOY-PORTAINER.md` "Gerbang suara".

**Prasyarat lokal (eksekutor atau peninjau, tanpa box):**
- `python -m pytest docker/backend/test_gateway*.py` hijau (semua).
- Buat tar konteks build kecil: `docker/gateway/Dockerfile` + `docker/backend/gateway.py` (pola `gw-ctx.tar` di
  scratchpad). Catat sha256 `gateway.py` dan commit sumber.

**Box (peninjau/Haiku):**

| # | Aksi | Detail | Lulus bila |
|---|---|---|---|
| G1 | **IZIN-G1** build image `rantai-gateway:v0.60.2` | `scratchpad/build_gw.py` dengan tag diganti (`/build?t=rantai-gateway:v0.60.2&dockerfile=docker/gateway/Dockerfile&rm=1&forcerm=1`). ±1–2 menit, ±0,14 GB | Log build berakhir "Successfully tagged"; image ada |
| G2 | **IZIN-G2** buat kontainer `rantai-gateway-speech` | Salin `create_gw_pg.py` → `create_gw_speech.py`: image `rantai-gateway:v0.60.2`, env `GATEWAY_UPSTREAM=http://asr:8000`, `GATEWAY_PORT=8080`, `GATEWAY_POST_PATHS=/v1/audio/transcriptions`, `GATEWAY_API_KEYS=<kunci>`, `GATEWAY_ALLOWED_MODELS=whisper-small-id`, label compose `rantai-llmops`/`rantai-gateway-speech`, `PortBindings 8080/tcp → 11442`, `RestartPolicy unless-stopped`, `Memory` 256 MiB, network `rantai-llmops_llmops` alias `rantai-gateway-speech`. **Kunci**: `"rgs-" + secrets.token_urlsafe(32)` ditulis ke `scratchpad/gateway-speech.key` dengan mode 0600 **sebelum** create; tidak pernah dicetak. Pengguna diberi tahu path berkasnya | Kontainer jalan; `GET http://10.17.254.27:11442/health` → 200 |
| G3 | Uji fungsi (IZIN-G2 mencakup ini) | Dari mesin penguji, klip FLEURS id test (16 kHz WAV) dari `fleurs-id-test-mini.zip`: (a) `curl -s -F file=@klip.wav -F model=whisper-small-id -F language=id -H "Authorization: Bearer $(cat <keyfile>)" http://10.17.254.27:11442/v1/audio/transcriptions` (b) tanpa header (c) `model=nope` (d) `GET /v1/models` dengan kunci (e) berkas 33 MB → 413 | (a) 200 dengan `text` bahasa Indonesia yang masuk akal; (b) 401; (c) 403 `model_not_allowed`; (d) 200 berisi `whisper-small-id` saja; (e) 413 |
| G4 | Catat | Tambah baris di `docs/DEPLOY-PORTAINER.md` (tabel gerbang: 11442 "dibuat 11 Des, image `rantai-gateway:v0.60.2`") dan entri log | — |

**Hasil G (11 Des 2026, eksekutor box):**

| # | Hasil |
|---|---|
| Prasyarat | 45 tes `docker/backend/test_gateway*.py` hijau (pytest di venv scratchpad). `gateway.py` sha256 `1690bdccd520…`, commit sumber `4ca4a7e` (berkas bersih di working tree) |
| G1 | `rantai-gateway:v0.60.2` terbangun ("Successfully tagged"), image `946645f41874` |
| G2 | `rantai-gateway-speech` jalan di port 11442 (`unless-stopped`, 256 MiB, alias `rantai-gateway-speech` di `rantai-llmops_llmops`), upstream `http://asr:8000`. Kunci `rgs-…` ada di `scratchpad/gw-speech.key` (mode 0600) dan env kontainer; tidak pernah dicetak |
| G3 | `GET /health` 200. `GET /v1/models` (kunci benar) 200 berisi `whisper-small-id` saja (0,21 dtk). Transkripsi klip FLEURS id 8,1 dtk (16 kHz) 200: "Semakin kecil angka rosbinya semakin kurang aktif, bintang tersebut terkait pembalikan magnetik." Latensi 1,12 / 0,94 / 0,84 dtk (curl: 0,86 dtk). Kunci salah 401 (juga `/v1/models`), tanpa kunci 401, `model=nope` 403 `model_not_allowed`, berkas 34 MB 413 `payload_too_large`. Log kontainer tidak memuat isi/kunci |
| G4 | Baris di `docs/DEPLOY-PORTAINER.md` **belum** ditambah (di luar lingkup eksekutor ini). |

Catatan: untuk kunci salah dengan unggahan multipart ±260 KB, gateway membalas 401 sebelum membaca badan; klien Python `urllib` kadang melihat `BrokenPipeError` alih-alih 401 (curl menerima 401). Bukan galat gateway, tapi klien yang ketat perlu menangani ini.

Rollback G: `DELETE /containers/rantai-gateway-speech` (tidak ada yang bergantung padanya). Kunci di berkas
scratchpad; kehilangan berkas = buat kunci baru dan recreate kontainer.

Catatan: `rantai-asr` dibuat deployer dan tidak terlihat oleh token Portainer, tapi kontainer gateway di network
yang sama bisa memanggil alias `asr` (sama seperti `rantai-gateway-peregrine` → `peregrine`).

---

## 4. Desain rinci (untuk Sonnet)

Baca dulu: `src/lib/serve-speech-deployer.ts` (pola deploy + rollback + pemanasan), `src/lib/speech-engines.ts`,
`src/app/api/speech/transcribe/route.ts`, `src/app/api/serve/speech/asr/route.ts`, `src/modules/serve/components/speech-tab.tsx`,
`src/modules/playground/components/{speech-playground,asr-panel}.tsx`, `src/lib/asr-eval*.ts`, `src/lib/speech-metrics.ts`,
`src/modules/evals/components/{asr-eval,evals-page}.tsx`, `trainers/whisper-asr-train/*` + `trainers/README.md`,
`src/lib/serve-trained-models.ts`, `src/lib/speech-models.ts`, `src/lib/engine-deployer.ts` (`inspectSpeechService`),
`docker/backend/gateway.py` + `docker/backend/test_gateway_audio.py`, dan untuk route Next 16:
`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md` (balasan biner `new Response(bytes, { headers })`).

### 4.1 T2 — trainer `trainers/vits-tts-train/`

Berkas:
- `task.yaml` (cermin dari yang dikirim app, seperti `whisper-asr-train/task.yaml`).
- `train.py` (lab SDK; gagal = `_fail` → exit≠0; log memori seperti Whisper).
- `vits_training/` — salinan dari `ylacombe/finetune-hf-vits` (`utils/modeling_vits_training.py`, `utils/configuration_vits.py`,
  `utils/feature_extraction_vits.py`, `monotonic_align/` Cython), header lisensi Apache-2.0 dipertahankan, daftar deviasi di
  docstring `train.py`. Ambil dari commit tertentu dan catat sha-nya **[verifikasi]**.
- `tts_data.py` — salin dan sesuaikan dari `whisper-asr-train/asr_data.py` (TL meng-clone hanya folder trainer, jadi tidak
  boleh impor lintas folder): `resolve_dataset`, `read_jsonl`, `read_audio`, `to_mono(data, rate, target)` (soxr),
  dukungan dataset HF (`audio_column`, `text_column`, `speaker_column`, `speaker_value`).
- `tts_train_utils.py` — fungsi murni: `parse_params`, `normalize_text_id`, `number_to_words_id`, `build_marker`,
  `check_saved`, `split_indices`, `filter_rows` (durasi 0,5–20 dtk, teks 2–300 karakter, karakter di luar vocab dihitung),
  `pick_sample_texts`.
- `fixtures/id_numbers.json` (kasus angka → kata, dipakai bersama dengan `docker/speech/test_tts_server.py`),
  `fixtures/tts_cases.jsonl`.
- Tes: `test_tts_train_utils.py`, `test_tts_data.py` (tanpa torch).

Alur `train.py`:
1. `parse_params` (default di bawah). Base harus `facebook/mms-tts-<lang>` atau path/model berarsitektur VITS
   (`config.json` `model_type == "vits"`), selain itu gagal dengan pesan jelas.
2. Dataset → baris `{audio, text, speaker?}` → filter → split held-out (5%, min 8, maks 20; seed 3407). Gagal bila
   < 40 baris latih atau > 5% baris rusak.
3. Bangun base latih: unduh generator `VitsModel` + `D_100000.pth` (`hf_hub_download(repo_id="facebook/mms-tts",
   subfolder=f"full_models/{lang}", filename="D_100000.pth")`), konversi diskriminator (logika
   `convert_original_discriminator_checkpoint.py`), simpan ke `$HOME/.cache/rantai/mms-tts-<lang>-train/` (cache; dipakai ulang job berikutnya).
4. Bangun `monotonic_align` dengan `subprocess.run([sys.executable, "setup.py", "build_ext", "--inplace"], cwd=...)`.
   Gagal build → log "using the slower PyTorch alignment" dan pakai fungsi torch bawaan salinan (job tetap jalan).
5. Sampel **before**: kalimat bawaan `"Selamat pagi. Ini adalah contoh suara sebelum dan sesudah pelatihan."` +
   satu kalimat held-out → `sample_default_before_training.wav`, `sample_dataset_before_training.wav` (nama cocok dengan
   regex T1 `TTS_SAMPLE_NAME`), disimpan sebagai artifact job (cara Whisper menyimpan `asr_eval.json`).
6. Latih (loop dari `run_vits_finetuning.py`, accelerate satu GPU, bf16 bila didukung). Log tiap `logging_steps`:
   `loss_mel`, `loss_kl`, `loss_duration`, `loss_disc`, `loss_gen`, `gpu peak`.
7. Simpan: muat ulang generator sebagai `VitsModel` (tanpa diskriminator), `save_pretrained(final_dir)` +
   tokenizer + `rantai_speech.json`:
   `{kind:"tts", arch:"vits", base, language, sample_rate:16000, merged:true, dtype:"float32", train_rows, train_seconds, holdout_rows, speaker, transformers_version, trainer:"vits-tts-train"}`.
8. Sampel **after** (seed sama) + `check_saved(final_dir)`: wajib `config.json` (`model_type vits`), `model.safetensors`,
   `vocab.json`, `tokenizer_config.json`, `rantai_speech.json`. Gagal → exit≠0.

Parameter (`task.yaml`, default):
`model_name: facebook/mms-tts-ind`, `dataset: ""`, `language: ind`, `audio_column: audio`, `text_column: text`,
`speaker_column: ""`, `speaker_value: ""`, `num_train_epochs: 200`, `max_steps: -1`, `batch_size: 16`,
`gradient_accumulation_steps: 1`, `learning_rate: 2e-5`, `adam_beta1: 0.8`, `adam_beta2: 0.99`, `warmup_ratio: 0.01`,
`weight_mel: 35`, `weight_kl: 1.5`, `weight_duration: 1.0`, `weight_disc: 3.0`, `weight_fmaps: 1.0`, `weight_gen: 1.0`,
`max_audio_seconds: 20`, `max_train_rows: 0`, `logging_steps: 10`, `seed: 3407`. Nilai bobot mengikuti
`training_config_examples/finetune_mms.json` upstream **[verifikasi]**.

Setup (dikirim app, cermin di `task.yaml`), gaya `ASR_SETUP`:
```
uv pip install --index-url https://download.pytorch.org/whl/cu130 --extra-index-url https://pypi.org/simple --index-strategy unsafe-best-match "torch==2.10.0+cu130" "torchvision==0.25.0+cu130"
&& (uv pip uninstall torchaudio || true)
&& uv pip install --index-strategy unsafe-best-match "transformers==<K3>" "accelerate==1.15.0" "datasets==3.6.0" soundfile soxr huggingface-hub safetensors Cython numpy
```
Jangan tambahkan `torchaudio`, `torchcodec`, `librosa`, `evaluate`, `phonemizer`, `wandb`, `tensorboard`, `matplotlib`
(upstream memakai tiga terakhir untuk logging; buang pemanggilannya). Alasan: lapisan dependensi yang dulu patah di box.

App (`src/lib/finetune.ts`, `src/app/api/finetune/submit/route.ts`, `finetune-form.tsx`):
- Konstanta `VITS_TTS_DIR = "trainers/vits-tts-train"`, `VITS_TTS_SETUP`, `VITS_TTS_RUN = "python vits-tts-train/train.py"`,
  `TTS_SUBTYPE = "TTS"`, `TTS_VITS_DEFAULT_MODEL = "facebook/mms-tts-ind"`. Cabang `p.method === "tts"`: bila base
  cocok `/^facebook\/mms-tts-[a-z]{3}$/` **atau** `baseModelArchitecture === "VitsModel"` → trainer kita
  (`TRAINER_GITHUB_URL`, `githubRepoBranch: process.env.TTS_TRAINER_BRANCH?.trim() || undefined`, subtype `TTS`,
  `buildTtsParameters(p)`); selain itu jalur Orpheus lama **tidak berubah**.
- `isTtsJob`: juga `run.includes("vits-tts-train")`.
- Form: tile "Text to speech" dengan deskripsi "Indonesian voice (MMS-VITS). Needs 80–150 clips of one speaker."; base
  bawaan `facebook/mms-tts-ind` (opsi Orpheus tetap ada sebagai base lain); pemilih dataset menampilkan dataset Speech
  purpose `tts` (dan id HF); kolom `speaker_column`/`speaker_value` hanya untuk HF; catatan lisensi CC-BY-NC.
- `src/lib/model-capabilities.ts`: arsitektur `VitsModel`/`model_type vits` dan nama `/mms-tts/i` → `tts`.

Skrip data (di mesin penyiap, bukan box):
- `scripts/speech/make_tts_dataset.py`: dari `SEACrowd/indspeech_news_tts` **[verifikasi T2.0: id penutur, jam, format, apakah
  butuh `trust_remote_code`; bila datasets 4.x menolak skrip, unduh berkas mentah dari repo/sumber GitHub-nya]**,
  satu penutur, `--n-train 150 --n-holdout 20 --seed 0 --out ./tts-demo` → `indspeech-tts-150.zip` (format ZIP
  Speech kita: `train.jsonl` + `eval.jsonl` + `audio/*.wav` 24 kHz mono PCM16, `speaker`, `language:"id"`) dan
  `indspeech-tts-smoke.zip` (24 baris). Opsi `--print-script N` mencetak N kalimat FLEURS train untuk direkam sendiri
  (cadangan K10). Tes `scripts/speech/test_make_tts_dataset.py` (data palsu, tanpa internet).
- `scripts/speech/make_tts_eval_set.py`: 100 kalimat FLEURS id **test** `raw_transcription`, 20–200 karakter, tanpa digit,
  seed 0 → `fleurs-id-tts-100.jsonl` dan `fleurs-id-tts-20.jsonl` (`{id, text}`). Tes offline.

**T2.0 (eksekutor, lokal, CPU, sebelum menulis integrasi app):** jalankan inti latih tanpa lab SDK
(`python trainers/vits-tts-train/smoke_cpu.py --dataset ./tts-demo/indspeech-tts-smoke.zip --steps 20`) di venv
lokal dengan pin K3. Lulus bila: loss turun, berkas akhir lolos `check_saved`, dan di **venv kedua dengan
`transformers==5.6.0`** (versi image vLLM) `VitsModel.from_pretrained(final_dir)` bisa bicara satu kalimat. Catat
pilihan K3, sha commit upstream, dan waktu per langkah di log. Bila lisensi/dataset tidak jelas, berhenti dan tanya.

### 4.2 T3 — serving `rantai-tts`, Deploy, Playground, gateway

**Server `docker/speech/tts_server.py`** (stdlib `http.server.ThreadingHTTPServer`, satu `threading.Lock` untuk
sintesis):
- Env: `TTS_MODELS` (JSON `[{"name":"mms-tts-ind","path":"facebook/mms-tts-ind"}, …]`, 1–3 entri), `TTS_PORT` (8300),
  `TTS_DEVICE` (`cpu`|`cuda`), `TTS_THREADS` (4, `torch.set_num_threads`), `TTS_MAX_CHARS` (1000), `HF_TOKEN?`.
- `GET /health` → `{"status":"ok","models":[…]}` setelah semua model termuat; 503 selama memuat.
- `GET /v1/models` → `{"object":"list","data":[{"id":name,"object":"model","owned_by":"rantai"}]}`.
- `POST /v1/audio/speech` JSON `{model, input, voice?, response_format?, speed?, seed?}`:
  - `model` harus salah satu nama (404 `model_not_found`); `input` 1–`TTS_MAX_CHARS` karakter setelah trim (400/413);
    `response_format` hanya `wav` (atau kosong; selain itu 400 `unsupported_format`); `speed` 0,5–2,0 → `speaking_rate`;
    `seed` bilangan bulat 0–2^31 (bawaan 0 agar deterministik); `voice` diterima dan diabaikan (satu penutur).
  - `normalize_text_id` → potong per kalimat ≤ 400 karakter → sintesis tiap potongan (`torch.manual_seed(seed)`,
    `torch.inference_mode()`) → sambung dengan senyap 150 ms → WAV PCM16 mono 16 kHz.
  - Header balasan: `Content-Type: audio/wav`, `X-Audio-Seconds`, `X-Synth-Ms`, `X-Dropped-Chars`.
  - Galat JSON `{"error":{"message","type"}}`; body > 64 KB → 413.
- Fungsi murni (tanpa torch) diuji di `docker/speech/test_tts_server.py`: `number_to_words_id` (fixture bersama),
  `normalize_text_id`, `split_sentences`, `float_to_wav_bytes` (header RIFF benar, clip ±1), `parse_models_env`
  (tolak >3, nama ganda, nama tidak sah, path di luar HF id/`/root/.transformerlab/...`), `validate_speech_request`.
  Impor torch/transformers dilakukan di dalam `main()` agar tes tidak butuh keduanya.
- `scripts/gen-tts-server-script.mjs` menulis `src/lib/tts-server-script.ts` (`export const TTS_SERVER_PY = "<isi berkas>"`).
  Tes vitest "the embedded TTS server script matches docker/speech/tts_server.py" membaca berkas dan membandingkan.

**Deployer `src/lib/serve-tts-deployer.ts`** (pola `serve-speech-deployer.ts`; ekspor `waitForHealth`/`errorLine` dari
berkas ASR atau pindahkan ke `src/lib/speech-deployer-common.ts`, jangan disalin):
```ts
type TtsModelSpec = { model: string; servedName: string };   // model: HF_MODEL_RE atau TL_MODEL_PATH_RE
type TtsDeployRequest = { models: TtsModelSpec[]; device?: "cpu" | "cuda"; threads?: number; hfToken?: string };
type TtsDeployStatus = {
  phase: "idle" | "pulling" | "starting" | "ready" | "failed" | "stopped";
  message: string | null; error: string | null;
  models: TtsModelSpec[] | null; device: "cpu" | "cuda" | null;
  startedAt: string | null; finishedAt: string | null; warmupMs?: number;
  container: { exists: boolean; running: boolean };
};
```
- Validasi: 1–3 model, `servedName` unik dan `SERVED_NAME_RE`, `threads` 1–8 (bawaan 4), `device` bawaan `cpu`.
- Kontainer `TTS_CONTAINER_NAME` (bawaan `rantai-tts`), alias `["tts","rantai-tts"]`, port 8300 (tidak dipublikasikan),
  image `TTS_IMAGE ?? VLLM_IMAGE ?? "vllm/vllm-openai:cu130-nightly"`, `Entrypoint ["/bin/sh","-c","exec python3 -c \"$TTS_SERVER_PY\""]`,
  env `TTS_SERVER_PY, TTS_MODELS, TTS_DEVICE, TTS_THREADS, TTS_PORT=8300, HF_HOME=/root/.cache/huggingface, HF_TOKEN?`.
  HostConfig: Binds HF cache + `TL_DATA_VOL:/root/.transformerlab:ro`, `Memory` = `TTS_MEMORY_LIMIT_BYTES` (4 GiB),
  `NanoCpus` = threads × 1e9, `DeviceRequests` hanya bila `device === "cuda"`, `RestartPolicy no` → `unless-stopped`.
- Guardrail: butuh `memory limit` (4 GiB) di atas buffer 8 GiB; disk ≥ 2 GiB untuk model HF yang belum ada.
- `acquireEngineOp("deploy:tts")`, 202, latar: pull bila perlu, rename ke `rantai-tts-prev`, create/start, poll
  `TTS_HEALTH_URL` (bawaan `http://tts:8300/health`) tiap 3 dtk sampai 300 dtk, **pemanasan**: satu `POST /v1/audio/speech`
  `"Halo."` per model (timeout `DEPLOYER_TTS_WARMUP_TIMEOUT_MS`, bawaan 120000), gagal → rollback ke `-prev`.
- Route deployer: `GET /engines/tts/status`, `POST /engines/tts/deploy`, `POST /engines/tts/stop` di
  `src/deployer/server.ts` + `DeployerPath`. `npm run build:deployer`.
- Kapasitas (`engine-deployer.ts`, `engine-deployer-types.ts`): `SpeechServiceStatus.id` menjadi `"asr" | "tts"`,
  label "Text to speech"; `inspectSpeechService` dipanggil untuk keduanya; untuk TTS `reservedBytes` = batas memori
  cgroup, `gpuUtil null`. `speechMemoryBytes` = jumlah keduanya. `engines[]` tetap 4 id. Panel `host-capacity.tsx`
  menyebut "speech recognition X GiB · text to speech Y GiB". Allowlist kontainer deployer (komentar baris 6) diperluas
  hanya dengan nama `rantai-tts`.

**Frontend:**
- `src/lib/speech-engines.ts`: TTS punya default `http://tts:8300/v1` bila deployer dikonfigurasi (seperti ASR).
  `synthesize({ model, input, speed?, seed?, signal? }) → { wav: Uint8Array; latencyMs; audioSeconds; droppedChars }`
  (timeout 60 dtk; galat → `SpeechEngineError`).
- `POST /api/speech/speak` (`guardApi`): JSON `{model, input, speed?, seed?}` → `audio/wav` + header `X-Audio-Seconds`,
  `X-Synth-Ms`, `X-Dropped-Chars`. 400 input kosong/model kosong/`speed` di luar rentang, 413 > 1000 karakter,
  400 model tidak dilayani, 503 tidak dikonfigurasi, 502 galat engine. Teks tidak disimpan dan tidak masuk trace.
- `src/app/api/serve/speech/tts/route.ts` (`GET` status + `configured`; `POST { models: [{ source:"hf", model, servedName } |
  { source:"finetune", fineTuneJobId, servedName }], device? }`; fine-tune dicari dengan `locateTrainedSpeechModels()`
  `kind === "tts"`; token HF disisipkan di server) + `tts/stop/route.ts`.
- `GET /api/serve/speech/models`: sudah membawa `kind`; pastikan baris `tts` (fine-tune dan HF yang dilayani `rantai-tts`)
  ikut, dan Registry menampilkannya sebagai **Text-to-Speech** baca-saja (`speechToRegistryModel` sudah memetakan kind).
- `speech-tab.tsx`: kartu kedua **Text to speech** (status, model yang dilayani, Deploy / Switch / Stop). Dialog: sumber
  Hugging Face (opsi `facebook/mms-tts-ind` + kolom id) atau Fine-tune (job `kind tts` dengan model tersimpan),
  nama layanan, tombol "Add a second model (up to 3)", perangkat CPU (GPU sebagai opsi lanjut), catatan lisensi
  "MMS models are CC-BY-NC 4.0 (non-commercial)".
- Playground: `tts-panel.tsx` di `speech-playground.tsx` (sub-tab "Speak" di samping "Transcribe"): textarea (hitung
  karakter, maks 1000), pemilih model (dari `/api/speech/engines` `tts.models`), kecepatan 0,5–2, seed (opsional),
  tombol **Speak** → `<audio>` + unduh + "Took X s for Y s of audio (RTF Z)" + peringatan bila `droppedChars > 0`.
  Tombol **Check with speech recognition** (hanya bila ASR tersedia): kirim WAV hasil ke `/api/speech/transcribe` dan
  tampilkan transkrip + CER terhadap teks masukan (`scoreUtterance`). Kosong/tidak dikonfigurasi → pesan dengan tautan
  ke Deploy → Speech.
- `nav.ts`: kata kunci `tts`, `text to speech`, `speak`, `voice`.

**Gateway (`docker/backend/gateway.py`):**
- `GATEWAY_ROUTES` = daftar `path=upstream` dipisah koma; path harus ada di `_POST_ALLOWED` dan diawali `/v1/`,
  upstream harus `http(s)://host[:port]` tanpa path; entri tidak sah diabaikan dengan log (seperti `GATEWAY_POST_PATHS`).
  `_upstream_for(path)` dipakai `_proxy`.
- `/v1/models`: gabungan `UPSTREAM` + semua upstream rute (dedupe per id; upstream yang mati dilewati), lalu filter allowlist.
- Balasan yang `Content-Type`-nya bukan `application/json`/`text/*`: diteruskan apa adanya, **tidak** ditangkap ke
  trace/body log (log hanya `{bytes, content_type}`), `_summarize_reply` toleran.
- Compose `rantai-gateway-speech`: `GATEWAY_POST_PATHS=/v1/audio/transcriptions,/v1/audio/speech`,
  `GATEWAY_ROUTES=/v1/audio/speech=${GATEWAY_SPEECH_TTS_UPSTREAM:-http://tts:8300}`.
- Tes baru di `docker/backend/test_gateway_audio.py`: `test_speech_is_routed_to_the_tts_upstream`,
  `test_binary_reply_is_forwarded_byte_for_byte` (sha256 sama), `test_binary_reply_is_not_in_the_body_log`,
  `test_models_are_merged_from_both_upstreams`, `test_route_with_a_non_v1_path_is_ignored`,
  `test_speech_model_outside_the_allowlist_is_403`, `test_dead_route_upstream_does_not_break_models`.

### 4.3 T4 — eval TTS

- **Skor** (`src/lib/speech-metrics.ts`): `pairedBootstrapDelta(a, b, { metric?: "wer" | "cer" })` (bawaan `wer`, perilaku
  lama tidak berubah) dan `compareTtsRuns(a, b)` → `{ deltaCer, deltaWer, ci: {low, high} (CER), better, worse, same,
  topImproved[5], topWorsened[5], verdict }`. Tolak bila `setId` atau `judgeModel` berbeda. Verdict `better` hanya bila
  `high < 0`.
- **Set** `src/lib/tts-eval-set-store.ts`: `$RANTAI_DATA_DIR/tts-eval-sets/<id>/{meta.json,rows.jsonl}`. Unggah JSONL
  (`{text}` atau `{id,text}`), 1–500 baris, teks 2–300 karakter, nama unik. `TtsEvalSet = { id, name, language, rows, chars, createdAt }`.
  Peringatan (bukan penolakan) bila ada digit: "numbers are spoken as words but scored as written".
- **Run store** `src/lib/tts-eval-store.ts` (`createJsonDirStore`, dir `tts-eval-runs`, keep 100; audio di
  `tts-eval-runs/<id>/audio/<n>.wav`, dihapus bersama run):
  `TtsEvalRun = { id, setId, setName, model, judgeModel, seed, status, startedAt, finishedAt?, progress, report?, cases?, error? }`;
  `TtsCase = { id, text, hyp, cer, wer, sub, del, ins, refWords, refChars, audioSeconds, synthMs, asrMs, rms, peak, charsPerSecond, flags: ("silent"|"clipped"|"too_short"|"too_long")[], rating?: 1|2|3|4|5, error? }`;
  `TtsReport = { rows, scored, errors, cer, wer, sub, del, ins, audioSeconds, meanSynthMs, medianSynthMs, p90SynthMs, rtf, flagged: Record<flag, number>, mosLite?: { mean, n } }`.
  Ambang flag: `silent` RMS < 0,005; `clipped` > 0,1% sampel |x| ≥ 0,999; `too_short` < 2,5 karakter/dtk; `too_long` > 25 karakter/dtk **[verifikasi pada base di box, ubah bila base sendiri banyak kena]**.
- **Runner** `src/lib/tts-eval-runner.ts`: 2 worker; per baris `synthesize(model, text, seed)` → simpan WAV → hitung
  RMS/peak/durasi → `transcribe(judgeModel, wav, language:"id")` → `scoreUtterance(text, hyp)`. Satu permintaan pemanasan
  tak-dinilai ke TTS dan ke ASR sebelum mulai (pola L5). Galat permintaan = `error`, tidak dihitung; semua gagal → status `error`.
- **Routes** (`guardApi`): `src/app/api/evals/tts/route.ts` (`GET` → `{ runs, sets }`; `POST { model, setId, judgeModel, seed? }`
  → `{ runId }`; 503 bila TTS atau ASR tidak dikonfigurasi, 400 bila model/juri tidak dilayani, 404 set),
  `[id]/route.ts` (`GET`, `DELETE`), `[id]/audio/route.ts` (`GET ?n=` → `audio/wav`, `n` bilangan bulat valid),
  `[id]/cases/[n]/route.ts` (`PATCH { rating: 1..5 | null }`), `sets/route.ts` (`GET`, `POST` multipart `file`, `name`),
  `sets/[id]/route.ts` (`DELETE`), `compare/route.ts` (`GET ?a=&b=`).
- **UI** `src/modules/evals/components/tts-eval.tsx`, sub-tab Advanced `{ id: "tts", label: "Speech (TTS)" }` di
  `evals-page.tsx`: unggah set teks; pilih set + model TTS + juri ASR → Run; riwayat (CER, WER, baris, error, RTF, flag,
  juri); Compare dua run (Δ CER dengan interval dan verdict dalam kata, Δ waktu sintesis median, MOS-lite masing-masing
  dengan n, tanpa interval); tabel kasus (teks, transkrip juri, CER, flag, pemutar, rating 1–5). Teks penjelas:
  "Round-trip CER measures how intelligible the speech is to the speech recognition model. It does not measure how
  natural the voice sounds."

---

## 5. Tahapan eksekusi (Sonnet)

Setiap tahap ditutup dengan: `npx tsc --noEmit`, `npx eslint <berkas yang diubah>`, `npx vitest run <tes terkait>`, pytest
yang relevan, dan entri `AI_KNOWLEDGE_LOG.md`. Node 22 dari scratchpad
(`/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/node/node-v22.11.0-linux-x64/bin`,
`NODE_OPTIONS=--experimental-require-module`).

| # | Tahap | Berkas utama | Tes minimal (nama `it`/`def test_` wajib ada) | Gerbang | Perkiraan |
|---|---|---|---|---|---|
| T2.0 | Verifikasi lokal (CPU) | `trainers/vits-tts-train/smoke_cpu.py`, `scripts/speech/make_tts_dataset.py` | — | §4.1 T2.0 lulus; K3 diputuskan; lisensi/dataset jelas | 0,5–1 hari |
| T2 | Trainer + metode | `trainers/vits-tts-train/*`, `src/lib/finetune.ts`, submit route, `finetune-form.tsx`, `model-capabilities.ts`, `trainers/README.md`, `scripts/speech/make_tts_{dataset,eval_set}.py` | pytest: `test_parse_params_defaults`, `test_parse_params_rejects_non_vits_base`, `test_number_to_words_matches_fixture`, `test_normalize_drops_out_of_vocab_and_counts`, `test_filter_rows_drops_long_and_fails_over_5_percent`, `test_split_indices_deterministic`, `test_resample_24k_to_16k_length`, `test_build_marker_fields`, `test_check_saved_requires_vits_files`, `test_sample_names_match_player_regex`, `test_make_tts_dataset_offline`, `test_eval_set_has_no_digits_and_no_train_overlap`. vitest: "tts with an MMS base uses the RantAI VITS trainer, subtype TTS and TTS_TRAINER_BRANCH", "tts with an Orpheus base still uses the gallery trainer", "isTtsJob recognises both trainers", "mms-tts is a tts model" | Tes hijau | 2–3 hari |
| T3a | Server TTS | `docker/speech/tts_server.py`, `docker/speech/test_tts_server.py`, `scripts/gen-tts-server-script.mjs`, `src/lib/tts-server-script.ts` | pytest: `test_number_to_words_matches_fixture`, `test_normalize_text_id`, `test_split_sentences_caps_400`, `test_wav_header_and_clip`, `test_parse_models_env_rejects_four_and_duplicates`, `test_validate_rejects_empty_long_and_bad_format`, `test_unknown_model_is_404` (handler dengan model palsu). vitest: "the embedded TTS server script matches docker/speech/tts_server.py" | Tes hijau; lokal: server jalan di venv CPU dengan `facebook/mms-tts-ind` dan `curl` menghasilkan WAV yang terdengar | 1–1,5 hari |
| T3b | Deployer + kapasitas | `src/lib/serve-tts-deployer.ts` (+ common), `src/deployer/server.ts`, `src/lib/deployer-client.ts`, `engine-deployer{,-types}.ts`, `host-capacity.tsx` | `serve-tts-deployer.test.ts`: "parse rejects four models", "parse rejects duplicate served names", "parse rejects a path outside /root/.transformerlab", "guardrail refuses when less than 8 GiB would remain", "deploy creates rantai-tts on CPU with no device request, memory and cpu limits", "cuda adds the nvidia device request", "a failed warm-up rolls back to rantai-tts-prev", "the engine op is released after a failure", "stop keeps the container". `engine-deployer.test.ts`: "capacity lists rantai-tts as a speech service", "engines stay four ids". `server.test.ts`: tiga rute baru | Tes hijau + `npm run build:deployer` | 1,5 hari |
| T3c | BFF + Deploy + Playground + Registry | `speech-engines.ts`, `src/app/api/speech/speak/route.ts`, `src/app/api/serve/speech/tts/**`, `speech-tab.tsx`, `tts-panel.tsx`, `speech-playground.tsx`, `speech-models.ts`, `from-tl.ts`, `nav.ts` | routes: "speak 401 signed out", "speak 503 when TTS is not configured", "speak 400 for empty input", "speak 413 above 1000 characters", "speak 400 for a model that is not served", "speak streams audio/wav with the timing headers", "engine error is 502 with its message". `speech-engines.test.ts`: "tts defaults to http://tts:8300/v1 with the deployer". serve tts route: "fine-tune without a tts model is 400", "HF token is injected server-side and never returned", "more than three models is 400". `speech-tab.test.tsx`: "shows a Text to speech card with Deploy", "shows the licence note". `tts-panel.test.tsx`: "not configured links to Deploy", "speak plays the returned audio and shows RTF", "check with speech recognition shows CER". `from-tl.test.ts`: "a tts fine-tune is Text-to-Speech and read-only" | Tes hijau; lokal `next dev` dengan server TTS lokal dari T3a | 2–2,5 hari |
| T3d | Gateway rute TTS | `docker/backend/gateway.py`, `docker/backend/test_gateway_audio.py`, `docker-compose.portainer.yml`, `.env.example` | tujuh tes §4.2 | `python -m pytest docker/backend/test_gateway*.py` hijau semua | 0,5–1 hari |
| T4 | Eval TTS | `speech-metrics.ts`, `tts-eval-{set-store,store,runner}.ts`, `src/app/api/evals/tts/**`, `tts-eval.tsx`, `evals-page.tsx` | `speech-metrics.test.ts`: "bootstrap with metric cer uses character edits", "default metric is still wer", "compareTtsRuns refuses different judges", "compareTtsRuns refuses different sets". `tts-eval-set-store.test.ts`: "accepts {text} and {id,text}", "refuses more than 500 rows", "refuses a 301-character text", "warns about digits". `tts-eval-runner.test.ts`: "scores every row through speak then transcribe", "warm-up is sent once and not scored", "a failed synthesis is an error, not a wrong answer", "flags silent and clipped audio", "never runs more than 2 rows at once". routes: "POST 503 when ASR is not configured", "POST 400 for an unserved judge", "audio route refuses a bad n", "rating outside 1..5 is 400". `tts-eval.test.tsx`: "history shows CER and the judge", "compare shows the verdict in words" | Tes hijau | 2–3 hari |
| D | Dokumen, e2e, api-surface | `docs/ARSITEKTUR.md` §11 (subbagian TTS: trainer, serving CPU, API, eval, lisensi, jebakan), `docs/ROADMAP.md` §3, `docs/DEPLOY-PORTAINER.md` (`rantai-tts`, env, gerbang suara dua rute), `.env.example`, `trainers/README.md`, `scripts/e2e.js` (signed-out 401 untuk rute baru, `GET /api/speech/engines` punya `tts`, speak kosong → 400), `tests/api-surface.spec.ts`, `tests/speech.spec.ts` (tab Speak terbuka, Evaluate → Speech (TTS) terbuka) | — | Dokumen cocok dengan kode | 0,5–1 hari |
| R0 | Gerbang penuh + commit lokal | — | `npx vitest run` penuh, `npx tsc --noEmit`, `next build`, `npm run build:deployer`, semua pytest (`trainers/vits-tts-train`, `trainers/whisper-asr-train`, `docker/backend`, `docker/speech`, `scripts/speech`) | Semua hijau | — |

Env baru (frontend/deployer/compose): `SPEECH_TTS_BASE_URL`, `SPEECH_TTS_API_KEY` (sudah dibaca), `TTS_TRAINER_BRANCH`,
`TTS_CONTAINER_NAME`, `TTS_IMAGE`, `TTS_HEALTH_URL`, `TTS_WARMUP_URL`, `TTS_MEMORY_LIMIT_BYTES`,
`DEPLOYER_TTS_HEALTH_TIMEOUT_MS`, `DEPLOYER_TTS_WARMUP_TIMEOUT_MS`, `TTS_EVAL_MAX_ROWS` (500), `GATEWAY_SPEECH_TTS_UPSTREAM`.

### 5.1 Catatan eksekutor (T3, T4, D) dan TODO untuk agen rilis/box

Status: kode T3a-d, T4 dan D selesai dan commit lokal. Yang di bawah ini **hanya bisa diverifikasi di box** (tidak disentuh eksekutor):

- **[TODO Fase 0.4]** Server TTS dicoba lokal dengan model asli (`facebook/mms-tts-ind`, torch 2.10 CPU, transformers 5.17.0, x86): muat 46 dtk,
  RTF ±0,26, RSS ±0,7 GB, WAV identik antar run (seed 0), round trip Whisper-small benar termasuk angka ("25 ribu rupiah", "2026").
  **Belum diuji** di image vLLM box (transformers 5.6.0, aarch64): cek `import torch, transformers, numpy` lewat entrypoint `TTS_ENTRYPOINT`
  dan `VitsModel` termuat. Bila paket kurang, lihat R1.
- **[TODO ambang bendera]** `TTS_THRESHOLDS` (`src/lib/tts-eval.ts`) belum diukur pada keluaran asli; ukur dari run `tts-100` lalu sesuaikan.
- **[Penyimpangan dari rencana]** Nama bendera eval mengikuti audionya: `too_short` = lebih dari 25 karakter/dtk, `too_long` = kurang dari 2,5
  karakter/dtk (rencana menuliskannya terbalik). Waktu sintesis di laporan eval = waktu HTTP, bukan header `X-Synth-Ms`.
  `POST /api/evals/tts` memvalidasi body dulu (400) baru memeriksa 503.
- **[TODO pemanasan/hakim]** Waktu pemanasan `rantai-tts` dan beban hakim Whisper saat eval belum diukur di box.
- **[Rilis]** Image yang dibangun: frontend dan deployer (`v0.61.0`), `rantai-gateway:v0.61.0` (gateway.py berubah). **Tidak ada image TTS baru**: server berjalan di image vLLM yang ada.
- **[Env]** Lihat daftar di atas dan `.env.example`. Gateway: `GATEWAY_POST_PATHS=/v1/audio/transcriptions,/v1/audio/speech`,
  `GATEWAY_ROUTES=/v1/audio/speech=http://tts:8300`. Deployer: `TTS_MEMORY_LIMIT_BYTES` (4 GiB), `DEPLOYER_TTS_*_TIMEOUT_MS`.
- **[Endpoint deployer]** `GET /engines/tts/status`, `POST /engines/tts/deploy`, `POST /engines/tts/stop`. BFF: `/api/serve/speech/tts`, `/api/speech/speak`, `/api/evals/tts/*`.
- **[T2, hasil eksekutor]** K3 = `transformers==5.17.0` (4.57.3 tidak perlu). Upstream `ylacombe/finetune-hf-vits@6f3f51f4` berlisensi **MIT**, bukan Apache seperti di K2
  (turunan kode VITS Transformers tetap Apache-2.0). Model hasil smoke CPU yang disimpan di 5.17.0 termuat dan menyintesis di transformers 5.6.0.
  Dataset: SEACrowd `indspeech_news_tts` hanya skrip pemuat; `make_tts_dataset.py` membaca GitHub `s-sakti/data_indsp_news_tts` (satu pembicara `SPK00_F`, 2012 kalimat, CC-BY-NC-SA 4.0,
  jangan dibagikan ulang). Set 150 klip = 150 latih (9,0 menit) + 20 uji (1,4 menit); ZIP smoke = 48 baris (40 latih + 8 uji, bukan 24: trainer butuh minimal 40 klip latih).
  Cadangan tanpa dataset: `make_tts_dataset.py --print-script N` mencetak kalimat FLEURS untuk direkam.
- **[TODO box T2]** Build Cython `monotonic_align` belum pernah dijalankan (mesin lokal tanpa `Python.h`); gagal build tidak fatal (jatuh ke numpy, ada tes ekuivalensi). Tidak ada yang jalan di CUDA.
  Pastikan `availableBytes` >= 18 GiB sebelum job; job pertama mengunduh `D_100000.pth` (561 MB) ke `~/.cache/rantai`. Jalankan smoke 20 langkah dulu, lalu set 150 klip.
  Konfigurasi job: method Text to speech (voice), base `facebook/mms-tts-ind`, subtype `TTS`, run `python vits-tts-train/train.py` di `trainers/vits-tts-train`; parameter bawaan
  `num_train_epochs` 200, `batch_size` 16, `learning_rate` 2e-5, `seed` 3407; cabang uji lewat `TTS_TRAINER_BRANCH`. Keluaran `vits_tts_model` + `rantai_speech.json` (`kind:"tts"`, `arch:"vits"`).
- **[Urutan eval]** Eval dasar (set `tts-100`, hakim Whisper) lebih dulu, lalu eval fine-tune dengan hakim dan seed sama, lalu Compare (langkah 7 dan 12 di §7).

---

## 6. Tahap R — rilis dan swap (peninjau, dengan izin)

| # | Aksi | Lulus bila |
|---|---|---|
| R1 | Push `main`, tag **v0.61.0**, `gh release create v0.61.0` (catatan rilis tanpa atribusi Claude). Tunggu workflow GHCR | Image `ghcr.io/rantai-dev/rantai-llmops-fe:v0.61.0` ada |
| R2 | **IZIN-R2** tarik image di box, lalu `swap_dep.py v0.61.0 v0.60.2` dan `swap_fe.py v0.61.0 v0.60.2` (skrip scratchpad, tarik image dulu; rollback `*-v0.60.2`) | `/api/serve/capacity` 200, `/api/serve/speech/asr` tetap `ready`, `/api/serve/speech/tts` `configured:true`, phase `idle` |
| R3 | **IZIN-R3** build `rantai-gateway:v0.61.0` dan recreate `rantai-gateway-speech` dengan env baru (§4.2), kunci dibaca dari `scratchpad/gateway-speech.key` (tidak dicetak); kontainer lama disimpan sebagai `rantai-gateway-speech-v0.60.2` (berhenti) | G3 lulus lagi + langkah 7 §7 |

**Hasil R (11 Des 2026, eksekutor rilis/box):**

| # | Hasil |
|---|---|
| R1 | Rilis **v0.61.0** (target `main` `8352df8`): https://github.com/RantAI-dev/RantAI-LLMOps/releases/tag/v0.61.0 . Catatan rilis tanpa atribusi, memuat catatan lisensi non-komersial MMS dan dataset INDspeech. Workflow "Publish GHCR Image" (run 48783647270) sukses: `ghcr.io/rantai-dev/rantai-llmops-fe:v0.61.0` (digest `sha256:7709a82c…`; deployer memakai image yang sama dengan `Cmd` lain) |
| R2 | `rantai-deployer` lalu `rantai-frontend` di-swap ke v0.61.0; rollback `rantai-deployer-v0.60.2` dan `rantai-frontend-v0.60.2` (berhenti) disimpan. Tidak ada env baru yang wajib (semua env TTS punya bawaan; app menemukan `rantai-tts` di `http://tts:8300/v1` lewat deployer). `/login` 200 dalam 3 dtk, tanpa login `speak` 401, `/api/speech/engines` asr tersedia (`whisper-small-id`), `/api/serve/speech/asr` `ready`, `/api/serve/speech/tts` `configured:true` phase `idle`, `capacity.speech[]` punya `asr` dan `tts`, `engines[]` 4 id |
| R3 | `rantai-gateway:v0.61.0` dibangun dari `git archive HEAD` (`gateway.py` sha256 `091302a6…`, 52 tes gateway hijau). `rantai-gateway-speech` dibuat ulang dengan kunci dan batas 256 MiB yang sama, `GATEWAY_POST_PATHS=/v1/audio/transcriptions,/v1/audio/speech`, `GATEWAY_ROUTES=/v1/audio/speech=http://tts:8300`, `GATEWAY_ALLOWED_MODELS=whisper-small-id,mms-tts-ind,mms-tts-ind-ft`. Kontainer lama = `rantai-gateway-speech-v0.60.2` (berhenti). Uji: ASR lewat gateway 200 (teks benar), `POST /v1/audio/speech` 200 `audio/wav` 16 kHz mono (1,2 s sampai 1,6 s), tanpa kunci 401, kunci salah 401, model `nope` 403 `model_not_allowed`, `response_format` `mp3` 400 `unsupported_format`, `/v1/models` = `whisper-small-id`, `mms-tts-ind`, `mms-tts-ind-ft` (tanpa kunci 401). Gateway hanya meneruskan `Content-Type` (header `X-Audio-Seconds` dan sejenisnya tidak ikut). Satu catatan lama tetap: klien `urllib` melihat `BrokenPipeError`, bukan 401, untuk unggahan multipart dengan kunci salah (curl menerima 401) |

Rollback app: hentikan dan hapus frontend/deployer baru, rename `*-v0.60.2` ke nama asli, start. `rantai-asr` dan
`rantai-tts` tidak tersentuh oleh rollback. Rollback gateway: rename `rantai-gateway-speech-v0.60.2` kembali.

---

## 7. Uji box untuk Haiku (setelah R2/R3, setiap langkah berat dengan izin pengguna)

Aturan: catat waktu, `memory.availableBytes` dan disk dari `/api/serve/capacity` sebelum/sesudah setiap langkah berat;
**berhenti** bila `availableBytes` < 8 GiB + kebutuhan langkah. Jangan sentuh kontainer tim lain. `rantai-asr`/`rantai-tts`
hanya lewat API app. Screenshot dengan Playwright (pola `scratchpad/speechtest2/ui_*.mjs`), simpan di
`scratchpad/ttstest/`. Kunci gateway hanya lewat `$(cat <keyfile>)`.

| § | Langkah | Lulus bila | Screenshot |
|---|---|---|---|
| 1 | Smoke: `GET /api/speech/engines`, `/api/serve/speech/tts`, `/api/serve/capacity` | `tts.configured true`; capacity `speech[]` punya `asr` dan `tts` (tts `running:false`); `engines[]` 4 id | — |
| 2 | T1: buka Fine-tune → job `s0-tts-smoke-orpheus-4` (`ecc5e62c`) | Empat pemutar Before/After tampil dan berbunyi (durasi > 0 lewat `audio.duration`) | `t1-samples.png` |
| 3 | **IZIN-T3** Deploy base: Deploy → Speech → Text to speech → Hugging Face `facebook/mms-tts-ind`, nama `mms-tts-ind`, CPU | Ready ≤ 5 menit; `warmupMs` ada; capacity `tts.memoryBytes` < 2,5 GiB | `deploy-tts-ready.png` |
| 4 | Playground → Speech → Speak: "Selamat pagi, hari ini cuaca cerah dan saya akan pergi ke pasar." (seed 0) lalu kalimat dengan angka "Harganya 25 ribu rupiah." | Audio berbunyi, RTF < 0,5, `droppedChars` 0; angka diucapkan sebagai kata. **Check with speech recognition** → CER < 15% untuk kalimat pertama | `playground-speak.png`, `playground-check.png` |
| 5 | Penolakan lewat API: input kosong (400), 1001 karakter (413), model `nope` (400), `speed` 3 (400), tanpa login (401) | Semua sesuai | — |
| 6 | Kunci gateway TTS: `curl -s -X POST http://10.17.254.27:11442/v1/audio/speech -H "Authorization: Bearer $(cat <keyfile>)" -H 'Content-Type: application/json' -d '{"model":"mms-tts-ind","input":"Halo dari gateway."}' -o gw.wav`, tanpa kunci, model `nope`, `GET /v1/models` | 200 dan `gw.wav` WAV 16 kHz yang valid; 401; 403; `/v1/models` berisi `whisper-small-id` dan `mms-tts-ind`. ASR lewat gateway tetap 200 (G3a) | — |
| 7 | Eval: Evaluate → Advanced → Speech (TTS): unggah `fleurs-id-tts-20.jsonl` (set `tts-mini`) dan `fleurs-id-tts-100.jsonl` (set `tts-100`). **IZIN-T7** Run `mms-tts-ind` di `tts-100`, juri `whisper-small-id` | Done; 0 error (atau ≤ 2 dengan pesan jelas); catat CER, WER, median sintesis, RTF, flag. Harapan kasar CER < 15% **[bukan gerbang]** | `tts-eval-base.png` |
| 8 | Unggah dataset latih: Datasets → Add → Speech, purpose Text-to-speech, `indspeech-tts-150.zip` (dan `-smoke`) | Lolos review, pemutar berbunyi, 150 + 20 baris | `dataset-tts.png` |
| 9 | **IZIN-T9** Smoke training: Fine-tune → Text to speech, base `facebook/mms-tts-ind`, dataset smoke, `max_steps` 20 | COMPLETE; log memuat "TTS samples before", "Model saved", penanda dengan `kind tts`. Catat menit dan `gpu peak` | `ft-smoke.png` |
| 10 | **IZIN-T10** Training demo: dataset `indspeech-tts-150`, parameter bawaan | COMPLETE ≤ 45 menit; Before/After berbunyi di daftar job (T1 untuk trainer baru) | `ft-demo-samples.png` |
| 11 | **IZIN-T11** Deploy dua model: Switch model → `mms-tts-ind` (HF) + fine-tune job §10 sebagai `mms-tts-ind-ft` | Ready; `/v1/models` berisi keduanya; Registry `/models` punya baris **Text-to-Speech** untuk fine-tune (Running, tanpa Hapus) | `deploy-tts-two.png`, `registry-tts.png` |
| 12 | **IZIN-T12** Eval fine-tune di `tts-100` (juri sama, seed sama), lalu Compare dengan §7 | Done. Laporkan Δ CER dengan interval dan verdict **apa adanya** (adaptasi suara tidak dijamin menurunkan CER; `no clear difference` bukan kegagalan). Gerbang: CER fine-tune tidak lebih buruk dari base lebih dari 5 poin absolut dan flag `silent` = 0 | `tts-compare.png` |
| 13 | MOS-lite: beri rating 10 kasus pertama di kedua run (penguji manusia **atau** dilewati; Haiku hanya memastikan rating tersimpan dan `mosLite.n` = 10) | `PATCH` 200, laporan berubah | — |
| 14 | Playwright `tests/speech.spec.ts` + `tests/ui.spec.ts` + `tests/api-surface.spec.ts` | Semua lulus | — |
| 15 | Keadaan akhir (tanya pengguna): `rantai-tts` dibiarkan jalan dengan dua model, atau Stop dari UI | Sesuai pilihan; `availableBytes` kembali ± awal bila stop | — |

Laporan Haiku: tabel § (OK/GAGAL, angka, waktu), CER/WER base vs fine-tune dengan interval, RTF, memori `rantai-tts`,
semua penyimpangan, dan entri `AI_KNOWLEDGE_LOG.md`.

---

### 7.1 Hasil uji box (11 Des 2026, eksekutor rilis/box; angka asli, bukan target)

Langkah §7 yang dijalankan lewat API (bukan Playwright/UI): 1, 3 (deploy), 4 (speak + cek Whisper), 5, 6, 7, 8, 9, 10, 11, 12. **Tidak dijalankan:** 2 (T1 pemutar job Orpheus), 13 (MOS-lite), 14 (Playwright), screenshot. Cakupan uji Haiku: lihat laporan akhir eksekutor.

| § | Hasil |
|---|---|
| 3 | Deploy base lewat `/api/serve/speech/tts` (HF `facebook/mms-tts-ind`, nama `mms-tts-ind`, CPU): **ready dalam 10 dtk** (model sudah di cache dari probe), `warmupMs` 497, `capacity.tts.memoryBytes` 0,51 GiB (batas 4 GiB). Dua model sekaligus (base + fine-tune): ready 31 dtk, `warmupMs` 724, memori 1,17 GiB |
| 4 | `/api/speech/speak` seed 0: kalimat pasar 6,32 dtk audio, sintesis 1,63 dtk (RTF **0,26**), kalimat angka 3,14 dtk, 0,93 dtk (RTF 0,30), `droppedChars` 0, hasil identik antar panggilan. Cek Whisper: "Selamat Padi hari ini, cuaca cerah, dan saya akan pergi ke pasa." (CER sekitar 5%); "Harganya 25 ribu rupiah." terbaca "Kalganya 25.000 lupiah." (angka diucapkan sebagai kata, tetapi "Harganya"/"rupiah" kurang jelas pada base) |
| 5 | Kosong 400, 1001 karakter 413, model `nope` 400, `speed` 3 400, tanpa login 401 |
| 8 | Dataset diunggah lewat `/api/datasets/speech/{init,files,complete}` (purpose `tts`, 24 kHz): `indspeech-tts-smoke` (40 + 8 baris, 181 dtk) dan `indspeech-tts-150` (150 + 20 baris, 627 dtk), semua valid |
| 9 | **Smoke** (20 langkah): job `388bf74d` GAGAL saat membangun venv job (uv: network timeout mengunduh `scipy` untuk `transformerlab-api[nvidia]`; cache uv sudah dikosongkan B3 sehingga semua paket diunduh ulang) = masalah jaringan, bukan kode. Diulang tanpa perubahan: job **`0f4a6ec8`** COMPLETE, **1:01**, mel 0,736 → 0,642, held-out mel 0,781 → 0,644, `gpu peak` 6,58 GiB, `MemAvailable` host 21,4 → 11,5 GiB, 4 sampel Before/After terdaftar di artifacts. Build Cython `monotonic_align` **gagal** di Python 3.11 (error Cython 3 `noexcept` pada `maximum_path_each`), jatuh ke numpy seperti dirancang (±0,9 dtk/langkah) |
| 10 | **Demo** (150 klip, bawaan 200 epoch = 2000 langkah, batch 16): job **`95322c02`** COMPLETE, pelatihan **21,9 mnt** (job 22 mnt 13 dtk menurut trainer), mel held-out 0,741 → **0,516**, kl 13,30 → 1,98, `gpu peak` 6,57 GiB, `MemAvailable` host turun ke 10,7 GiB (di atas batas 8 GiB), 4 sampel Before/After. Model `.../95322c02-…_vits_tts_model`, marker `kind tts` lolos `check_saved` |
| 11 | Deploy base + fine-tune (`mms-tts-ind`, `mms-tts-ind-ft`): ready 31 dtk. `/v1/models` gateway berisi ketiganya (ASR + dua TTS); `mms-tts-ind-ft` lewat gateway 200 dan Whisper membaca "Selamat pagi apa kabar hari ini." |
| 7 dan 12 | Eval `tts-100` (100 kalimat FLEURS id test, tanpa digit), juri `whisper-small-id`, seed 0, 2 pekerja, 0 galat di kedua run (table di bawah) |

| Metrik (tts-100, juri `whisper-small-id`) | Base `mms-tts-ind` (run `6f8b36d2`) | Fine-tune `mms-tts-ind-ft` (run `4aa8089d`, job `95322c02`) |
|---|---|---|
| CER | **4,88%** | **10,19%** |
| WER | 19,63% | 35,79% |
| Sub / del / ins (karakter) | 314 / 31 / 23 | 588 / 49 / 34 |
| Audio total | 1011 dtk | 835 dtk (bicara lebih cepat: median 15,9 vs 13,2 karakter/dtk) |
| Sintesis median / p90 (HTTP, 2 pekerja) | 4,74 dtk / 6,16 dtk | 4,05 dtk / 5,19 dtk |
| RTF (eval) | 0,48 | 0,49 |
| RTF satu permintaan (header server) | 0,26 sampai 0,30 | tidak diukur terpisah |
| Flag silent / clipped / too_short / too_long | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |
| RMS median, puncak maksimum | 0,142, 0,884 | 0,058, 0,435 (lebih pelan) |

**Compare (base lalu fine-tune, set dan juri sama): Δ CER = +5,31 poin (+0,0531), interval 95% [+4,50; +6,15], Δ WER = +16,2 poin. Lebih baik 11, lebih buruk 87, sama 2. Verdict: `worse`** (seluruh interval di atas 0).

Gerbang §7 langkah 12: flag `silent` = 0 **lulus**; "CER fine-tune tidak lebih buruk dari base lebih dari 5 poin absolut" **gagal tipis** (+5,31 poin). Dilaporkan apa adanya. Bacaan teknis (belum diuji lebih jauh): pelatihan menurunkan loss held-out dengan jelas (mel 0,741 → 0,516), jadi suara/irama penutur INDspeech (cepat, rms rendah) dipelajari, tetapi pengucapan makin kabur untuk juri (kata asing dan nama makin jauh: "Kyle Smith" untuk "Aerosmith"), pola khas overfit pada ±9 menit satu penutur dengan 200 epoch dan lr 2e-5. Yang layak dicoba berikutnya: epoch 30 sampai 60 (atau `max_steps` 300 sampai 600), set 300 klip, dan eval ulang dengan CER yang sama. Pembelajaran ambang flag: tidak ada flag pada 200 kasus, jadi `TTS_THRESHOLDS` tidak perlu diubah. MOS-lite tidak dikerjakan (tanpa penguji manusia).

Keadaan akhir: `rantai-tts` dibiarkan jalan dengan dua model (1,17 GiB), `MemAvailable` ±21,7 GiB.

---

## 8. Ringkasan izin yang dibutuhkan

| IZIN | Aksi | Dampak |
|---|---|---|
| A1–A5 | Hapus kandidat bersih-bersih tingkat A (masing-masing) | Disk ±134 GiB; tanpa downtime |
| B1–B4 | Kandidat tingkat B (masing-masing, opsional) | Disk ±49 GiB; B3 menulis di kontainer produksi |
| 01 | Kontainer probe `tts-p0-probe` (CPU, unduh ±150 MB ke HF cache) | ±2 GiB RAM beberapa menit |
| G1, G2 | Build image gateway + buat `rantai-gateway-speech` (port 11442, kunci baru) | Port baru terbuka di jaringan VPN |
| R2, R3 | Swap frontend + deployer ke v0.61.0; rebuild/recreate gateway suara | ±1 menit app tidak tersedia |
| T3, T11 | Deploy `rantai-tts` (base; lalu base + fine-tune) | ±2–4 GiB RAM, 4 core CPU |
| T7, T12 | Run eval TTS (memakai `rantai-asr` sebagai juri) | Beban ASR ±5 menit |
| T9, T10 | Training TTS smoke + demo | GPU ±20–45 menit; cek `availableBytes` ≥ 8 + 10 GiB dulu |

---

## 9. Risiko dan cadangan

| # | Risiko | Dampak | Mitigasi / cadangan |
|---|---|---|---|
| R1 | `VitsModel` di Transformers 5.6 (image vLLM) gagal atau butuh paket tambahan | T3 tertahan | Fase 0.4 sebelum menulis T3. Cadangan: entrypoint memasang paket yang kurang dengan pola `ASR_ENTRYPOINT` (`python3 -c "import X" || pip install -q X`); cadangan kedua: `TTS_IMAGE=python:3.12-slim` + `pip install torch` CPU aarch64 + `transformers==5.6.0` saat start pertama (lebih lambat, butuh internet) |
| R2 | Kode latih VITS upstream tidak jalan di Transformers 5.17 | T2 tertahan | K3: pin 4.57.3 di venv trainer (terbukti di box). Model keluaran diuji dimuat di 5.6 pada T2.0 |
| R3 | Build Cython `monotonic_align` gagal di venv job | Training lambat | Fallback otomatis ke alignment PyTorch (log jelas). `gcc` ada di `rantai-backend` (diukur) |
| R4 | Unduh `D_100000.pth` gagal/besar | Training gagal di awal | Cache di `$HOME/.cache/rantai/`; ukuran dicek di Fase 0.4 tanpa unduh; pesan galat menyebut repo dan berkasnya |
| R5 | Lisensi NC tidak cocok untuk penggunaan yang dimaksud | Fitur tidak bisa dipakai komersial | K9: pengguna memutuskan sebelum T2. Cadangan SpeechT5 (MIT) + rekaman sendiri, rencana terpisah |
| R6 | Dataset `indspeech_news_tts` tidak tersedia/berformat skrip/multi-penutur | Demo training tertunda | T2.0 memverifikasi di lokal; cadangan rekaman sendiri 100–150 kalimat (`--print-script`) |
| R7 | Juri ASR bias (Whisper fine-tune FLEURS) atau gagal pada suara sintetis | CER menyesatkan | Juri dicatat di run, compare hanya juri sama; set teks FLEURS test tidak pernah dilatih; UI menjelaskan batas metrik. Opsional: ulangi eval dengan juri base `whisper-small` |
| R8 | CPU sintesis lambat atau mengganggu Peregrine/kontainer lain | Latensi tinggi | `NanoCpus` 4 core, `TTS_THREADS` 4, batas 1000 karakter, eval 2 worker. Bila RTF > 1: `device:"cuda"` (opsi lanjut) |
| R9 | Training TTS + layanan lain memicu OOM (pengalaman Orpheus 26 Sep) | Job "Killed" | Model 36M jauh lebih kecil dari Orpheus 3B; tetap cek `availableBytes` ≥ 18 GiB sebelum T9/T10; batch 16 bisa diturunkan |
| R10 | Disk penuh saat unduh/latih | Gagal di tengah | Bersih-bersih A1–A3 dulu; guardrail deploy 20 GiB; trainer cek ruang kosong ≥ 5 GiB di awal |
| R11 | Normalisasi angka salah ("2.500" ribuan vs desimal) | Ucapan aneh | Fixture bersama dengan kasus titik ribuan dan koma desimal Indonesia; set eval demo tanpa digit |
| R12 | Gateway meneruskan audio ke log isi | Privasi/ukuran log | Tes `test_binary_reply_is_not_in_the_body_log`; multipart sudah aman sejak S7 |
| R13 | Hapus `venv`/`.nv` saat ada job baru mulai | Job gagal | Cek 0.2 sesaat sebelum menghapus; hapus hanya run berstatus final |

---

## 10. Aturan untuk eksekutor

- Commit dengan `git -c user.name="Idham Multazam" -c user.email="idhammultazam7@gmail.com" commit …`, **tanpa**
  `Co-Authored-By` dan tanpa atribusi Claude di commit, tag, dan catatan rilis. Push hanya ke `origin`
  (`RantAI-dev/RantAI-LLMOps`), jangan ke `nafsaql`.
- Jangan sentuh box (Portainer, deployer, kontainer apa pun). Fase 0, G, R, dan §7 dikerjakan peninjau/Haiku dengan izin.
- `backend/` (Transformer Lab) dan `docker/backend/export-server.py` tidak diubah.
- Jangan mencetak secret (token Portainer, `DEPLOYER_TOKEN`, `HF_TOKEN`, `APP_PASSWORD`, kunci gateway).
- Next.js 16: baca `node_modules/next/dist/docs/` sebelum menulis route (balasan biner, multipart).
- Ikuti pola: `guardApi`, `engineDeployerCall` + `DeployerPath`, `acquireEngineOp`/`releaseEngineOp`, `createJsonDirStore`,
  `locateTrainedSpeechModels`, tes di samping berkas. Tanpa dependensi npm baru. Python trainer: hanya paket di §4.1.
- Tulis berkas lewat editor, bukan heredoc. Validator diuji dengan kasus yang wajib ditolak.
- UI berbahasa Inggris tanpa jargon internal; tidak ada tombol/data palsu (kartu TTS hanya bila deployer dikonfigurasi).
- Bila asumsi di sini salah ([verifikasi], nama fungsi, bentuk respons), ikuti kenyataan, catat di log, laporkan di akhir.
- Entri `AI_KNOWLEDGE_LOG.md` per tahap (append-only, UTC+7): tugas, tindakan, berkas, hasil, langkah berikut.
