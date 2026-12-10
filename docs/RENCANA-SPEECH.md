# Rencana — Speech: ASR dulu, lalu TTS

Ditulis 9 Desember 2026 dari pembacaan kode di `main` (commit `e952518`) dan catatan box di
`AI_KNOWLEDGE_LOG.md`. Brief singkatnya ada di `docs/ROADMAP.md` → "3. Speech — ASR lalu TTS". Dokumen
ini versi rincinya. Polanya meniru VLM (`docs/RENCANA-VLM.md`): dataset → trainer → serving → eval →
Playground → gateway.

Eksekutor: Claude Sonnet (tanpa konteks lain selain dokumen ini dan repo). Penguji di box: Claude Haiku.
Peninjau: Claude Opus + pengguna. Hal yang belum dipastikan ditandai **[verifikasi]**. Eksekutor wajib
memeriksanya di source atau dokumentasi versi yang dipakai, bukan menebak.

**Urutan prioritas.** ASR (suara → teks) adalah **MVP** karena bisa dinilai otomatis (WER/CER). TTS
(teks → suara) menyusul. Tahap TTS pertama (T1) murah, sisanya **nanti**.

---

## 0. Kondisi hari ini (sudah dicek di kode)

| Bagian | Fakta | Lokasi |
|---|---|---|
| Pekerjaan audio di git | **Tidak ada branch atau tag audio/ASR/speech.** `git branch -a`: hanya `feat/*`, `duo-*`, `docs/*`, `fix/*`, `record-vllm4b-serving-config`. `git log --all` yang menyebut audio hanya commit TTS di `main`: `724befe` (metode TTS), `fca5678`, `659dd04`, `1908325`, `c29b723` (perbaikan dependensi TTS). Tidak ada stash. | — |
| Container `rantai-frontend-rc` (image `rc-audio2`) | **Sumbernya tidak ada di git.** Satu-satunya jejak: `AI_KNOWLEDGE_LOG.md` baris ±8668 ("Kept … the running rantai-frontend-rc (rc-audio2)"), tanpa penjelasan isinya. Kemungkinan build lokal dari kode yang belum di-commit. **Jangan dianggap fondasi.** Fase 0.1 memeriksanya baca-saja. Bila ternyata berisi kode berguna, yang dipakai adalah kodenya (setelah dipulihkan ke git), bukan image-nya. | — |
| Metode fine-tune TTS | Sudah ada. Trainer galeri upstream `unsloth-text-to-speech-train` dijalankan apa adanya (bukan fork). Base default `unsloth/orpheus-3b-0.1-ft` (`OrpheusForConditionalGeneration`), alternatif `unsloth/csm-1b`. Setup `unsloth==2026.3.3 unsloth-zoo==2026.3.1 snac librosa soundfile datasets==3.6.0 torch==2.10.0`. `datasets` **sengaja 3.6.0**: versi 4.x men-decode Audio lewat `torchcodec`, yang rusak di aarch64+torch 2.10. | `src/lib/finetune.ts:96-127`, `:969-1000` |
| Trainer TTS upstream | Hanya menerima **id dataset HF** (`load_dataset(name)["train"]`), dengan kolom audio + teks dan resample ke 24 kHz. Menyimpan **adapter LoRA** (`model.save_pretrained`, tanpa merge) sebagai `unsloth_trained_model`. Menyimpan artifact WAV `sample_<label>_before_training.wav` / `…_after_training.wav` (kalimat contoh bahasa Inggris + satu baris dataset). | `backend/transformerlab/galleries/examples/unsloth-text-to-speech-train/train.py:486-560, 640-780` |
| Bukti TTS di box | 26 Sep 2026: job TTS **COMPLETE** dalam 4m22s, tapi hanya setelah vLLM dihentikan (OOM-killer sistem saat vLLM hidup; RAM tersisa 28 GB, swap penuh). Belum ada serving, pemutar, maupun eval TTS. Job TTS diberi `kind: "tts"` (tanpa "Run on CPU", API 422). | `AI_KNOWLEDGE_LOG.md` ±5583-5660, ±8448; `isTtsJob` `finetune.ts:1076` |
| ASR | **Belum ada sama sekali.** Galeri TL tidak punya trainer Whisper/ASR. Yang ada hanya `inference-mlx-audio-tts`, `inference-unsloth-tts` (Gradio + ngrok, tidak relevan) dan helper `process_audio_dataset` → `/v1/audio/speech` di `backend/transformerlab/shared/batched_requests.py:152`. | `backend/transformerlab/galleries/examples/` |
| Pratinjau dataset audio di TL | Backend TL sudah meng-serialize kolom Audio HF menjadi `{"audio_data_url": "data:audio/wav;base64,…", sampling_rate, path}` saat pratinjau. | `backend/transformerlab/routers/data.py:215-275` |
| Artifact job TL | `GET /experiment/{exp}/jobs/{job_id}/artifacts` (daftar) dan `GET …/jobs/{job_id}/artifact/{filename}?task=view` (isi berkas). | `backend/transformerlab/routers/experiment/jobs.py:1500-1590` |
| Pola trainer milik sendiri | `trainers/unsloth-vision-train/`: `task.yaml`, `train.py` (lab SDK, gagal = exit≠0), helper murni (`vlm_schema.py`, `vlm_data.py`, `vlm_train_utils.py`) yang dites tanpa GPU, subtype job `VISION`, override branch `VISION_TRAINER_BRANCH`. Stack yang terbukti di GB10: torch 2.10.0+cu130, transformers 5.17.0, peft 0.21.2, accelerate 1.15.0. **TL meng-clone branch default** (`main`). | `trainers/unsloth-vision-train/*`, `trainers/README.md`, `finetune.ts:160-182, 945-967` |
| Metode fine-tune di-hardcode | Empat tempat: tipe `method` (`finetune.ts:713`), cabang `submitFinetune` (`:846+`), `METHODS` (`src/app/api/finetune/submit/route.ts:37`), `type Method` (`src/modules/finetune/components/finetune-form.tsx:15`). `TrainingJob.kind` = `"decision" \| "vision" \| "tts"` (`finetune.ts:208`). | — |
| Serving GPU | Deployer (`rantai-deployer`, satu-satunya yang punya Docker socket) membuat `rantai-vllm-managed` / `rantai-sglang-managed` dengan image `vllm/vllm-openai:cu130-nightly` / `lmsysorg/sglang:v0.5.23-cu130`. Entrypoint shell string, env sebagai parameter, volume HF cache + TL data (`/root/.transformerlab:ro`), rollback ke `<nama>-prev`, health `/v1/models`, mutex `acquireEngineOp`, guardrail RAM 8 GiB + disk. | `src/lib/serve-gpu-deployer.ts`, `src/lib/serve-vllm-container.ts:27-40`, `src/lib/engine-deployer.ts` |
| Frontend ↔ deployer | Frontend **tidak punya Docker socket**. Lewat `engineDeployerCall(path, body)` dengan union tertutup `DeployerPath`. Server deployer: `src/deployer/server.ts` (tabel `if (req.method === … && path === …)`), di-bundle dengan `npm run build:deployer` ke `deployer/deployer.cjs` (ikut di-commit). | `src/lib/deployer-client.ts`, `src/deployer/server.ts:88-125` |
| Registry engine chat | `ENGINE_IDS = ["ollama","vllm","sglang","peregrine"]`, semuanya engine **chat**. Playground, Eval, metrics, dan LoRA membaca katalog ini. **ASR tidak boleh dimasukkan ke sini** karena akan muncul di semua daftar model chat. | `src/lib/engine-catalog.ts` |
| Gateway | `docker/backend/gateway.py` (stdlib). Hanya `POST /v1/chat/completions, /v1/completions, /v1/embeddings` plus jalur tambahan lewat `GATEWAY_POST_PATHS` (hanya `/v1/...`). Nama model dibaca dari **body JSON**: body multipart → `model=""` → 403 bila allowlist terisi. `MAX_BODY` 32 MB. Image ringan `docker/gateway/Dockerfile` (python:3.12-slim) dipakai oleh `rantai-gateway-decision`/`-sglang`. Port host terpakai: 11435, 11436, 11439, 11440, 11441. | `docker/backend/gateway.py:75-95, 676-715`, `docker-compose.portainer.yml:285-545` |
| Eval VLM (pola yang ditiru) | Set uji dari ZIP yang dibuka di server dan dianggap bermusuhan (`vlm-eval-set-store.ts`), runner terlepas dengan 2 worker ke engine yang dilayani (`vlm-eval-runner.ts`), store satu berkas per run (`vlm-eval-store.ts`), skor murni (`vlm-eval.ts`, termasuk `levenshtein` per code point dan CER), interval di `eval-stats.ts`. UI: Evals → Advanced → "Vision model". | `src/lib/vlm-eval*.ts`, `src/modules/evals/components/vlm-eval.tsx`, `evals-page.tsx:38-39` |
| Dataset bergambar (pola yang ditiru) | Browser membuka ZIP (`fflate`, `src/modules/datasets/lib/vision-zip.ts`), validasi, lalu unggah bertahap ≤ 20 MB per batch lewat BFF ke `/data/fileupload?relpath=` TL (`src/lib/vision-dataset.ts`, routes `src/app/api/datasets/vision/**`). Dialog: `Kind = "text" \| "decision" \| "vision"` (`add-dataset-dialog.tsx:33`). | — |
| Playground | `src/app/(app)/playground/page.tsx` hanya me-render `<ChatPlayground />`. Tidak ada kode mikrofon/audio di `src/` (grep `MediaRecorder`, `getUserMedia`, `audio/` kosong). Tab URL: `useUrlTab` di `src/components/ui/segmented-tabs.tsx:57`. | — |
| Header keamanan | `Permissions-Policy: camera=(), microphone=(), geolocation=()` → **mikrofon diblokir**. CSP `default-src 'self'` tanpa `media-src` → `<audio src="blob:…">` dan `data:audio` **diblokir**. | `next.config.ts:26-43` |
| Model Registry | `MODEL_TASKS = ["Text Generation","Chat","Embedding","Reranker","Vision-Language"]`; `task: m.vision ? "Vision-Language" : "Chat"`. | `src/modules/model-registry/types.ts:10`, `lib/from-tl.ts:61` |
| Kemampuan model | `model-capabilities.ts` hanya mengenal `vision` (dari config/arsitektur/pipeline_tag/Ollama/nama). | `src/lib/model-capabilities.ts` |
| `feature-status.ts` | **Sudah tidak ada** (lihat ROADMAP). Tidak ada penanda status fitur yang perlu diubah. | — |
| Box | GB10 aarch64, CUDA 13, ±121–128 GB unified memory **dipakai bersama tim lain** (socratic-v5, ugm-kb-*, rantai-agents-tei-*, ollama). `MemAvailable` biasanya ±30 GiB, swap sering penuh. CUDA OOM sporadis pernah terjadi bahkan untuk model 0,5B saat `MemFree` ±9 GB. Sisakan **≥ 8 GiB**. Akses hanya lewat Portainer, dan setiap aksi butuh izin pengguna. | `AI_KNOWLEDGE_LOG.md` ±8518-8542, ±8640 |
| Toolchain lokal | Node lokal v18 terlalu tua. Butuh Node ≥ 20 (lihat §5). Tes: vitest (`npm test`), pytest per trainer, gateway `docker/backend/test_gateway*.py`, e2e `scripts/e2e.js` (dijalankan dari dalam container frontend), Playwright `tests/*.spec.ts`. | `package.json` |

**Konsekuensi desain.**
- Semua yang menyentuh Docker (menjalankan Whisper/TTS) lewat deployer.
- Frontend memanggil server suara lewat HTTP ke alias jaringan (`asr`, `tts`), sama seperti memanggil engine chat.
- Audio dinormalkan di **browser**: frontend tidak punya ffmpeg, dan trainer harus bebas `torchcodec`.

---

## 1. Lingkup

**Masuk — MVP ASR (wajib, tahap S1–S9):**
1. **Dataset audio**: ZIP `{train.jsonl, eval.jsonl?, audio/…}`, dinormalkan di browser ke WAV PCM16 mono 16 kHz. Ada laporan klip rusak, terlalu pendek, dan terlalu panjang, plus pemutar di detail dataset. Dataset HF dengan kolom Audio dipakai langsung oleh trainer lewat id-nya.
2. **Trainer ASR** `trainers/whisper-asr-train/`: Whisper + LoRA (atau full fine-tune) dengan Transformers + PEFT, di-*merge*, lalu disimpan sebagai model utuh yang siap dilayani vLLM. WER sebelum/sesudah dicatat sebagai artifact.
3. **Serving ASR**: container `rantai-asr` (vLLM, `vllm serve <whisper>`) dibuat deployer, endpoint OpenAI `/v1/audio/transcriptions`, bisa base HF maupun hasil fine-tune.
4. **Playground → tab Speech**: rekam mikrofon atau unggah berkas → transkrip, dengan durasi, latensi, dan RTF.
5. **Eval ASR**: set uji audio, WER/CER korpus beserta rincian S/D/I, perbandingan base vs fine-tune dengan interval bootstrap berpasangan, dan tabel kasus dengan pemutar.
6. **Gateway ASR** (akhir MVP, boleh ditunda): `rantai-gateway-speech` meneruskan multipart `/v1/audio/transcriptions` dengan API key + allowlist.
7. **Registry/kemampuan**: task "Speech Recognition"/"Text-to-Speech", job kind `asr`, model suara tidak muncul di pemilih chat.

**Masuk — TTS (bertahap):**
- **T1 (MVP-TTS, murah):** pemutar sampel WAV "sebelum/sesudah" dari job TTS yang sudah ada.
- **T2 (nanti):** fork trainer TTS ke `trainers/unsloth-tts-train/` agar menerima dataset ZIP sendiri (24 kHz), gagal = exit≠0, dan menyimpan penanda `rantai_speech.json`.
- **T3 (nanti):** serving TTS `/v1/audio/speech` (server kecil Python: Orpheus + adapter LoRA + dekoder SNAC), panel TTS di Playground.
- **T4 (nanti):** eval TTS = CER round-trip lewat ASR + penilaian dengar manual 1–5 (MOS-lite).

**Tidak masuk (alasan dicatat):**
- **Ollama, Peregrine, SGLang untuk audio**: tidak melayani Whisper/`/v1/audio/*`. ASR di CPU (whisper.cpp/faster-whisper) baru dipertimbangkan nanti. CTranslate2 tidak punya wheel CUDA aarch64, jadi faster-whisper di box hanya bisa CPU.
- Streaming/real-time (WebSocket), diarization, terjemahan (`/v1/audio/translations`), timestamp/subtitle (srt/vtt), audio > 10 menit per permintaan.
- Voice cloning zero-shot dari audio referensi saat inferensi; klaim kualitas TTS bahasa Indonesia (butuh rekaman satu pembicara milik sendiri ≥ 30–60 menit, yang tidak tersedia).
- Export GGUF Whisper/Orpheus; LoRA Whisper yang dilayani tanpa merge.
- Impor dataset audio HF ke workspace lewat UI (trainer membaca id HF langsung); otomatisasi Common Voice (lihat §2.10).
- UI pengelolaan API key gateway suara (MVP pakai env, seperti `rantai-gateway-decision`).
- Menyimpan audio Playground. Audio pengguna **tidak** disimpan, dan trace hanya berisi metadata.
- Studi MOS berskala, alat rekam dataset.

**Ukuran selesai MVP (dicek di box, dicatat di `docs/UJI-END-TO-END.md` oleh peninjau):**
1. ZIP `fleurs-id-train.zip` lolos unggah. ZIP dengan satu klip rusak dan satu klip 45 detik → keduanya dilaporkan dengan alasan, dan unggah diblok bila > 2% baris tidak valid.
2. Fine-tune Whisper-small di dataset itu selesai (COMPLETE). Model merge tersimpan beserta `rantai_speech.json`, dan WER sesudah < sebelum di artifact `asr_eval.json`.
3. Deploy → Speech: base `openai/whisper-small` lalu model fine-tune dilayani. `/v1/models` menampilkan nama layanan.
4. Playground → Speech: unggah/rekam klip Indonesia → transkrip masuk akal (dinilai manusia).
5. Evals → Speech (ASR): di `fleurs-id-test` (300 ujaran, tidak pernah dilatih), **WER fine-tune < WER base dan interval 95% ΔWER seluruhnya < 0**.
6. (Bila S7 dikerjakan) `curl` ke gateway suara dengan key → 200; tanpa key → 401; model di luar allowlist → 403.
7. Semua tes lulus (`npx vitest run`, `npx tsc --noEmit`, pytest trainer, tes gateway, `next build`).

---

## 2. Desain

### 2.1 Keputusan

| # | Hal | Keputusan | Alasan |
|---|---|---|---|
| D1 | Engine ASR | **vLLM** (image yang sudah ada di box) menjalankan `vllm serve <whisper>` di container terpisah `rantai-asr`. **Rencana B** bila Fase 0.3 gagal: server kecil Python (Transformers `pipeline`) di image vLLM yang sama, dengan API yang sama persis. | Endpoint OpenAI `/v1/audio/transcriptions` resmi tanpa kode sendiri. Image cu130 sudah terbukti di GB10. faster-whisper tidak punya CUDA aarch64. Ollama/Peregrine/SGLang tidak mendukung. |
| D2 | Bentuk model ASR yang dilayani | Model **utuh hasil merge** (LoRA → `merge_and_unload`), bukan adapter | Dukungan LoRA Whisper di vLLM belum pasti **[verifikasi, info saja]**. Whisper-small ±0,5 GB dan turbo ±1,6 GB, jadi merge murah. Deploy cukup menunjuk folder. |
| D3 | Base ASR | Default `openai/whisper-small` (244M). Opsi `openai/whisper-large-v3-turbo` (809M) dan id HF lain yang arsitekturnya Whisper. | Small: base WER bahasa Indonesia cukup tinggi sehingga perbaikan terlihat, training menit-an, memori kecil. Turbo: kualitas produksi. |
| D4 | Trainer | **Transformers + PEFT** (tanpa Unsloth), `Trainer` biasa, `datasets==3.6.0`, decode lewat `soundfile`, resample lewat `soxr` | Lebih sedikit lapisan dependensi. Pelajaran TTS: enam lapis dependensi patah di aarch64, dan `torchcodec` harus dihindari. |
| D5 | Format dataset | ZIP: `train.jsonl` (+ `eval.jsonl` opsional), `audio/…`. Baris: `{"audio":"audio/x.wav","text":"…","speaker"?:"…","language"?:"id"}`. Manifest `speech.json` ditulis server saat selesai. | Sejajar dengan format VLM (D7 VLM). Satu berkas mudah diunggah. |
| D6 | Normalisasi audio | **Di browser**: `AudioContext.decodeAudioData` (wav/mp3/flac/ogg/m4a/webm) → mono → resample (`OfflineAudioContext`) → WAV PCM16. Target 16 kHz untuk ASR, 24 kHz untuk TTS. Server hanya menerima WAV PCM16 mono dengan rate itu (dicek `parseWav`). | Frontend dan trainer tidak butuh ffmpeg/torchcodec. vLLM tidak bisa men-decode webm/opus dari `MediaRecorder` **[verifikasi]**, jadi WAV aman untuk semua jalur. |
| D7 | Batas | Klip ASR 0,3–30 detik (satu jendela Whisper), teks ≤ 1000 karakter, label ≤ 440 token. Dataset ≤ 2 GB (sama dengan `DEFAULT_VISION_DATASET_MAX_BYTES`). Playground ≤ 25 MiB dan ≤ 600 detik. Set eval ≤ 1000 baris dan ≤ 300 MB. | Whisper berjendela 30 detik dengan panjang dekoder 448. vLLM membatasi berkas ±25 MB secara default **[verifikasi `VLLM_MAX_AUDIO_CLIP_FILESIZE_MB`]**. |
| D8 | Registry engine suara | **Terpisah** dari `engine-catalog.ts`: modul baru `src/lib/speech-engines.ts` dengan env `SPEECH_ASR_BASE_URL` / `SPEECH_TTS_BASE_URL`. Bila kosong tapi deployer dikonfigurasi, default `http://asr:8000/v1` / `http://tts:8300/v1`. | Engine chat tidak tercemar model ASR. Frontend tidak perlu di-recreate hanya untuk env. |
| D9 | Metrik | WER dan CER **korpus** (jumlah edit / jumlah kata/karakter rujukan), bukan rata-rata per ujaran. Normalisasi: NFKC, huruf kecil, semua selain huruf/angka → spasi, spasi dirapikan. Angka tidak diubah ke kata (batasan dicatat). Perbandingan: bootstrap berpasangan 1000 sampel, seed 3407. | Standar (jiwer/Whisper BasicTextNormalizer). Bisa dihitung ulang gratis. Satu fixture angka dipakai bersama TS dan Python supaya hasilnya identik. |
| D10 | Penanda model suara | Trainer menulis `rantai_speech.json` di folder model: `{kind:"asr"\|"tts", base, language, sample_rate, merged, …}`. Frontend mencari berkas itu lewat host-runner (pola `trained-adapters.ts`). | Satu sumber kebenaran untuk Deploy dan Registry, tanpa menebak dari nama. |
| D11 | Subtype job | `ASR` (konstanta `ASR_SUBTYPE`) | Jalur adapter teks (GGUF, attach LoRA, pemilih benchmark) tidak boleh melihatnya, sama seperti `VISION`. |
| D12 | Gateway | Instance kelima `gateway.py` (`rantai-gateway-speech`, profile `speech`, port 11442). `gateway.py` belajar membaca field `model` dari multipart. Jalur lewat `GATEWAY_POST_PATHS` yang sudah ada. | Pola yang sama dengan decision/sglang. Tidak menyentuh gateway yang sudah melayani produksi. |
| D13 | Serving TTS (T3) | Server Python kecil `docker/speech/tts_server.py` (stdlib `http.server`, torch + transformers + peft + snac) yang dijalankan deployer **di image vLLM yang sudah ada** (skrip lewat env, `pip install --no-deps snac` saat start). Base Orpheus bf16 + adapter LoRA langsung (tanpa merge). Dekoder SNAC di CPU. | Tidak perlu membangun dan menarik image CUDA aarch64 baru. Kecepatan `generate` Transformers cukup untuk demo. vLLM-backed TTS adalah optimasi nanti. |

### 2.2 Format dataset suara (D5)

```
my-asr-dataset.zip
├── train.jsonl        wajib
├── eval.jsonl         opsional (bila tidak ada: hold-out 10 %, seed 3407, minimal 20 baris)
└── audio/
    ├── 0001.wav       wav/mp3/flac/ogg/m4a/webm di ZIP asli; setelah normalisasi selalu .wav
    └── …
```

Baris JSONL:
```json
{"audio": "audio/0001.wav", "text": "Saya pergi ke pasar kemarin sore.", "speaker": "spk03", "language": "id"}
```

Aturan (`src/lib/speech-schema.ts` dan kembarannya `trainers/whisper-asr-train/speech_schema.py`; fixture bersama
`trainers/whisper-asr-train/fixtures/speech_cases.jsonl` dipakai tes TS **dan** pytest, meniru pola `decision-schema`):

| Aturan | Nilai |
|---|---|
| `audio` | string, diawali `audio/`, tanpa `..`, tanpa path absolut, ≤ 300 karakter, ekstensi `wav, mp3, flac, ogg, m4a, webm` (sebelum normalisasi) / `wav` (sesudah) |
| `text` | string tidak kosong setelah trim, ≤ 1000 karakter |
| `speaker`, `language` | opsional; `language` = `^[a-z]{2,3}$` |
| Kunci lain | diabaikan (tidak error) |
| Baris minimum | 20 (train), 5 (set eval) |
| Baris tidak valid | ≤ 2% (sama dengan `VLM_MAX_INVALID_FRACTION`); lebih dari itu → ditolak dengan daftar alasan |
| Durasi (setelah decode) | ASR: 0,3–30 dtk; TTS: 0,3–30 dtk |

Manifest yang ditulis server di root dataset saat `complete`:
```json
{"kind":"speech","purpose":"asr","sampleRate":16000,"rows":1000,"evalRows":100,"totalSeconds":12034.5,"createdAt":1765000000000}
```

### 2.3 Normalisasi audio di browser (D6)

- `src/lib/wav.ts` (murni, aman di server dan browser):
  - `parseWav(bytes: Uint8Array): WavInfo`, dengan `WavInfo = { format: "pcm16" | "float32"; channels: number; sampleRate: number; frames: number; durationSec: number; dataOffset: number; dataBytes: number }`. Melempar `WavError` bila bukan RIFF/WAVE, chunk `fmt `/`data` hilang, atau data terpotong. Melewati chunk lain (mis. `LIST`).
  - `encodeWavPcm16(samples: Float32Array, sampleRate: number): Uint8Array` (mono, nilai di-*clip* ke [-1, 1]).
  - `sniffAudioMime(bytes): "audio/wav" | "audio/mpeg" | "audio/flac" | "audio/ogg" | "audio/mp4" | "audio/webm" | null` dari magic bytes (`RIFF…WAVE`, `ID3`/`FF Fx`, `fLaC`, `OggS`, `ftyp`, `1A 45 DF A3`).
  - `resampleLinear(samples, fromRate, toRate): Float32Array` dan `downmix(channels: Float32Array[]): Float32Array`. Keduanya cadangan murni dan bisa dites.
- `src/lib/audio-browser.ts` (hanya browser; tanpa import node):
  - `decodeToMono(bytes, sampleRate)`: `new OfflineAudioContext(1, …)` + `decodeAudioData` lalu render (resample sekaligus downmix). Bila gagal, pakai `resampleLinear`.
  - `normalizeClip(bytes, targetRate) → { wav: Uint8Array; durationSec: number }`.
  - `recordMic({ maxSeconds })`: pembungkus `MediaRecorder` (start/stop/onTick).
- `src/modules/datasets/lib/speech-zip.ts`:
  - `normalizeSpeechZip(zip: Uint8Array, opts: { purpose: "asr" | "tts"; onProgress?(done, total) }) → Promise<SpeechZipResult>`, dengan `SpeechZipResult = { files: { relpath: string; bytes: Uint8Array }[]; trainJsonl: string; evalJsonl?: string; report: { rows; okRows; totalSeconds; problems: { line: number; audio?: string; why: string }[]; blocked: boolean; blockReason?: string } }`.
  - Memakai `listZip`/`extractZip` dari `vision-zip.ts`. Klip diproses satu per satu (memori kecil). Path ditulis ulang jadi `audio/<stem>.wav`; bila nama bentrok, tambahkan `-2`, `-3`.

### 2.4 Unggah dataset suara

Server (`src/lib/speech-dataset.ts`) memakai ulang fungsi `vision-dataset.ts` yang generik (init, abort,
destination, complete). Baca berkas itu dulu, dan **jangan mengubah perilaku vision**. Bila perlu, ekstrak
helper bersama dengan tes vision tetap hijau.

| Route (semua `guardApi`, `runtime = "nodejs"`) | Isi |
|---|---|
| `POST /api/datasets/speech/init` | `{ name, destination? }` → `{ id, ref }` |
| `POST /api/datasets/speech/[id]/files` | multipart, berkas bernama relpath `audio/*.wav`, batch ≤ 20 MB. Tiap berkas: `audioRelpathProblem`, `parseWav` (PCM16, mono, rate ∈ {16000, 24000}), ≤ 10 MB. Diteruskan ke TL `/data/fileupload?relpath=` seperti `uploadVisionImages`. → `{ stored, bytes }` |
| `POST /api/datasets/speech/[id]/complete` | `{ train, eval?, purpose, sampleRate }` → validasi JSONL (speech-schema), cek setiap `audio` sudah diunggah, tulis `speech.json`, daftarkan dataset → `{ id, rows, evalRows }` |
| `GET /api/datasets/speech/[id]/audio?path=audio/x.wav` | stream `audio/wav` untuk pratinjau (relpath divalidasi) |
| `DELETE /api/datasets/speech/[id]` | abort/hapus unggahan setengah jadi |

UI `add-dataset-dialog.tsx`:
- `Kind` ditambah `"speech"` (label "Speech (audio + text)").
- Pilihan **Purpose**: `Speech recognition (16 kHz)` / `Text-to-speech (24 kHz)`.
- Pemilih ZIP; progres "Converting audio 123 / 1000"; ringkasan (baris, jam audio, masalah per baris).
- Tombol Upload mati bila `blocked`.

Detail dataset (`dataset-detail-view.tsx`):
- Bila ada `speech.json`, tampilkan 50 baris pertama: `<audio controls preload="none">` + teks.
- Pratinjau generik: sel berbentuk objek dengan `audio_data_url` (dataset HF lewat TL) dirender sebagai `<audio>`.

`next.config.ts` (bersama tahap S5): CSP tambah `"media-src 'self' blob: data:"`; `Permissions-Policy` ubah
`microphone=()` → `microphone=(self)`.

### 2.5 Trainer ASR `trainers/whisper-asr-train/`

Berkas: `task.yaml`, `train.py`, `speech_schema.py`, `asr_data.py`, `asr_train_utils.py`,
`test_speech_schema.py`, `test_asr_data.py`, `test_asr_train_utils.py`, `fixtures/speech_cases.jsonl`,
`fixtures/wer_cases.json`. Helper **tidak** meng-import torch/transformers/datasets di level modul
(sama seperti `vlm_data.py`), jadi bisa dites tanpa GPU. Klip uji dibuat di tes dengan modul `wave` stdlib,
bukan berkas biner.

**Setup** (`ASR_SETUP` di `finetune.ts` = salinan `task.yaml`):
```
uv pip install --index-url https://download.pytorch.org/whl/cu130 --extra-index-url https://pypi.org/simple
  --index-strategy unsafe-best-match "torch==2.10.0+cu130"
&& uv pip install --index-strategy unsafe-best-match "transformers==5.17.0" "peft==0.21.2" "accelerate==1.15.0"
  "datasets==3.6.0" soundfile soxr huggingface-hub s3fs safetensors
```
**[verifikasi]**: `soxr` dan `soundfile` punya wheel aarch64 (soundfile membawa libsndfile ≥ 1.1 dengan MP3);
`WhisperForConditionalGeneration` dan `Trainer` ada di transformers 5.17.0. Jangan pasang `torchaudio`,
`torchcodec`, `librosa`, maupun `evaluate`.

**Parameter** (`lab.get_config()`; `buildAsrParameters(p)` di `finetune.ts`):

| Kunci | Default | Catatan |
|---|---|---|
| `model_name` | `openai/whisper-small` | harus arsitektur Whisper |
| `dataset` | — | nama dataset workspace, path, `s3://bucket/prefix/`, atau id HF |
| `language` / `task` | `id` / `transcribe` | |
| `audio_column` / `text_column` | `audio` / `text` | hanya untuk id HF (FLEURS: `raw_transcription`) |
| `hf_config` / `hf_split` / `hf_eval_split` | `""` / `train` / `""` | |
| `hf_trust_remote_code` | `false` | FLEURS di HF berbasis skrip **[verifikasi]** |
| `use_lora` | `true` | `false` = full fine-tune (wajar untuk small) |
| `lora_r` / `lora_alpha` / `lora_dropout` | 32 / 64 / 0.05 | |
| `lora_targets` | `q_proj,k_proj,v_proj,out_proj,fc1,fc2` | encoder + decoder |
| `freeze_encoder` | `false` | |
| `lr` | `1e-4` (LoRA) / `1e-5` (full) | default dipilih dari `use_lora` bila tidak diisi |
| `num_train_epochs` / `max_steps` | 2 / -1 | -1 = epoch yang menentukan |
| `batch_size` / `gradient_accumulation_steps` / `warmup_steps` | 8 / 2 / 20 | |
| `max_train_rows` / `max_eval_rows` / `eval_wer_rows` | 0 (semua) / 100 / 50 | |
| `max_label_tokens` / `max_audio_seconds` | 440 / 30 | |
| `logging_steps` / `save_steps` / `seed` | 5 / 200 / 3407 | |

**Alur `train.py`** (meniru docstring dan aturan gagal-keras `unsloth-vision-train/train.py`):
1. `parse_params(config) → AsrParams` (dataclass). Nilai tidak valid → `_fail` (lab.error + exit 1).
2. `resolve_dataset(spec)`: folder unggahan workspace (salin `upload_roots`/`_local_dir_dataset` dari
   `vlm_data.py`), `s3://` (tarik `audio/` juga), atau id HF.
3. Baris lokal: baca `train.jsonl`/`eval.jsonl`, validasi (lebih dari 2% invalid → gagal), cek `speech.json` (bila
   `sampleRate != 16000`, resample dengan `soxr`). HF: `load_dataset(id, hf_config or None, split=…,
   trust_remote_code=…)`, lalu `cast_column(audio_column, Audio(sampling_rate=16000))`.
4. `AsrDataset.__getitem__` men-decode **satu** klip (soundfile), membuat log-mel dengan
   `processor.feature_extractor(…, sampling_rate=16000)`, dan label `processor.tokenizer(text).input_ids`.
   Baris dengan label > `max_label_tokens` atau audio > `max_audio_seconds` dibuang dan dihitung. Bila yang
   dibuang > 2% → gagal.
5. Split: `eval.jsonl`, atau hold-out 10% seed 3407 (`split_indices` disalin dari `vlm_data.py`).
6. Model: `WhisperForConditionalGeneration.from_pretrained(model, torch_dtype=torch.bfloat16).to("cuda:0")`.
   `generation_config.language = language`, `generation_config.task = task`, `config.forced_decoder_ids = None`,
   `config.use_cache = False`, gradient checkpointing aktif. LoRA dengan `peft.LoraConfig(target_modules=…)`.
   Cetak persentase parameter yang dilatih; 0% atau 100% saat LoRA → gagal.
7. **WER sebelum**: `generate` (greedy, `max_new_tokens=225`) di `eval_wer_rows` baris eval → log
   `ASR eval before: WER x.xxx CER y.yyy (n rows)`.
8. `Trainer` (bf16, `optim="adamw_torch"`, `remove_unused_columns=False`, `label_names=["labels"]`).
   Collator `pad_features` + `pad_labels(…, pad=-100)`, buang token awal dekoder bila semua label diawali
   `decoder_start_token_id` (resep HF standar). Loss dicetak sebagai `{'loss': X}` lewat callback seperti
   `LabCallback` vision, supaya kurva UI (`parse-loss.ts`) terbaca.
9. **WER sesudah** di baris yang sama. Artifact `asr_eval.json`:
   `{before:{wer,cer,n}, after:{wer,cer,n}, samples:[{ref,before,after}×10]}`.
10. `merge_and_unload()` (bila LoRA). `save_pretrained(final_dir, safe_serialization=True)` +
    `processor.save_pretrained(final_dir)` + `generation_config.save_pretrained` + `rantai_speech.json`:
    `{kind:"asr", base, language, task, sample_rate:16000, merged:true, lora:{r,alpha}|null, train_rows,
    eval_rows, wer_before, wer_after, created_at}`.
11. `_check_saved`: `config.json` dengan `model_type == "whisper"`, bobot `model.safetensors` (atau index
    shard), `preprocessor_config.json`, berkas tokenizer, **tidak ada** `adapter_config.json`, penanda ada →
    `lab.save_model(final_dir, name="whisper_asr_model")`. Gagal di mana pun → exit≠0.

**Frontend** (`src/lib/finetune.ts` dan tiga tempat hardcode lainnya):
- Konstanta: `ASR_GITHUB_DIR = "trainers/whisper-asr-train"`, `ASR_SETUP`, `ASR_RUN = "python whisper-asr-train/train.py"`,
  `ASR_SUBTYPE = "ASR"`, `ASR_DEFAULT_MODEL = "openai/whisper-small"`,
  `ASR_BASE_OPTIONS = ["openai/whisper-small", "openai/whisper-large-v3-turbo"]`.
- `buildAsrParameters(p)`; cabang `method === "asr"` di `submitFinetune` (repo `TRAINER_GITHUB_URL`,
  `githubRepoBranch: process.env.ASR_TRAINER_BRANCH?.trim() || undefined`, subtype `ASR_SUBTYPE`).
- Validasi server: base harus Whisper (`speechTask` = `asr`, lihat §2.8) → `DatasetInputError` / 400.
- `SubmitFinetuneParams` ditambah `language?`, `useLora?`, `audioColumn?` (sudah ada), `textColumn?` (sudah ada),
  `hfConfig?`, `evalWerRows?`.
- `isAsrJob(j)`; `TrainingJob.kind` ditambah `"asr"`; `fetchTrainingJobs` ikut menyertakan job ASR; `isTrainJob`
  tetap **false** untuk subtype `ASR`.
- `METHODS` di route submit, `type Method` dan panel di `finetune-form.tsx`: base (select dari
  `ASR_BASE_OPTIONS` + id lain), bahasa (default `id`), dataset, kolom audio/teks hanya bila dataset berupa id HF,
  LoRA/full, epoch, max steps. Badge job-list "Speech recognition".

### 2.6 Serving ASR (deployer)

`src/lib/serve-speech-deployer.ts` (berjalan di deployer; pola `serve-gpu-deployer.ts`, baca dulu):

```ts
type AsrDeployRequest = {
  model: string;        // id HF (HF_MODEL_RE) ATAU path TL:
                        // ^/root/\.transformerlab/orgs/[A-Za-z0-9._-]+/workspace/experiments/[A-Za-z0-9._-]+/jobs/[A-Za-z0-9-]+/models/[A-Za-z0-9._-]+$
  servedName: string;   // SERVED_NAME_RE, default "whisper"
  gpuUtil?: number;     // 0.02..0.12, default 0.05
  maxNumSeqs?: number;  // 1..16, default 4
  hfToken?: string;     // disisipkan frontend; tidak pernah dikembalikan
};
type AsrStatus = {
  phase: "idle" | "pulling" | "starting" | "ready" | "failed" | "stopped";
  message: string | null; error: string | null;
  model: string | null; servedName: string | null; gpuUtil: number | null;
  startedAt: string | null; finishedAt: string | null;
  container: { exists: boolean; running: boolean };
};
```

- Container `ASR_CONTAINER_NAME` (default `rantai-asr`), alias jaringan `["asr", "rantai-asr"]`, port 8000 internal
  (tidak dipublikasikan).
- Image `ASR_IMAGE ?? VLLM_IMAGE ?? "vllm/vllm-openai:cu130-nightly"`.
- Entrypoint `["/bin/sh","-c", ASR_ENTRYPOINT]`:
  ```sh
  set -eu
  python3 -c "import soundfile, av" 2>/dev/null || pip install -q soundfile av   # hasil Fase 0: image tanpa pustaka audio
  set -- "$ASR_MODEL" --served-model-name "$ASR_SERVED_NAME" \
    --gpu-memory-utilization "$ASR_GPU_UTIL" --max-num-seqs "$ASR_MAX_NUM_SEQS" --enforce-eager
  if [ -n "${ASR_VLLM_EXTRA_ARGS:-}" ]; then set -- "$@" $ASR_VLLM_EXTRA_ARGS; fi
  exec vllm serve "$@"
  ```
  `ASR_VLLM_EXTRA_ARGS` diambil dari env deployer. Isinya mis. `--task transcription` bila Fase 0.2 menunjukkan
  versi vLLM di box butuh flag itu. Default kosong.
- Env container: `ASR_MODEL, ASR_SERVED_NAME, ASR_GPU_UTIL, ASR_MAX_NUM_SEQS, ASR_VLLM_EXTRA_ARGS, HF_TOKEN?`
  ditambah env tambahan yang dipakai `buildGpuEnv` di `serve-gpu-deployer.ts` (mis. `VLLM_ENABLE_CUDA_COMPATIBILITY=0`).
  Salin persis, jangan menebak.
- HostConfig sama dengan engine GPU: Binds HF cache + `TL_DATA_VOL:/root/.transformerlab:ro`, `IpcMode: host`,
  `DeviceRequests` nvidia, `RestartPolicy: no` → `unless-stopped` setelah sehat.
- Guardrail (sinkron, sebelum mutex): `need = gpuUtil × totalMem + 1 GiB`. Tolak 409 dengan `violations` (bentuk
  `GuardrailViolation`) bila `memAvailable − need < 8 GiB`, atau bila disk < 10 GiB untuk id HF yang belum
  ada di cache.
- `acquireEngineOp("deploy:asr")`, 202 + status. Latar: inspect/pull image, stop + rename ke `rantai-asr-prev`,
  create/start, poll `ASR_HEALTH_URL` (default `http://asr:8000/v1/models`) tiap 3 detik maksimal 600 detik sambil
  memeriksa container masih hidup. Gagal → ambil baris error dari log (salin logika `errLine` GPU deployer),
  hapus container baru, kembalikan `-prev`. Sukses → hapus `-prev`. `releaseEngineOp()` di `finally`.
- `POST /engines/asr/stop`: `acquireEngineOp("stop:asr")`, `dockerStop` (container disimpan), status `stopped`.
- Daftarkan di `src/deployer/server.ts`: `GET /engines/asr/status`, `POST /engines/asr/deploy`,
  `POST /engines/asr/stop`; tambahkan ketiganya ke `DeployerPath`. Jalankan `npm run build:deployer` dan commit
  `deployer/deployer.cjs` (+ `duo-deployer.cjs` yang ikut tersalin).

Frontend:
- `src/lib/trained-speech-models.ts`: `listTrainedSpeechModels(): Promise<{ jobId; path; kind: "asr"|"tts"; base }[]>`
  lewat `runHostScript`:
  `find "$HOME/.transformerlab/orgs" -path '*jobs/*/models/*' -name rantai_speech.json`, lalu cetak
  `kind|base|dirname`. Pakai `sed` seperti `trained-adapters.ts`; tes parsing output-nya.
- `src/app/api/serve/speech/asr/route.ts`:
  - `GET` → `{ configured: engineDeployerConfigured(), status, baseUrl: <host tanpa kredensial> }`.
  - `POST` `{ source: "hf", model, servedName?, gpuUtil? } | { source: "finetune", fineTuneJobId, servedName?, gpuUtil? }`.
    Fine-tune: cari path di `listTrainedSpeechModels()` dengan `kind === "asr"` dan `jobId` cocok, bila tidak ada → 400.
    HF: sisipkan token dari `getHfToken()` di server.
- `src/app/api/serve/speech/asr/stop/route.ts` → `POST`.
- UI: tab baru di `serve-page.tsx`: `{ id: "speech", label: "Speech" }` → `src/modules/serve/components/speech-tab.tsx`:
  - kartu **Speech recognition**: status (Ready/Starting/Failed/Stopped/Not deployed), model + nama layanan,
    tombol **Deploy model** / **Switch model** / **Stop**;
  - dialog: sumber (Hugging Face: `ASR_BASE_OPTIONS` + kolom id; Fine-tune: job ASR COMPLETE yang punya model),
    nama layanan, `gpuUtil` (slider 0,02–0,12 dengan perkiraan GiB dan sisa di atas buffer 8 GiB dari
    `/api/serve/capacity`);
  - progres dengan polling 2 detik.
  - Kartu TTS **baru muncul setelah T3** (tidak ada tombol palsu).
- `src/components/layout/nav.ts`: kata kunci pencarian `speech`, `asr`, `whisper`, `transcribe` (+ `tts` setelah T3).

### 2.7 BFF suara dan Playground

`src/lib/speech-engines.ts` (server):
```ts
type SpeechKind = "asr" | "tts";
function speechEngine(kind: SpeechKind): { configured: boolean; v1BaseUrl: string; headers: Record<string,string> };
  // env SPEECH_ASR_BASE_URL / SPEECH_ASR_API_KEY, SPEECH_TTS_BASE_URL / SPEECH_TTS_API_KEY;
  // kosong + deployer dikonfigurasi → http://asr:8000/v1 / http://tts:8300/v1
async function listSpeechModels(kind: SpeechKind): Promise<{ available: boolean; models: { id: string }[]; error?: string }>;
  // GET {base}/models, timeout 3 s
async function transcribe(input: { model: string; wav: Uint8Array; language?: string; prompt?: string; signal?: AbortSignal })
  : Promise<{ text: string; latencyMs: number }>;
  // POST {base}/audio/transcriptions, FormData: file (Blob audio/wav, "audio.wav"), model, language?,
  // response_format "json", temperature "0"; timeout 120 s; pesan error vLLM {"error":{"message"}} / {"message"} diteruskan
```

| Route | Masuk | Keluar / kode |
|---|---|---|
| `GET /api/speech/engines` | — | `{ asr: { configured, available, models: [{id}], error? }, tts: {…} }` |
| `POST /api/speech/transcribe` | multipart: `file` (wajib), `model` (wajib, harus ada di `listSpeechModels("asr")`), `language?` (`^[a-z]{2,3}$`; `auto` = tidak dikirim) | `{ text, model, language, audioSeconds, latencyMs, rtf }`. 401 tanpa sesi; 503 ASR tidak dikonfigurasi; 413 > `SPEECH_MAX_UPLOAD_BYTES` (default 25 MiB) atau > `SPEECH_MAX_SECONDS` (default 600); 415 bukan WAV ("Convert to WAV first; the Playground does this automatically"); 400 model tidak dilayani; 502 error engine (pesannya diteruskan) |
| `POST /api/speech/speak` (T3) | JSON `{ model, input (1..1000 karakter), voice? }` | `audio/wav` (≤ 20 MB) |

Playground:
- `src/app/(app)/playground/page.tsx` → komponen `PlaygroundPage` dengan `SegmentedTabs` + `useUrlTab`
  (`?tab=chat|speech`, default `chat`). `ChatPlayground` tidak diubah.
- `src/modules/playground/components/speech-playground.tsx`, `asr-panel.tsx` (+ `tts-panel.tsx` di T3):
  - pemilih model (dari `/api/speech/engines`);
  - bahasa (`Indonesian (id)` default, `English (en)`, `Auto`);
  - tombol **Record** (timer, **Stop**, maksimal 300 detik) atau **Upload file** (`accept="audio/*"`). Audio
    dinormalkan dengan `normalizeClip(bytes, 16000)`; pemutar menampilkan apa yang dikirim;
  - **Transcribe** → transkrip (read-only, tombol salin) + "12.3 s audio · 1.4 s · RTF 0.11".
  - Kosong/galat: ASR belum dikonfigurasi → pesan + tautan ke `/deploy?tab=speech`; izin mikrofon ditolak →
    pesan jelas; browser tanpa `MediaRecorder` → hanya Upload.
- Audio **tidak disimpan** di server. Riwayat percakapan chat tidak menyentuh tab ini.

### 2.8 Kemampuan, registry, job

- `src/lib/model-capabilities.ts`: `speechTask(src: CapabilitySource & { pipelineTag?: string }): "asr" | "tts" | null`.
  - Arsitektur: `WhisperForConditionalGeneration` → asr; `OrpheusForConditionalGeneration`, `CsmForConditionalGeneration` → tts.
  - `pipeline_tag`: `automatic-speech-recognition` → asr; `text-to-speech`, `text-to-audio` → tts.
  - Nama: `/whisper/i` → asr; `/orpheus|csm-1b/i` → tts.
- `src/lib/models-catalog.ts`: field `speech?: "asr" | "tts"`.
- `MODEL_TASKS` ditambah `"Speech Recognition"`, `"Text-to-Speech"`. `from-tl.ts`:
  `task: m.speech === "asr" ? "Speech Recognition" : m.speech === "tts" ? "Text-to-Speech" : m.vision ? "Vision-Language" : "Chat"`.
- Pemilih model chat Playground dan Evals teks menyaring model dengan `speech` terisi (cari tempat filter `vision`).
- Detail job fine-tune ASR: tautan **Evaluate WER** → `/evals?tab=advanced&adv=asr` dan **Deploy** →
  `/deploy?tab=speech&job=<id>` (prefill dialog).

### 2.9 Eval ASR

- **Skor murni** `src/lib/speech-metrics.ts`:
  ```ts
  normalizeTranscript(s: string): string            // NFKC, toLowerCase, [^\p{L}\p{N}]+ → " ", trim
  editCounts<T>(ref: T[], hyp: T[]): { hits: number; sub: number; del: number; ins: number } // Levenshtein + backtrace
  scoreUtterance(ref: string, hyp: string): UttScore
    // { wer, cer, sub, del, ins, refWords, refChars, wordEdits, charEdits } ; CER atas code point string ternormalisasi (spasi dihitung)
  corpusScore(cases: UttScore[]): { wer; cer; sub; del; ins; refWords; refChars }  // Σedits / Σref
  pairedBootstrapDelta(a: UttScore[], b: UttScore[], opts?: { iterations?: number; seed?: number })
    : { delta: number; low: number; high: number; better: number; worse: number; same: number }
    // delta = WER(b) − WER(a) korpus; resample indeks ujaran (mulberry32(seed)); persentil 2,5/97,5
  mulberry32(seed: number): () => number
  ```
  Ref kosong ditolak oleh skema, jadi tidak muncul di sini. Fixture `trainers/whisper-asr-train/fixtures/wer_cases.json`
  (`[{ref, hyp, wer, cer, sub, del, ins}]`) dibaca oleh tes TS **dan** pytest (`asr_train_utils.wer`), jadi angkanya
  dijamin sama.
- **Set uji** `src/lib/asr-eval-set-store.ts`: folder `$RANTAI_DATA_DIR/asr-eval-sets/<id>/`, isinya `meta.json`,
  `rows.jsonl`, dan `audio/*.wav`. Dibangun dari ZIP yang **sudah dinormalkan browser** (UI memanggil
  `normalizeSpeechZip(…, {purpose:"asr"})` lalu `zipSync` fflate). Server tetap menganggap ZIP bermusuhan (salin
  aturan `vlm-eval-set-store.ts`: nama keluar folder ditolak, ukuran dicek sebelum dan sesudah inflate, folder
  scratch lalu rename). Baris dibaca dari `test.jsonl`, bila tidak ada dari `train.jsonl`. Setiap audio harus lolos
  `parseWav` 16 kHz mono dan berdurasi ≤ 30 detik. Batas env: `ASR_EVAL_MAX_ROWS` (1000), `ASR_EVAL_MAX_BYTES`
  (300 MB), `ASR_EVAL_MAX_CLIP_BYTES` (10 MB).
  `AsrEvalSet = { id, name, language, rows, audioSeconds, createdAt, source: "upload" }`;
  `AsrEvalRow = { id: number; audio: string; text: string; speaker?: string }`.
- **Run store** `src/lib/asr-eval-store.ts` (`createJsonDirStore`, dir `asr-eval-runs`, keep 200):
  `AsrEvalRun = { id, setId, setName, model, language, status: "running"|"done"|"error"|"interrupted", startedAt, finishedAt?, progress: { completed, total, errors }, report?, cases?, error?, errorSample? }`;
  `AsrCase = { id, audio, gold, pred, wer, cer, sub, del, ins, refWords, refChars, audioSeconds, latencyMs, error? }`;
  `AsrReport = { rows, scored, errors, empty, wer, cer, sub, del, ins, refWords, meanLatencyMs, rtf }`.
- **Runner** `src/lib/asr-eval-runner.ts`: 2 worker (engine dipakai bersama), `transcribe` dengan bahasa set dan
  temperature 0, skor per baris, progres disimpan berantai (salin pola `runVlmEval`). Permintaan gagal = `error`,
  bukan jawaban salah, dan tidak dihitung. Semua gagal → status `error`. Dimulai terlepas (`void run…`).
- **Perbandingan** `compareAsrRuns(a, b)` (di `speech-metrics.ts` atau `asr-eval.ts`): tolak bila set berbeda.
  Hasil `{ deltaWer, deltaCer, ci: {low, high}, better, worse, same, topImproved: AsrCasePair[5], topWorsened: AsrCasePair[5], verdict: "better" | "worse" | "no clear difference" }`.
  Verdict `better` hanya bila `high < 0`.
- **Routes** (semua `guardApi`):
  - `src/app/api/evals/asr/route.ts`: `GET` → `{ runs, sets }`; `POST { model, setId }` → `{ runId }`.
    Cek: ASR dikonfigurasi (503), model dilayani (400), set ada (404).
  - `src/app/api/evals/asr/[id]/route.ts`: `GET` run penuh, `DELETE`.
  - `src/app/api/evals/asr/sets/route.ts`: `GET`, `POST` multipart (`zip`, `name`, `language`).
  - `src/app/api/evals/asr/sets/[id]/route.ts`: `DELETE`.
  - `src/app/api/evals/asr/sets/[id]/audio/route.ts`: `GET ?path=` (relpath divalidasi).
  - `src/app/api/evals/asr/compare/route.ts`: `GET ?a=&b=`.
- **UI** `src/modules/evals/components/asr-eval.tsx`, ditambahkan di `evals-page.tsx` sebagai sub-tab Advanced
  `{ id: "asr", label: "Speech (ASR)" }`:
  - unggah set (normalisasi di browser, progres);
  - pilih set + model → Run;
  - riwayat (WER, CER, baris, error, RTF, tanggal);
  - bandingkan dua run (ΔWER dengan interval dan verdict dalam kata);
  - tabel kasus diurutkan WER tertinggi, dengan pemutar, rujukan, dan prediksi.

### 2.10 Dataset uji (bahasa Indonesia)

| Peran | Dataset | Lisensi | Isi | Ukuran |
|---|---|---|---|---|
| **Utama ASR** | [`google/fleurs`](https://huggingface.co/datasets/google/fleurs) config `id_id` | CC-BY-4.0 | Kalimat Wikipedia dibaca penutur asli, 16 kHz, kolom `raw_transcription` (dengan huruf besar dan tanda baca) dan `transcription` (dinormalkan). Split resmi tidak berbagi kalimat **[verifikasi]** | ±2.500 train / ±400 dev / ±650 test, ±10–12 jam total, unduhan ±1–2 GB **[verifikasi jumlah dan ukuran di Fase 0.6]** |
| Opsional ASR | Common Voice Indonesia | CC0 | Ragam penutur dan mikrofon | Sejak akhir 2025 didistribusikan lewat Mozilla Data Collective, bukan HF **[verifikasi]**. Unduh manual bila perlu, tidak diotomatisasi |
| Bukti pipeline TTS (T2) | `MrDragonFox/Elise` (dataset contoh notebook Orpheus Unsloth) | **[verifikasi lisensi]** | Satu penutur, bahasa Inggris, ±1.200 klip | ±400 MB |
| TTS bahasa Indonesia | rekaman sendiri satu penutur ≥ 30–60 menit | milik sendiri | — | di luar lingkup (§1) |

Skrip **`scripts/speech/make_demo_dataset.py`** (baru, tahap S2; bisa dijalankan di mesin mana pun yang
punya internet: `pip install huggingface_hub soundfile soxr`):
- Mengunduh berkas mentah FLEURS dengan `huggingface_hub.hf_hub_download(repo_id="google/fleurs",
  repo_type="dataset", filename=…)`, **bukan** `load_dataset` (skrip dataset tidak didukung `datasets` 4.x).
  Berkas yang diduga ada: `data/id_id/{train,dev,test}.tsv` dan `data/id_id/audio/{train,dev,test}.tar.gz`
  **[verifikasi dengan `list_repo_files` sebelum menulis kode]**.
- Membaca TSV (kolom: id, nama berkas, raw transcription, transcription, …, jumlah sampel, gender
  **[verifikasi urutan]**). Hanya WAV yang terpilih yang diekstrak dari tar secara streaming. Klip dicek dengan
  modul `wave` (16 kHz mono PCM16); bila tidak, dikonversi dengan `soundfile` + `soxr`.
- Keluaran (`--out ./speech-demo`, seed 0):
  - `fleurs-id-train.zip`: 1.000 baris dari split `train` + `eval.jsonl` 100 baris dari `dev`; `text` =
    `raw_transcription`, `language: "id"`.
  - `fleurs-id-train-smoke.zip`: 40 baris `train` (uji pipeline, `max_steps` 5).
  - `fleurs-id-test.zip`: 300 baris dari split **`test`** di `test.jsonl`. Gerbang utama, tidak pernah dilatih.
  - `fleurs-id-test-mini.zip`: 50 baris `test` (±10 menit audio, ±20 MB). **Set kecil untuk uji cepat di box.**
  - `fleurs-id-broken.zip`: 25 baris, satu WAV dipotong (rusak), satu klip 45 detik (gabungan), satu `audio` yang
    tidak ada. Dipakai untuk uji penolakan.
- Opsi CLI: `--n-train`, `--n-eval`, `--n-test`, `--n-mini`, `--n-smoke`, `--seed`, `--out`.
- Tes `scripts/speech/test_make_demo_dataset.py`: TSV palsu + tar palsu berisi 4 WAV buatan `wave` (tanpa internet).
- ZIP hasil **tidak di-commit** (ukuran). Dibangun ulang dengan skrip oleh penguji.

### 2.11 Gateway ASR (D12)

- `docker/backend/gateway.py`:
  - helper `_multipart_field(body: bytes, content_type: str, name: str) -> str | None` dengan
    `email.parser.BytesParser(policy=email.policy.default)` atas
    `b"Content-Type: " + ct + b"\r\n\r\n" + body`. Bagian bernama `name` diambil, nilainya ≤ 200 karakter.
  - Di `do_POST`: bila `Content-Type` diawali `multipart/form-data` → `model = _multipart_field(…, "model") or ""`,
    `streamed = False`, tanpa CiteGuard. Selain itu, perilaku JSON lama tidak berubah.
  - Body log (`_body_log`) untuk multipart hanya mencatat `{multipart: true, bytes, sha256, model}`, tanpa audio.
  - `_trace` harus toleran terhadap balasan tanpa `usage` token.
- `docker-compose.portainer.yml`: service `rantai-gateway-speech`, `profiles: ["speech"]`, `build` dari
  `docker/gateway/Dockerfile`, `image: ${GATEWAY_IMAGE:-rantai-gateway:latest}`, env
  `GATEWAY_UPSTREAM=${GATEWAY_SPEECH_UPSTREAM:-http://asr:8000}`, `GATEWAY_PORT=8080`,
  `GATEWAY_POST_PATHS=/v1/audio/transcriptions`, `GATEWAY_API_KEYS=${GATEWAY_SPEECH_API_KEYS:-}`,
  `GATEWAY_ALLOWED_MODELS=${GATEWAY_SPEECH_ALLOWED_MODELS:-}`, port `${GATEWAY_SPEECH_HOST_PORT:-11442}:8080`,
  network `llmops`. **Tanpa `depends_on`** karena `asr` dibuat deployer, bukan compose.
- Image gateway harus di-build ulang karena `gateway.py` berubah. Itu tugas peninjau di box. Gateway yang lain
  (image backend) **tidak** disentuh.
- (Opsional) Tab Deploy → API access menampilkan contoh `curl` suara hanya bila `GATEWAY_SPEECH_PUBLIC_URL` di-set.

### 2.12 TTS (T1–T4)

- **T1, pemutar sampel training (MVP-TTS):**
  - `GET /api/finetune/[id]/artifacts` → daftar artifact `.wav` job (dari TL `/experiment/{exp}/jobs/{id}/artifacts`).
  - `GET /api/finetune/[id]/artifacts/[name]` → stream `audio/wav` dari `…/artifact/{name}?task=view`. `name` harus cocok
    `^sample_[a-z]+_(before|after)_training\.wav$`; selain itu 400.
  - Detail job dengan kind `tts` menampilkan pasangan **Before / After** (`<audio>`). Bila tidak ada artifact, tampilkan
    "No audio samples were saved by this run".
  - Tes route: 401, nama ilegal 400, `..` 400, stream diteruskan dengan content-type `audio/wav`.
- **T2, fork trainer TTS (nanti):** `trainers/unsloth-tts-train/`, disalin dari galeri dengan daftar deviasi di
  docstring (sesuai aturan `trainers/README.md`):
  - menerima dataset ZIP sendiri (purpose `tts`, 24 kHz) selain id HF;
  - kalimat sampel dari parameter `sample_text` (default bahasa Indonesia);
  - gagal → exit≠0;
  - simpan adapter + `rantai_speech.json` `{kind:"tts", base, sample_rate:24000, merged:false, voice}`;
  - setup sama dengan `TTS_SETUP` sekarang;
  - `finetune.ts` beralih ke `TRAINER_GITHUB_URL` + `TTS_TRAINER_BRANCH`.
- **T3, serving TTS (nanti):**
  - `docker/speech/tts_server.py` (stdlib `http.server`):
    - `GET /health`, `GET /v1/models` (`[{id: servedName}]`);
    - `POST /v1/audio/speech` `{model, input, voice?, response_format:"wav"}` → WAV 24 kHz.
  - Model: base Orpheus bf16 di `cuda:0` + adapter LoRA dari path TL (peft) bila ada.
  - Prompt Orpheus dan parsing token audio di-*port* dari `_decode_orpheus_audio` (`train.py:124-200` galeri).
  - Parameter generate: `temperature 0.6`, `top_p 0.95`, `repetition_penalty 1.1`, `max_new_tokens 1200`
    (±14 detik audio), stop token 128258.
  - SNAC `hubertsiuzdak/snac_24khz` di CPU.
  - Fungsi murni (bangun prompt, token → 3 lapis kode SNAC, tulis WAV) dites di `docker/speech/test_tts_server.py`.
  - Deployer: `/engines/tts/{deploy,status,stop}`, container `rantai-tts` alias `tts` port 8300, image vLLM, entrypoint
    `pip install --no-deps snac==<versi terkunci> && python -c "$TTS_SERVER_PY"` (isi skrip dimasukkan saat build
    deployer seperti konstanta skrip lain). Guardrail perlu ±10 GiB.
  - Frontend: `POST /api/speech/speak`, `tts-panel.tsx` (teks, voice, model, putar/unduh), kartu TTS di tab Speech.
  - Gateway: `/v1/audio/speech` adalah body JSON, jadi cukup tambah ke `GATEWAY_POST_PATHS` instance terpisah
    (upstream `http://tts:8300`). Tes bahwa balasan biner diteruskan utuh.
- **T4, eval TTS (nanti):**
  - Set = daftar teks (`{text}` JSONL atau teks dari set ASR).
  - Runner: speak → simpan WAV di `$RANTAI_DATA_DIR/tts-eval-runs/<id>/audio/<n>.wav` → transcribe dengan model ASR
    **juri** (disarankan `whisper-large-v3-turbo`, bukan model yang diuji) → CER/WER round-trip.
  - UI dengar dengan rating 1–5 per kasus (`PATCH /api/evals/tts/[id]/cases/[n]`) → MOS-lite (rata-rata ± n).
  - Bandingkan base vs fine-tune: Δ CER round-trip (bootstrap) + Δ MOS-lite.

### 2.13 Env dan dokumen

| Env | Di mana | Default |
|---|---|---|
| `SPEECH_ASR_BASE_URL`, `SPEECH_ASR_API_KEY` | frontend | kosong → `http://asr:8000/v1` bila deployer dikonfigurasi |
| `SPEECH_TTS_BASE_URL`, `SPEECH_TTS_API_KEY` | frontend (T3) | kosong → `http://tts:8300/v1` bila deployer dikonfigurasi |
| `SPEECH_MAX_UPLOAD_BYTES`, `SPEECH_MAX_SECONDS` | frontend | 26214400, 600 |
| `ASR_EVAL_MAX_ROWS`, `ASR_EVAL_MAX_BYTES`, `ASR_EVAL_MAX_CLIP_BYTES` | frontend | 1000, 314572800, 10485760 |
| `ASR_TRAINER_BRANCH` | frontend | kosong (= `main`) |
| `ASR_CONTAINER_NAME`, `ASR_IMAGE`, `ASR_HEALTH_URL`, `ASR_VLLM_EXTRA_ARGS` | deployer | `rantai-asr`, image vLLM, `http://asr:8000/v1/models`, kosong |
| `GATEWAY_SPEECH_*` | compose | lihat §2.11 |

Dokumen yang diperbarui: `docs/ARSITEKTUR.md` (bagian baru "11. Suara (Speech)": format, trainer, serving,
eval, jebakan; tabel navigasi: Playground = Chat + Speech, Deploy + tab Speech, Evaluate → Advanced + Speech
(ASR)); `docs/ROADMAP.md` §3 (status per butir); `docs/DEPLOY-PORTAINER.md` dan `.env.example` (env di atas,
profile `speech`); `trainers/README.md` (bagian `whisper-asr-train/`).

---

## 3. Tahapan eksekusi (untuk Sonnet)

Setiap tahap diakhiri dengan perintah berikut, dan semuanya harus hijau:
- `npx tsc --noEmit`
- `npx eslint <berkas yang diubah>`
- `npx vitest run <tes terkait>`
- pytest bila menyentuh Python

Tahap baru dimulai setelah gerbang tahap sebelumnya lulus. Perkiraan waktu adalah kerja eksekutor (hari kerja
efektif). Waktu box adalah untuk penguji.

### Fase 0 — Verifikasi di box (oleh peninjau/Haiku, **setiap langkah minta izin pengguna**; tanpa kode)

| # | Langkah | Cara | Hasil yang dicatat |
|---|---|---|---|
| 0.1 | Asal `rc-audio2` | Portainer inspect `rantai-frontend-rc` (baca-saja): `Config.Image`, label `org.opencontainers.image.revision`/`created`, **nama** env (bukan nilainya). Bila ada revision, cocokkan dengan `git cat-file -t <sha>` | Commit sumber / "tidak diketahui". Bila kodenya ada di luar git, laporkan ke pengguna sebelum S2; jangan pakai image-nya |
| 0.2 | vLLM image dan audio | Container sekali pakai dari `vllm/vllm-openai:cu130-nightly` tanpa GPU: `vllm --version`; `python -c "import librosa, soundfile; print('ok')"`; `vllm serve --help \| grep -i -E "task\|runner\|transcri"` | Versi; dependensi audio ada/tidak; perlu `--task transcription` atau tidak (→ `ASR_VLLM_EXTRA_ARGS`) |
| 0.3 | Whisper jalan di GB10 | Catat `MemAvailable` dulu (harus ≥ 8 GiB + 6 GiB). Container uji `asr-test` (GPU, `--gpu-memory-utilization 0.05`, `openai/whisper-small`, `--enforce-eager`) di network `rantai-llmops_llmops`. Dari container frontend (`node -e` tanpa menulis berkas): `POST /v1/audio/transcriptions` dengan 1 klip FLEURS id, `language=id`. Ulangi dengan `whisper-large-v3-turbo`. Hapus container | Waktu start, delta `MemAvailable`, latensi, transkrip. **Gerbang: teks masuk akal.** Gagal → pakai rencana B (D1) |
| 0.4 | LoRA Whisper di vLLM (info) | Cari `SupportsLoRA` di `vllm/model_executor/models/whisper.py` di image | Ya/tidak (desain tetap merge) |
| 0.5 | Format audio vLLM | Di container 0.3: kirim WAV 16 kHz, WAV 44,1 kHz stereo, dan webm/opus | Yang diterima. Memastikan D6 (WAV dari browser) |
| 0.6 | FLEURS | Lokal (bukan box): `huggingface_hub.list_repo_files("google/fleurs", repo_type="dataset")` filter `id_id`; unduh `test.tsv` | Nama berkas, kolom TSV, jumlah baris per split, ukuran tar |
| 0.7 | Memori dan disk | `free -g`, swap, `df -h` volume Docker | Nilai default `gpuUtil` (0,05 atau lebih kecil) dan apakah training perlu jam sepi |

**Hasil Fase 0 (10 Desember 2026, dijalankan di box oleh eksekutor):**

| # | Hasil |
|---|---|
| 0.1 | `rantai-frontend-rc` memakai image lokal `rantai-llmops-fe:rc-audio2`, dibuat 15 Nov 2026 06:24 UTC, **tanpa label revision**: asal kode tidak diketahui. Tidak dipakai. |
| 0.2 | vLLM `0.19.2rc1.dev134+gfe9c3d6c5.cu130` (torch 2.11, transformers 5.6.0). `vllm --version` dan `--help` butuh GPU (tanpa GPU: "Failed to infer device type"). Tidak ada flag `--task` (ada `--runner` dan `--convert`); Whisper dikenali otomatis, jadi `ASR_VLLM_EXTRA_ARGS` tetap kosong. **`librosa`, `soundfile`, dan `av` tidak ada di image**: tanpa `soundfile` setiap `/v1/audio/transcriptions` menjawab 400 "Invalid or unsupported audio file", bahkan untuk WAV yang sah. Perbaikan: entrypoint memasang `soundfile` dan `av` (pip, sekali per kontainer). Server harus dimulai ulang setelah pemasangan (modul dimuat saat import). |
| 0.3 | **Gerbang lulus.** `openai/whisper-small` (gpuUtil 0,05, enforce-eager): siap dalam 79 dtk, MemAvailable turun ±7 GiB, 0,12 dtk per klip 9 dtk (permintaan pertama ±60 dtk karena pemanasan). `openai/whisper-large-v3-turbo`: siap dalam 97 dtk, 0,17 dtk per klip, transkrip lebih baik ("Cuaca buruk adalah istilah umum untuk fenomena cuaca berbahaya yang berpotensi menyebabkan kerusakan gangguan sosial yang serius atau hilangnya nyawa manusia."). Rencana B tidak diperlukan. |
| 0.4 | `WhisperForConditionalGeneration` mewarisi `SupportsLoRA` (desain tetap merge). |
| 0.5 | WAV 16 kHz, WAV 44,1 kHz stereo, dan webm/opus diterima (dengan `soundfile` + `av`). Berkas yang bukan audio = 400. D6 (WAV dari browser) tetap. |
| 0.6 | FLEURS id_id diunduh lokal; set demo dibuat dengan `scripts/speech/make_demo_dataset.py` (latih 1000, uji 300). |
| 0.7 | RAM 125 GiB, MemAvailable 31-34 GiB sebelum uji; swap 16 GiB hampir penuh (±67 MB bebas); disk 75,7 GB bebas (91% terpakai). `gpuUtil` bawaan 0,05 cukup. |

Perkiraan: 0,5 hari peninjau, ±1 jam box.

### Tahap S1–S10 (MVP ASR)

| # | Tahap | Berkas utama | Tes minimal (nama `it(...)` yang wajib ada) | Gerbang | Perkiraan |
|---|---|---|---|---|---|
| S1 | Fondasi murni: metrik, WAV, skema, kemampuan | `src/lib/speech-metrics.ts`, `src/lib/wav.ts`, `src/lib/speech-schema.ts`, `src/lib/model-capabilities.ts`, `trainers/whisper-asr-train/fixtures/{wer_cases.json,speech_cases.jsonl}` | `speech-metrics.test.ts`: "identical transcripts score 0", "one deletion in three words is WER 1/3", "substitution plus insertion counts two edits", "normalizer lowercases, drops punctuation and collapses spaces" (`"Halo, Dunia!  "`→`"halo dunia"`), "hyphenated reduplication matches the spaced form" (`anak-anak` vs `anak anak` → 0), "empty hypothesis is all deletions", "CER counts characters including spaces", "corpus WER weights by reference length" (1 kata salah dari 1 + 0 dari 9 → 0,1, bukan 0,5), "matches every case in wer_cases.json", "paired bootstrap is deterministic for a seed", "paired bootstrap of identical runs is [0, 0]". `wav.test.ts`: "encode then parse round-trips duration and rate", "clips samples outside [-1, 1]", "skips a LIST chunk before data", "rejects a non-RIFF file", "rejects a truncated data chunk", "sniffs wav, mp3, flac, ogg, mp4 and webm", "resampleLinear halves the length from 32k to 16k". `speech-schema.test.ts`: "accepts every valid case in speech_cases.jsonl", "rejects every invalid case with its reason", "refuses an audio path with ..", "blocks a file with more than 2 % invalid rows". `model-capabilities.test.ts`: "whisper architecture is asr", "orpheus and csm are tts", "pipeline tag automatic-speech-recognition is asr", "a chat model has no speech task" | tsc + vitest hijau | 0,5–1 hari |
| S2 | Dataset suara: normalisasi browser, unggah, detail, CSP, skrip demo | `src/lib/audio-browser.ts`, `src/modules/datasets/lib/speech-zip.ts`, `src/modules/datasets/lib/speech-upload.ts`, `src/lib/speech-dataset.ts`, `src/app/api/datasets/speech/**`, `add-dataset-dialog.tsx`, `dataset-detail-view.tsx`, `next.config.ts`, `scripts/speech/make_demo_dataset.py` | `speech-zip.test.ts` (ZIP dibuat dengan `zipSync` fflate berisi WAV dari `encodeWavPcm16`; `decodeToMono` di-mock): "normalizes a valid ZIP to audio/*.wav", "reports a missing audio file by line", "refuses a path that escapes the folder", "renames colliding stems", "blocks a clip longer than 30 s for asr", "eval.jsonl is optional". `src/app/api/datasets/speech/routes.test.ts` (fetch TL di-mock seperti `datasets/vision/routes.test.ts`): "signed-out requests get 401", "a non-WAV file is refused 400", "a stereo WAV is refused 400", "a 44.1 kHz WAV is refused 400", "relpath ../x.wav is refused", "complete with a missing audio file is 400", "complete writes speech.json". `dataset-detail-view` test: "renders an audio player for audio_data_url cells". `scripts/speech/test_make_demo_dataset.py`: "test_builds_train_and_test_zips_offline", "test_test_rows_never_in_train" | tsc + vitest + pytest skrip hijau. Lokal (`next dev`): dialog menerima `fleurs-id-train-smoke.zip` sampai langkah review tanpa error konsol | 2–3 hari |
| S3 | Trainer ASR + metode fine-tune "Speech recognition" | `trainers/whisper-asr-train/*`, `src/lib/finetune.ts`, `src/app/api/finetune/submit/route.ts`, `finetune-form.tsx`, `job-list.tsx`, `trainers/README.md` | pytest: `test_parse_params_defaults`, `test_parse_params_rejects_non_whisper_and_bad_numbers`, `test_schema_matches_fixture`, `test_wer_matches_fixture` (fixture yang sama dengan TS), `test_split_indices_deterministic`, `test_resolve_local_upload_dir`, `test_drops_long_labels_and_fails_over_2_percent`, `test_pad_labels_uses_minus_100`, `test_strip_leading_decoder_start`, `test_check_saved_requires_merged_whisper` (folder tmp palsu). vitest `finetune.test.ts`: "buildAsrParameters maps the defaults", "buildAsrParameters uses lr 1e-5 for a full fine-tune", "submit sends the ASR trainer dir, subtype ASR and ASR_TRAINER_BRANCH", "submit refuses a non-Whisper base for asr", "an ASR job is listed with kind asr and is not a train job". Route submit: "asr is an accepted method" | Semua tes hijau. Trainer **belum** bisa dijalankan TL sebelum masuk `main` atau `ASR_TRAINER_BRANCH` di-set (peninjau) | 2–3 hari; box: smoke 40 baris `max_steps` 5 ±15 menit (termasuk venv), run demo 1.000 baris ±20–40 menit |
| S4 | Serving ASR lewat deployer + tab Deploy → Speech | `src/lib/serve-speech-deployer.ts`, `src/deployer/server.ts`, `src/lib/deployer-client.ts`, `deployer/deployer.cjs`, `src/lib/trained-speech-models.ts`, `src/app/api/serve/speech/asr/**`, `src/modules/serve/components/{serve-page,speech-tab}.tsx`, `nav.ts` | `serve-speech-deployer.test.ts` (docker-client di-mock, pola `serve-gpu-deployer.test.ts`): "parse rejects a path outside /root/.transformerlab", "parse rejects gpuUtil above 0.12", "guardrail refuses when less than 8 GiB would remain", "deploy creates rantai-asr with the env, binds, aliases and entrypoint", "a failed health check rolls back to rantai-asr-prev", "the engine op is released after a failure", "a second deploy while one runs is 409", "stop keeps the container". `trained-speech-models.test.ts`: "parses kind, base and path lines". `src/app/api/serve/speech/asr/route.test.ts`: "401 when signed out", "503 when the deployer is not configured", "a fine-tune job without an ASR model is 400", "the HF token is injected server-side and never returned". Komponen `speech-tab.test.tsx`: "shows Not deployed with a Deploy button", "shows the served model when ready" | Tes hijau + `npm run build:deployer` sukses | 1,5–2 hari |
| S5 | BFF suara + Playground tab Speech + header | `src/lib/speech-engines.ts`, `src/app/api/speech/{engines,transcribe}/route.ts`, `src/app/(app)/playground/page.tsx`, `src/modules/playground/components/{speech-playground,asr-panel}.tsx`, `next.config.ts` | `src/app/api/speech/routes.test.ts` (fetch di-mock): "401 when signed out", "503 when ASR is not configured", "415 for a non-WAV upload", "413 above the size limit", "400 when the model is not served", "forwards file, model, language and response_format json and returns text with rtf", "passes the engine error message through as 502", "language auto is not forwarded". `speech-engines.test.ts`: "defaults to http://asr:8000/v1 when only the deployer is configured", "explicit SPEECH_ASR_BASE_URL wins". `asr-panel.test.tsx`: "shows the not-configured message with a link to Deploy", "uploading a file calls transcribe and shows the transcript". `next-config` (atau tes header yang ada): "Permissions-Policy allows microphone for self", "CSP has media-src blob: data:". Playwright `tests/speech.spec.ts`: "playground speech tab opens without console errors" | Tes hijau; lokal `next dev`: tab Speech tampil, unggah WAV ke ASR palsu (mock server kecil) berhasil | 1,5–2 hari |
| S6 | Eval ASR | `src/lib/asr-eval-set-store.ts`, `src/lib/asr-eval-store.ts`, `src/lib/asr-eval-runner.ts`, `src/app/api/evals/asr/**`, `src/modules/evals/components/{asr-eval,evals-page}.tsx` | `asr-eval-set-store.test.ts`: "builds a set from a normalized ZIP", "reads test.jsonl before train.jsonl", "refuses a name that escapes the folder", "refuses a non-WAV clip", "refuses a clip longer than 30 s", "a duplicate name is 409", "a ZIP over the byte limit is 413 before inflating". `asr-eval-runner.test.ts`: "scores every row and writes a done report", "a failed request is an error, not a wrong answer", "all requests failing ends in status error", "never runs more than 2 requests at once". `speech-metrics.test.ts` (tambahan): "compareAsrRuns refuses runs on different sets", "verdict is better only when the whole interval is below 0". `src/app/api/evals/asr/routes.test.ts`: "401 signed out", "POST 503 when ASR is not configured", "POST 400 for a model that is not served", "POST returns runId and the run appears in GET", "audio route refuses ../". `asr-eval.test.tsx`: "renders the run history with WER and CER", "compare shows the verdict in words" | Tes hijau | 2–3 hari |
| S7 | Gateway suara (boleh ditunda setelah S9) | `docker/backend/gateway.py`, `docker/backend/test_gateway_audio.py`, `docker-compose.portainer.yml` | `test_gateway_audio.py` (gaya `test_gateway.py`, upstream palsu stdlib): `test_multipart_model_is_read`, `test_multipart_model_not_allowed_403`, `test_no_key_401`, `test_path_not_in_post_paths_404`, `test_body_over_max_413`, `test_json_chat_unchanged`, `test_body_log_has_no_audio_bytes`, `test_reply_without_usage_is_traced` | `python -m pytest docker/backend/test_gateway*.py` hijau (semua, bukan hanya yang baru) | 1 hari |
| S8 | Registry, filter model, tautan job | `src/modules/model-registry/{types.ts,lib/from-tl.ts}`, `src/lib/models-catalog.ts`, pemilih model chat/eval, detail job fine-tune | `from-tl.test.ts`: "a Whisper model is Speech Recognition", "an Orpheus model is Text-to-Speech". `models-catalog.test.ts`: "speech is read from the architecture". Tes pemilih: "speech models are not offered for chat" | Tes hijau | 0,5 hari |
| S9 | Dokumen, e2e, log | §2.13, `scripts/e2e.js` (area "Speech": signed-out 401 untuk semua route baru, `GET /api/speech/engines` berbentuk benar, transcribe non-WAV → 415, `GET /api/evals/asr` 200), `tests/speech.spec.ts`, `AI_KNOWLEDGE_LOG.md` | — | Dokumen konsisten dengan kode | 0,5–1 hari |
| S10 | Commit lokal (belum push/tag/rilis) | — | `npx vitest run` penuh + `npx tsc --noEmit` + `next build` + semua pytest | — | — |

Total MVP ASR: ±12–16 hari eksekutor. Biaya box: ±2–3 jam GPU bersama (Fase 0, smoke, run demo, dua eval 300
ujaran @ ±0,2–0,5 detik/ujaran ≈ 2–5 menit per model). Disk: unduhan FLEURS ±1–2 GB (di mesin penyiap, bukan
box), ZIP train ±380 MB, cache Whisper small 1 GB / turbo 1,6 GB, model merge 0,5–1,6 GB per job.

### Tahap TTS

| # | Tahap | Berkas utama | Tes minimal | Gerbang | Perkiraan |
|---|---|---|---|---|---|
| T1 | Pemutar sampel training TTS (MVP-TTS) | `src/app/api/finetune/[id]/artifacts/**`, `src/lib/finetune.ts` (`fetchJobArtifacts`), komponen detail job | "artifact list keeps only wav files", "an illegal artifact name is 400", "the wav is streamed with content-type audio/wav", "a tts job shows Before and After players", "no samples shows the empty message" | Box: job TTS yang sudah COMPLETE (`s0-tts-smoke-orpheus-4` atau yang lain) memutar dua sampel | 0,5 hari |
| T2 | Fork trainer TTS (nanti) | `trainers/unsloth-tts-train/*`, `finetune.ts` | pytest helper data (ZIP 24 kHz, pemetaan kolom, gagal keras); vitest "tts uses the RantAI trainer dir and TTS_TRAINER_BRANCH" | Box: 60 langkah di dataset bukti, adapter + penanda tersimpan. **vLLM produksi mungkin harus dihentikan sementara** (pengalaman 26 Sep), jadi minta izin | 2 hari; box ±30 menit |
| T3 | Serving TTS + Playground TTS (nanti) | `docker/speech/tts_server.py` (+ tes), `src/lib/serve-speech-deployer.ts` (tts), `src/app/api/speech/speak`, `tts-panel.tsx`, kartu TTS | pytest: prompt, redistribusi kode SNAC, header WAV; vitest: speak 401/503/400 input kosong/>1000, meneruskan `audio/wav` | Box: kalimat pendek → audio terdengar jelas (manusia), latensi dicatat | 3–4 hari |
| T4 | Eval TTS (nanti) | `src/lib/tts-eval-*.ts`, `src/app/api/evals/tts/**`, `tts-eval.tsx` | runner (speak→transcribe→CER), rating 1–5 tersimpan, MOS-lite ± n, perbandingan | Box: base vs fine-tune di 30 kalimat | 2 hari |

---

## 4. Uji di box (oleh Haiku, setelah peninjau merilis dan pengguna mengizinkan)

Prasyarat oleh peninjau:
- Rilis `v0.60.0` (atau berikutnya). Ganti `rantai-frontend` dan `rantai-deployer`, simpan container lama untuk
  rollback (`rantai-frontend-v0.59.x`, `rantai-deployer-v0.59.x`).
- Trainer `whisper-asr-train` sudah ada di `main` (di-push) atau `ASR_TRAINER_BRANCH` di-set.
- ZIP demo dibangun dengan `scripts/speech/make_demo_dataset.py` dan tersedia di mesin penguji.

Setiap langkah: catat waktu, `MemAvailable` sebelum/sesudah langkah berat, dan hasil. Hentikan dan laporkan bila
`MemAvailable` < 8 GiB. Jangan menyentuh container produksi (`rantai-vllm-*`, `rantai-sglang-*`, socratic,
ugm-kb, agents).

1. **Login + halaman**: Playwright `tests/speech.spec.ts` dan `ui-coverage.spec.ts` lulus. `/playground?tab=speech`,
   `/deploy?tab=speech`, `/evals` → Advanced → Speech (ASR) terbuka tanpa error konsol.
2. **Dataset**: unggah `fleurs-id-train-smoke.zip` (purpose ASR) → lolos, pemutar di detail berbunyi. Unggah
   `fleurs-id-broken.zip` → ketiga masalah dilaporkan per baris dan unggah diblok (karena > 2%). Unggah
   `fleurs-id-train.zip` → 1.000 + 100 baris.
3. **Smoke training**: Fine-tune → Speech recognition, base `openai/whisper-small`, dataset smoke, `max_steps` 5
   → COMPLETE. Log memuat "ASR eval before", "ASR eval after", "Model saved". Artifact `asr_eval.json` ada.
4. **Run demo**: dataset `fleurs-id-train`, 2 epoch, LoRA default → COMPLETE. Catat menit, `gpu peak`,
   `wer_before`/`wer_after`. Harapan: after < before.
5. **Deploy base**: Deploy → Speech → Hugging Face `openai/whisper-small`, nama `whisper-small`, gpuUtil 0,05 →
   Ready ≤ 10 menit. `GET /api/speech/engines` memuat model itu.
6. **Playground**: unggah satu WAV dari `fleurs-id-test-mini.zip` → transkrip tampil dengan RTF. Tes rekam mikrofon
   (Playwright `--use-fake-device-for-media-stream`) → permintaan terkirim tanpa error. Penilaian kata dilakukan
   manusia, tidak diwajibkan.
7. **Eval base**: Evals → Speech (ASR): unggah `fleurs-id-test-mini.zip` (set `fleurs-mini`) lalu
   `fleurs-id-test.zip` (set `fleurs-test`). Run `whisper-small` di `fleurs-test` → done. Catat WER/CER.
8. **Deploy fine-tune**: Switch model → sumber Fine-tune → job dari langkah 4, nama `whisper-small-id` → Ready.
9. **Eval fine-tune** di `fleurs-test` → done. **Bandingkan** dengan langkah 7: verdict harus `better` (interval
   ΔWER seluruhnya < 0). Bila tidak, laporkan angka tanpa mengubah apa pun.
10. **Gateway** (bila S7 dirilis dan `rantai-gateway-speech` dinyalakan peninjau): `curl -F file=@x.wav -F
    model=whisper-small-id -H "Authorization: Bearer <key>" http://<box>:11442/v1/audio/transcriptions` → 200
    dengan `text`. Tanpa key → 401. `model=nope` → 403.
11. **Kebersihan**: Stop ASR dari UI → container berhenti dan `MemAvailable` kembali (±). Hapus set eval mini bila
    diminta. `scripts/e2e.js` di container frontend: area Speech semuanya OK.
12. **T1** (bila dirilis): buka job TTS yang COMPLETE → Before/After berbunyi.

Laporan Haiku: tabel langkah (OK/GAGAL, angka, waktu), WER base vs fine-tune dengan interval, dan semua penyimpangan.

---

## 5. Aturan untuk eksekutor

- Commit dengan `git -c user.name="Idham Multazam" -c user.email="idhammultazam7@gmail.com"`.
  **Tanpa baris `Co-Authored-By` atau atribusi Claude** di commit.
- Jangan push, jangan tag, jangan rilis, jangan sentuh box (Portainer, deployer, container apa pun). Fase 0 dan §4
  bukan tugas eksekutor.
- `backend/` (Transformer Lab) **jangan diubah**. Trainer galeri hanya dibaca/disalin.
- Jangan mencetak secret/token/password apa pun (termasuk `HF_TOKEN`).
- Next.js di repo ini versi 16 dengan perubahan besar. Baca panduan terkait di `node_modules/next/dist/docs/`
  sebelum menulis route (multipart `req.formData()`, streaming `Response`) atau mengubah `next.config.ts`.
  `src/proxy.ts` adalah pengganti middleware, dan body proxy dibatasi `proxyClientMaxBodySize` "110mb".
- Ikuti pola yang ada:
  - backend dan penyimpanan: `guardApi`, `createJsonDirStore`/`atomicWrite`/`dataDir`, `engineDeployerCall` +
    `DeployerPath`, `acquireEngineOp`/`releaseEngineOp`, `runHostScript`;
  - UI: `SegmentedTabs`/`useUrlTab`, komponen di `src/components/ui`;
  - tes: tes di samping berkas.
- Jangan menambah dependensi npm baru (fflate sudah ada; WebAudio bawaan browser). Python trainer: hanya paket
  di §2.5.
- Node ≥ 20 wajib (lokal v18 terlalu tua). Bila
  `/tmp/claude-1000/-media-idham-Data-Project-NQRust-LLMOps/e00fa67a-2d54-4bbb-8594-af6a98df45ad/scratchpad/node/node-v22.11.0-linux-x64/bin`
  ada, pakai dengan `PATH=<itu>:$PATH NODE_OPTIONS=--experimental-require-module`. Bila tidak, unduh Node 22 LTS
  ke scratchpad sendiri.
- Python: `python -m pytest trainers/whisper-asr-train` dan `python -m pytest scripts/speech` tanpa torch.
- Tulis berkas lewat editor, bukan heredoc (jebakan escaping, `ARSITEKTUR.md` §9). Setelah menulis validator,
  uji dulu dengan kasus yang wajib ditolak.
- Tambah entri `AI_KNOWLEDGE_LOG.md` (append-only, UTC+7) per tahap: tugas, tindakan, berkas, hasil, langkah berikut.
- Bila ada asumsi di rencana ini yang ternyata salah di kode atau pustaka (tanda **[verifikasi]**, nama fungsi,
  bentuk respons vLLM), ikuti kenyataannya, catat penyimpangannya di log, dan laporkan di akhir.
- UI berbahasa Inggris seperti halaman lain, tanpa jargon internal. Tidak ada data atau tombol palsu: fitur yang
  belum ada tidak ditampilkan.

---

## 6. Risiko

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Memori box mepet (unified, swap penuh, CUDA OOM sporadis) | Deploy ASR atau training gagal; produksi terganggu | `gpuUtil` kecil (0,05), guardrail 8 GiB, satu operasi engine sekaligus, training di jam sepi, rollback otomatis. TTS (T2/T3) butuh izin untuk menghentikan vLLM sementara |
| vLLM nightly tidak mendukung Whisper / dependensi audio hilang | S4 tidak bisa | Fase 0.2–0.3 sebelum S4; rencana B (D1) server Transformers di image yang sama dengan API identik |
| Rantai dependensi trainer patah di aarch64 (pengalaman TTS: 6 lapis) | Job gagal saat setup | Stack yang sudah terbukti (torch cu130 + transformers 5.17), tanpa torchcodec/librosa, smoke `max_steps` 5 dulu |
| FLEURS berbasis skrip / tata letak berkas berbeda | Skrip demo gagal | Unduh berkas mentah dengan `hf_hub_download`; Fase 0.6 memastikan nama berkas |
| Normalisasi teks tidak adil (angka "2026" vs "dua ribu dua puluh enam", singkatan) | WER terlihat buruk tanpa sebab nyata | Normalisasi sama untuk base dan fine-tune, perbandingan berpasangan, batasan dicatat di UI ("numbers are compared as written") |
| Tumpang-tindih train/test | Klaim perbaikan palsu | Split resmi FLEURS; tes skrip `test_test_rows_never_in_train` |
| Audio pribadi pengguna di Playground | Privasi | Tidak disimpan; trace tanpa audio/teks; body log gateway tanpa audio |
| Unggahan besar | Waktu dan memori browser | Normalisasi satu klip sekaligus, batch ≤ 20 MB, batas 2 GB |
| Lisensi dataset suara | Distribusi ulang | ZIP tidak di-commit; FLEURS CC-BY (atribusi di dokumen); Elise **[verifikasi]** |
| Kualitas TTS bahasa Indonesia dengan Orpheus (base Inggris) | Demo TTS kurang meyakinkan | TTS ditandai "nanti"; yang dibuktikan adalah pipeline-nya, bukan kualitas bahasa Indonesia; butuh rekaman sendiri |
| `rc-audio2` berisi pekerjaan yang hilang dari git | Kerja ganda | Fase 0.1 menanyakan asalnya sebelum S2 |
