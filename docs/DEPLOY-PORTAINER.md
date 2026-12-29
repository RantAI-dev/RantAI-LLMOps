# Memasang RantAI-LLMOps lewat Portainer

Panduan ini menggambarkan susunan yang benar-benar berjalan di kotak UGM per
**25 September 2026**, bukan rancangan awalnya. Bagian "Jebakan" di akhir berisi
hal-hal yang sudah pernah memakan waktu berjam-jam; bacalah sebelum menyentuh
apa pun di server yang sedang dipakai.

## Yang berjalan di sana

Delapan layanan, bukan tiga seperti versi pertama dokumen ini.

```
  frontend             :3000    satu-satunya pintu untuk pengguna
    │ INFERENCE_BASE_URL → rantai-backend:8339
    │ OLLAMA_BASE_URL    → ollama:11434
    │ VLLM_BASE_URL      → vllm4b:8000
    ▼
  rantai-backend       :8339    orkestrasi pekerjaan, mesin berkas, sidecar GPU
  ollama               (tanpa port host — sengaja)
  vllm / vllm4b        (tanpa port host — sengaja)
  rantai-gateway       :11435 → ollama          klien luar, wajib kunci
  rantai-gateway-vllm  :11436 → vllm4b          DIHENTIKAN 13 Nov 2026 (upstream sudah tidak ada)
  rantai-gateway-8b    :11438 → vllm8b          RantAI Agents (Elise API untuk UGM), wajib kunci
```

Ollama **tidak** dipublikasikan ke jaringan: ia tanpa autentikasi dan melayani
setiap model yang pernah ditarik. Klien luar — RantAI Agents, misalnya — masuk
lewat gerbang, yang memaksa kunci API dan daftar-izin model.

> **`vllm4b` tidak ikut naik secara otomatis.** Layanan itu berada di balik
> `profiles: ["vllm4b"]`, jadi `docker compose up` biasa melewatinya. Di kotak
> UGM ia dijalankan terpisah dari tumpukan, dan begitu pula
> `rantai-gateway-vllm` — keduanya tidak punya label compose. Menaikkan ulang
> tumpukan tidak akan menyentuh keduanya.

---

## Prasyarat

- **Portainer** mengelola host Docker.
- **NVIDIA Container Toolkit** agar kontainer melihat GPU.
- **Kontainer istimewa tidak wajib.** Entrypoint backend mematikan bwrap secara bawaan; untuk sandbox bwrap yang
  lebih ketat, beri backend `privileged: true` dan `RANTAI_SANDBOX=1`.
- **Ruang kosong ≥ 60 GB.** Citra backend ~5 GB, dan volumenya tumbuh menjadi
  ~15–20 GB setelah pemasangan pertama. Penggabungan adapter menambah lagi:
  satu model 4B menjadi **8,1 GB** per adapter.

---

## 1. Membangun citra

Terbitkan **GitHub Release**; alur kerja `ghcr.yml` membangun keduanya
ke GHCR, **hanya untuk arm64** (runner `ubuntu-24.04-arm`, `platforms: linux/arm64`). Box x86_64 perlu membangun
image sendiri; lihat [INSTALLATION_GUIDE.md](INSTALLATION_GUIDE.md). Alur itu dipicu **hanya oleh rilis** — sebuah push
biasa tidak membangun apa pun.

- `ghcr.io/rantai-dev/rantai-llmops-fe`
- `ghcr.io/rantai-dev/rantai-llmops-backend`

---

## 2. Menaikkan tumpukan

Portainer → **Stacks → Add stack → Web editor**, tempel
[`docker-compose.portainer.yml`](../docker-compose.portainer.yml). Isi variabel
lingkungan berikut:

| Variabel | Nilai |
|---|---|
| `TRANSFORMERLAB_JWT_SECRET` | `openssl rand -hex 32` |
| `TRANSFORMERLAB_REFRESH_SECRET` | `openssl rand -hex 32` (berbeda dari di atas) |
| `APP_PASSWORD` | kata sandi antarmuka web |
| `AUTH_SECRET` | `openssl rand -hex 32` |
| `INFERENCE_MODEL` | model obrolan bawaan — **harus ada di Ollama** |
| `GATEWAY_API_KEYS` | kunci untuk gerbang Ollama (11435) |
| `GATEWAY_VLLM_API_KEYS` | kunci untuk gerbang vLLM (11436) |
| `GATEWAY_VLLM_ALLOWED_MODELS` | daftar-izin, mis. `base,askv6,learn,practice` |
| `HF_TOKEN` | opsional, untuk model bergerbang |
| `DUO_GATEWAY_URL`, `DUO_GATEWAY_TOKEN` | opsional: gateway Rantai-Aql untuk halaman Duo, mis. `http://rantai-aql:8080` dan salah satu tokennya (`NAFS_AUTH_TOKENS`) |
| `DUO_DEPLOYER_URL`, `DUO_DEPLOYER_TOKEN` | opsional: Duo deployer untuk tab *Models* di `/duo`, mis. `http://duo-deployer:8097` dan token acak ≥ 24 karakter (sama di frontend dan `duo-deployer`); kosong = tab *Models* hanya baca |
| `EDGE_LINK_SECRET` | opsional: `openssl rand -hex 32`; menandatangani link unduh export fine-tune (1 jam) untuk tab *CPU / Edge*. Kosong = diturunkan dari `AUTH_SECRET` |
| `PUBLIC_BASE_URL` | opsional: alamat aplikasi yang bisa dijangkau mesin edge, mis. `https://llmops.example.org`; dipakai di perintah pasang. Kosong = dari header `Host` |
| `EDGE_ALLOW_INTERNAL` | opsional: `true` mengizinkan registri mesin edge mem-probe alamat privat/loopback. Default mati (alamat internal ditolak, mencegah SSRF); nyalakan hanya untuk uji di LAN lalu matikan lagi |
| `INFERENCE_API_KEY` | kosongkan dulu — diisi pada langkah 4 |

> **Rahasia JWT wajib.** Tanpa keduanya backend menjawab `/` tetapi setiap
> masuk berbalas 500.

Backend menghabiskan **30–40 menit pada penyalaan pertama** untuk memasang
dirinya. Ia siap ketika lognya menulis `Uvicorn running on http://0.0.0.0:8339`.

---

## 3. Menarik model obrolan bawaan

Portainer → kontainer `ollama` → **Console**:

```sh
ollama pull qwen2.5:3b-instruct
```

Nama ini **harus sama persis** dengan `INFERENCE_MODEL`. Kalau tidak,
aplikasi menebak model mana yang dipakai, dan tebakannya bisa jatuh pada model
penyematan yang menolak obrolan.

---

## 4. Menyiapkan autentikasi backend (sekali saja)

Backend yang baru punya admin tetapi **belum punya kunci API**. Portainer →
kontainer `rantai-backend` → **Console** (`/bin/bash`):

```bash
TL=http://localhost:8339
TOKEN=$(curl -s -X POST "$TL/auth/jwt/login" \
  -d "username=admin@example.com" -d "password=admin123" \
  | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
TEAM=$(curl -s "$TL/users/me/teams" -H "Authorization: Bearer $TOKEN" \
  | sed -n 's/.*"id":"\([^"]*\)".*/\1/p' | head -1)
curl -s -X POST "$TL/auth/api-keys" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d "{\"name\":\"rantai-llmops\",\"team_id\":\"$TEAM\"}"
H=(-H "Authorization: Bearer <tempel api_key dari atas>" -H "X-Team-Id: $TEAM")
curl -s "${H[@]}" "$TL/experiment/create?name=rantai-ft"
curl -s "${H[@]}" "$TL/experiment/create?name=rantai-eval"
```

Otomatisasinya ada di
[`scripts/bootstrap-tl-auth.sh`](../scripts/bootstrap-tl-auth.sh).

## 5. Memasang kunci ke antarmuka

Isi `INFERENCE_API_KEY` dengan kunci dari langkah 4, lalu naikkan ulang.

## 6. Selesai

Buka `http://<host>:3000`.

---

# Jebakan

Setiap butir di bawah ini pernah benar-benar terjadi.

## Backend di box: `rantai-llmops-backend:fix5` (sejak 12 November 2026)

`fix5` = `fix3` + tiga skrip export/merge dari `main` (cabang vision-language, tipe GGUF termasuk Q4_K_M/Q5_K_M), tanpa
perubahan lain; dibangun di box dengan Dockerfile dua baris (`FROM rantai-llmops-backend:fix3` + `COPY` ke `/opt/rantai/serve/`).
Entrypoint menyalin skrip itu ke `/root` setiap start, jadi skrip baru hanya sampai ke backend lewat image. Cadangan:
`rantai-backend-fix4` dan `rantai-backend-fix3` (berhenti). Jalan mundur: hentikan `rantai-backend`, ganti namanya, ganti nama
cadangan kembali, jalankan. `llama-quantize` (untuk K-quant) dibangun sekali di `~/.transformerlab/llama.cpp/build` (volume TL).

Image backend resmi dari GHCR (v0.45.x) **belum** dipakai: `fix3` adalah image lokal yang isinya tidak sepenuhnya tercatat di
repo, jadi beralih ke image GHCR perlu diuji dulu di kontainer terpisah (lihat bagian berikut).

## Backend dipaku pada digest — jangan naikkan tanpa rencana

Berkas compose memaku backend pada `@sha256:d4c323…`, bukan `:latest`. Ini
disengaja.

Pada **21 Juli 2026** backend naik versi, versi barunya membawa skema basis data
baru, `INFERENCE_API_KEY` yang lama menjadi tidak sah, dan **setiap daftar
berbalik nol**. Selama berjam-jam itu terbaca sebagai kehilangan data permanen,
padahal berkasnya tidak pernah berpindah.

Menaikkan backend **boleh**, tetapi urutannya: naikkan → jalankan ulang langkah
4 → simpan kunci baru → naikkan ulang. Yang tidak boleh adalah membuat ulang
kontainernya dari `:latest` tanpa langkah itu.

## Memperbarui hanya antarmuka

Cara yang dipakai sehari-hari, karena tidak menyentuh backend:

1. Tarik `ghcr.io/rantai-dev/rantai-llmops-fe:latest`
2. Salin **seluruh** konfigurasi kontainer yang sedang berjalan (env, port,
   volume, jaringan, **dan label `com.docker.compose.*`** — tanpa label itu
   tumpukan kehilangan jejak kontainernya)
3. Ganti nama yang lama, hentikan, buat yang baru dengan citra baru, jalankan
4. Hapus yang lama setelah yakin

Panggilan yang mengubah keadaan di Portainer ditolak dua kali: sekali karena
tidak ada `Referer`, sekali lagi karena tidak ada token CSRF. Tokennya datang
pada balasan GET mana pun sebagai tajuk `x-csrf-token`.

## Daftar-izin gerbang yang kosong berarti IZINKAN SEMUA

Kebalikan dari kunci API, yang kosong berarti tolak semua.

```
GATEWAY_API_KEYS        kosong → tolak semua   (gagal-tertutup)
GATEWAY_ALLOWED_MODELS  kosong → IZINKAN SEMUA (gagal-terbuka)
```

Kalau `GATEWAY_VLLM_ALLOWED_MODELS` terhapus saat menaikkan ulang, adapter
`grading` — yang sengaja ditutup — ikut terbuka untuk klien luar.

## Dua gerbang, dua kumpulan kunci

| Gerbang | Port | Ke | Kuncinya dari |
|---|---|---|---|
| `rantai-gateway` | 11435 | Ollama | `GATEWAY_API_KEYS` |
| `rantai-gateway-vllm` | 11436 | vllm4b (dihentikan) | `GATEWAY_VLLM_API_KEYS` |
| `rantai-gateway-8b` | 11438 | vllm8b (`rantai-vllm-8b`) | variabel lingkungan kontainer |
| `rantai-gateway-peregrine` | 11441 | Peregrine (`rantai-peregrine`), profil `peregrine` | `GATEWAY_PEREGRINE_API_KEYS` (ada di compose, belum dibuat di box) |
| `rantai-gateway-speech` | 11442 | ASR Whisper (`rantai-asr`) dan TTS (`rantai-tts`), keduanya dibuat deployer, profil `speech` | `GATEWAY_SPEECH_API_KEYS` (di box dibuat 11 Des 2026 lewat Portainer API, bukan compose: image `rantai-gateway:v0.61.0`, kunci hanya di env kontainer, allowlist `whisper-small-id,mms-tts-ind,mms-tts-ind-ft`) |

Halaman **Deployments** hanya mengelola yang 11435. Kunci untuk 11436 dan 11438 diatur
lewat variabel lingkungan dan tidak pernah tampil di antarmuka. Kunci yang satu
tidak berlaku di gerbang yang lain.

- **11438 melayani UGM, tidak langsung.** UI UGM memanggil Elise API (`:8099/api`, nginx `elise-api-docs`) yang
  meneruskan ke RantAI Agents (`:8090`); RantAI Agents yang merakit prompt (persona, kutipan, Sources, riwayat) lalu
  memanggil 11438 (adapter `ask`, `learn`, `practice` di 8B VL). Sejak 13 Nov 2026 berjalan dari image
  kecil `rantai-gateway:bodylog` (`docker/gateway/Dockerfile`) dengan log isi permintaan untuk diagnosis feedback UGM:
  volume `rantai-gateway-8b-bodylog` di `/logs`, dihapus otomatis setelah 14 hari (lihat `ARSITEKTUR.md`). Rollback:
  kontainer `rantai-gateway-8b-old` (berhenti). Mematikan log: buat ulang tanpa `GATEWAY_BODY_LOG_DIR`.
- **Penempatan gambar di :11438 sejak 18 Nov 2026** (`GATEWAY_FIGURE_PLACEMENT=1`, image `rantai-gateway:figplace`):
  sumber `[FIGURE]` yang judulnya berbagi ≥2 kata dengan pertanyaan disisipkan sebagai `[figure:N]` setelah kalimat
  bersitasi pertama yang menyebutnya (atau di akhir jawaban penjelasan), bila model tidak memasang gambar sendiri.
  Lewat Elise API (Kelas 8 Tanya, "Jelaskan struktur jantung manusia"): sebelumnya 0/6 tertanam (`cited: false`,
  tampil di bawah jawaban), sesudahnya 3/3 tertanam dengan `cited: true`. Rollback: `rantai-gateway-8b-citeguard`.
- **Pemeriksa sitasi di :11438 sejak 17 Nov 2026** (`GATEWAY_CITATION_GUARD=1`, image `rantai-gateway:citeguard`):
  pada request yang system prompt-nya memuat daftar `Sources:` bernomor, `[figure:N]` yang tidak menunjuk sumber
  `[FIGURE]` dan `[n]` di luar daftar dibuang sebelum jawaban sampai ke RantAI Agents (juga saat streaming). Di 14
  jawaban UGM yang tercatat: 3 tag gambar dibuang (tidak satu pun punya sumber gambar), 0 sitasi. Jumlah yang dibuang
  tercatat di log isi (`guard`). Volume log `rantai-gateway-8b-bodylog` dipasang lewat `Mounts`. Rollback: kontainer
  `rantai-gateway-8b-bodylog` (berhenti).
- **Konteks vLLM 8B = 16.384 token sejak 16 Nov 2026** (`VLLM_MAX_MODEL_LEN`, sebelumnya 8.192). RantAI Agents memperkirakan
  3,4 karakter per token, padahal materi UGM ±2,3, sehingga prompt yang dianggap muat (16,7 ribu karakter = 7.169 token)
  ditolak 400. Dua request yang gagal 15 Nov diputar ulang dan berhasil (10.591 dan 8.793 token). KV cache 41.200 token.
  Rollback: `rantai-vllm-8b-8k` (berhenti). `rantai-sglang-8b` dimatikan permanen (restart `no`) untuk memori.
- **`ask` di 8B = v14 (multi-giliran) sejak 14 Nov 2026**, job `65a0555d`. Rollback ke v11: kontainer `rantai-vllm-8b-v11`
  (lihat `UJI-END-TO-END.md`, Tambahan 13 Nov malam).
- **11436 dihentikan 13 Nov 2026.** Upstream `vllm4b` sudah tidak ada, jadi setiap permintaan berakhir 502.
  Kontainer `rantai-gateway-vllm` disimpan dengan restart policy `no`; menyalakannya lagi tidak ada gunanya
  sebelum `GATEWAY_UPSTREAM` diarahkan ke server yang hidup.

## Gerbang suara (profil `speech`, port 11442)

`rantai-gateway-speech` adalah instance `gateway.py` di depan `rantai-asr` (vLLM + Whisper, alias jaringan `asr`).
Kontainer `rantai-asr` dibuat deployer dari **Deploy → Speech**, bukan oleh compose, jadi service ini tanpa
`depends_on`: sebelum ada model yang dideploy, permintaan berakhir 502.

```
docker compose --profile speech up -d --build rantai-gateway-speech     # image gateway harus di-build ulang (gateway.py berubah)
curl -F file=@klip.wav -F model=whisper-small -H "Authorization: Bearer <kunci>" \
     http://<box>:11442/v1/audio/transcriptions
```

- Dua jalur POST yang diteruskan: `POST /v1/audio/transcriptions` (multipart, ke `rantai-asr`) dan
  `POST /v1/audio/speech` (JSON, ke `rantai-tts`), ditambah `/v1/models`. Gateway membaca field `model` dari form
  (transkripsi) atau dari JSON (speech) untuk daftar-izin; badan multipart diteruskan apa adanya.
- **Dua upstream, satu gerbang** (sejak Speech TTS): `GATEWAY_POST_PATHS=/v1/audio/transcriptions,/v1/audio/speech`
  dan `GATEWAY_ROUTES=/v1/audio/speech=${GATEWAY_SPEECH_TTS_UPSTREAM:-http://tts:8300}` (format `path=upstream`,
  dipisah koma). Jalur tanpa entri di `GATEWAY_ROUTES` memakai `GATEWAY_UPSTREAM`. `/v1/models` digabung dari
  semua upstream tanpa duplikat; upstream yang mati dilewati (bukan 502).
- Balasan audio (`audio/wav`) diteruskan tanpa disimpan; log isi hanya mencatat `{bytes, content_type}`.
- Tanpa kunci → 401. Model di luar `GATEWAY_SPEECH_ALLOWED_MODELS` (atau tanpa field `model`) → 403. Daftar-izin
  kosong berarti semua model yang dilayani diizinkan (lihat bagian di atas).
- Log isi (`GATEWAY_BODY_LOG_DIR`) tidak pernah menyimpan audio: untuk multipart hanya `{multipart, bytes, sha256, model}`.
- Variabel: `GATEWAY_SPEECH_API_KEYS`, `GATEWAY_SPEECH_ALLOWED_MODELS`, `GATEWAY_SPEECH_UPSTREAM`
  (default `http://asr:8000`), `GATEWAY_SPEECH_TTS_UPSTREAM` (default `http://tts:8300`), `GATEWAY_SPEECH_HOST_PORT`
  (default 11442).
- **TODO box (belum diverifikasi):** image `rantai-gateway` harus di-build ulang (`gateway.py` berubah: `GATEWAY_ROUTES`,
  `/v1/models` gabungan, balasan biner) lalu `rantai-gateway-speech` dibuat ulang dengan dua env di atas.
  Uji: `curl -H "Authorization: Bearer <kunci>" -H 'Content-Type: application/json' -d '{"model":"mms-tts-ind","input":"Halo."}' http://<box>:11442/v1/audio/speech -o halo.wav`.

## Suara: kontainer `rantai-asr` dan env-nya

`rantai-asr` **tidak ada di compose**: `rantai-deployer` membuatnya dari Deploy > Speech (alias jaringan `asr`, port 8000,
`gpuUtil` bawaan 0,05). Kontainer lama saat ganti model disimpan sebagai `rantai-asr-prev`. Env:

| Env | Di mana | Bawaan |
|---|---|---|
| `SPEECH_ASR_BASE_URL`, `SPEECH_ASR_API_KEY` | frontend | kosong = `http://asr:8000/v1` bila deployer dikonfigurasi |
| `SPEECH_MAX_UPLOAD_BYTES`, `SPEECH_MAX_SECONDS` | frontend | 26214400, 600 |
| `ASR_EVAL_MAX_ROWS`, `ASR_EVAL_MAX_BYTES`, `ASR_EVAL_MAX_CLIP_BYTES` | frontend | 1000, 314572800, 10485760 |
| `ASR_TRAINER_BRANCH` | frontend | kosong (= `main`) |
| `ASR_CONTAINER_NAME`, `ASR_IMAGE`, `ASR_HEALTH_URL`, `ASR_VLLM_EXTRA_ARGS` | deployer | `rantai-asr`, image vLLM, `http://asr:8000/v1/models`, kosong |
| `ASR_WARMUP_URL`, `DEPLOYER_ASR_WARMUP_TIMEOUT_MS` | deployer | `ASR_HEALTH_URL` dengan `/models` diganti `/audio/transcriptions`, 180000 |
| `TRAINED_SCAN_TL_VOLUME` | deployer | `PEREGRINE_TL_VOLUME`, lalu `rantai-llmops_tl_data` |

**Pencari model terlatih tidak lagi lewat sidecar backend.** Daftar model suara (`rantai_speech.json`) dan adapter LoRA
(`adapter_config.json`) dibaca **deployer**: `GET /models/trained/speech` dan `/models/trained/adapters` menjalankan
satu kontainer pembantu sekali pakai (`curlimages/curl`, volume TL **read-only**, tanpa jaringan, nama
`rantai-trained-scan-<jenis>`, dihapus sesudahnya; hasil di-cache 30 detik). Allowlist sidecar
(`docker/backend/export-server.py`) tidak diubah, dan image backend tidak perlu dibangun ulang. Tanpa deployer di mode
`HOST_RUNNER=sidecar`, Deploy > Speech menampilkan pesan "Finding saved models needs rantai-deployer" (bukan daftar kosong).
Setelah deploy, deployer mengirim satu transkripsi uji (1 detik hening); gagal atau lewat batas waktu = rollback ke `rantai-asr-prev`.
Kontainer pembantu tidak terlihat oleh token Portainer; periksa lewat `GET /api/serve/speech/models?details=1`.

Memperbarui antarmuka dan deployer sekaligus (rilis yang membawa Speech): ganti **dua** kontainer, `rantai-frontend` dan
`rantai-deployer`, dengan cara "Memperbarui hanya antarmuka" di atas; simpan yang lama sebagai rollback.

## Suara: kontainer `rantai-tts` (teks ke suara)

`rantai-tts` juga **tidak ada di compose**: `rantai-deployer` membuatnya dari Deploy > Speech > Text to speech (alias
jaringan `tts` dan `rantai-tts`, port 8300). Isinya server Python kecil (`docker/speech/tts_server.py`, dikirim ke
kontainer lewat env `TTS_SERVER_PY`) yang dijalankan di image vLLM yang sama, **di CPU**, dengan `torch` +
`transformers` (`VitsModel`). Sampai tiga suara dalam satu kontainer; kontainer lama disimpan sebagai `rantai-tts-prev`.
Memori dibatasi `TTS_MEMORY_LIMIT_BYTES` (bawaan 4 GiB, `MemorySwap` disamakan) dan dihitung dalam kapasitas host.

API: `POST /v1/audio/speech` `{model, input, speed?, seed?}` membalas `audio/wav` (16 kHz mono). Angka ditulis sebagai
kata ("25 ribu rupiah"), `%` menjadi "persen", karakter di luar kosakata dibuang dan dihitung (header `X-Dropped-Chars`).

| Env | Di mana | Bawaan |
|---|---|---|
| `SPEECH_TTS_BASE_URL`, `SPEECH_TTS_API_KEY` | frontend | kosong = `http://tts:8300/v1` bila deployer dikonfigurasi |
| `TTS_EVAL_MAX_ROWS` | frontend | 500 |
| `TTS_TRAINER_BRANCH` | frontend | kosong (= `main`) |
| `TTS_CONTAINER_NAME`, `TTS_IMAGE`, `TTS_HEALTH_URL` | deployer | `rantai-tts`, image vLLM, `http://tts:8300/health` |
| `TTS_MEMORY_LIMIT_BYTES` | deployer | 4294967296 |
| `TTS_WARMUP_URL`, `DEPLOYER_TTS_HEALTH_TIMEOUT_MS`, `DEPLOYER_TTS_WARMUP_TIMEOUT_MS` | deployer | `http://tts:8300/v1/audio/speech`, lihat `.env.example` |
| `GATEWAY_SPEECH_TTS_UPSTREAM` | compose | `http://tts:8300` |

Endpoint deployer: `GET /engines/tts/status`, `POST /engines/tts/deploy`, `POST /engines/tts/stop`. Setelah deploy,
deployer menyintesis "Halo." untuk tiap model; gagal = rollback ke `rantai-tts-prev`.

**Lisensi.** Model MMS-TTS (`facebook/mms-tts-ind`) berlisensi CC-BY-NC 4.0 dan data SEACrowd `indspeech_news_tts`
CC-BY-NC-SA 4.0: hanya untuk demo/internal, bukan komersial. Pernyataan ini juga tampil di dialog Deploy.

**TODO box (belum diverifikasi):** probe Fase 0.4 (image vLLM dengan transformers 5.6.0 memuat `VitsModel`; ukur RTF dan
RSS), waktu muat beberapa suara bersamaan dengan Whisper hakim, dan ambang bendera eval TTS (`TTS_THRESHOLDS`).

## GPU bisa lepas dari kontainer yang sedang berjalan

Terjadi **dua kali pada 24 September**. Gejalanya:

- Halaman Compute menampilkan nol GPU
- `nvidia-smi` di dalam kontainer: `Failed to initialize NVML`
- `/dev/nvidia*` tetap ada dan izinnya `rw`, tetapi membukanya ditolak
- Proses yang **sudah** memegang GPU (vLLM) terus melayani
- Setiap pekerjaan **baru** mati dengan `No CUDA GPUs are available`

Yang terjadi: pengendali cgroup mencabut akses perangkat dari kontainer yang
sedang hidup. **Obatnya: jalankan ulang kontainer itu.** Pemicunya belum
teridentifikasi — untuk itu perlu log host (`journalctl -u docker`), bukan
Portainer.

Kalau pekerjaan GPU tiba-tiba selalu gagal, periksa `nvidia-smi` **di dalam**
kontainer sebelum mencurigai aplikasinya.

Terulang **7 November** dan **11 November 2026** di `rantai-backend` (Transformer Lab), dan sekali terlihat juga
di `rantai-vllm-8b` lama. Gejala di LLMOps: `/api/finetune/submit` menjawab 503 ("The GPU is present but this
container cannot reach the driver"). Rutin yang dipakai: pastikan tidak ada job TL yang aktif, lalu **restart
`rantai-backend`** (tidak perlu dibuat ulang). Kontainer yang baru dibuat atau di-restart mendapat GPU lagi.
Dugaan (belum dibuktikan): Docker dengan driver cgroup systemd kehilangan aturan perangkat GPU setiap kali host
menjalankan `systemctl daemon-reload`; perbaikannya di host (admin), misalnya driver cgroup `cgroupfs` atau
memasang `/dev/nvidia*` secara eksplisit.

## Menggabungkan adapter 4B memakan 8 GB dan lebih dari 20 menit

Evaluasi pada hasil penyetelan mengharuskan adapter digabung ke model dasar
lebih dulu, dan hasilnya disimpan di `~/.transformerlab/rantai_merged/`.

| Model | Hasil gabungan |
|---|---|
| 0.5B | 958 MB |
| **4B** | **8,1 GB** |

Percobaan **pertama** pada adapter 4B baru akan gagal: penggabungan berlangsung
lebih lama daripada batas sabar sidecar, sehingga antarmuka melaporkan galat
walaupun prosesnya terus berjalan di latar. Percobaan **kedua** berhasil, karena
hasilnya sudah tersimpan.

Folder itu **tidak dibersihkan sendiri**.

## Berkas compose bukan satu-satunya kebenaran

`vllm4b` dan `rantai-gateway-vllm` berjalan **di luar tumpukan** dan tidak punya
label compose. Menaikkan ulang tumpukan tidak menyentuh keduanya — baik itu
menguntungkan (konfigurasi vLLM tidak terhapus) maupun merepotkan (perubahan
pada berkas compose tidak sampai ke sana).

**`rantai-vllm-8b` (produksi, di luar tumpukan) membawa batas gambar sejak 7 November 2026.** Kontainernya dibuat
ulang dari konfigurasi lama dengan dua flag tambahan di perintah `vllm serve`:

```
--limit-mm-per-prompt '{"image":4}' --mm-processor-kwargs '{"max_pixels":1048576}'
```

Flag itu hanya ada di kontainer. Kalau `rantai-vllm-8b` dibuat ulang (dari Portainer atau dari compose), **salin
perintahnya apa adanya** atau isi `VLLM_LIMIT_MM_IMAGES=4` dan `VLLM_MAX_IMAGE_PIXELS=1048576` di layanan compose yang
setara; tanpa itu batasnya hilang tanpa pesan. Kontainer sebelum perubahan disimpan berhenti sebagai
`rantai-vllm-8b-prev` (jalan mundur: hentikan `rantai-vllm-8b`, ganti namanya, ganti nama `-prev` kembali, jalankan).

**SGLang dengan base Gemma-3 VL** butuh `--enable-multimodal`; tanpa flag itu SGLang menolak setiap gambar dengan 400
"Model only supports text input". Entrypoint SGLang di LLMOps memberinya sejak v0.45.0. Kontainer `rantai-sglang-8b`
(Qwen3-VL) tidak terpengaruh: multimodal Qwen3-VL menyala secara bawaan.

**`rantai-frontend` harus memasang volume bernama `rantai-llmops_ui_data` di `/data`.** Image frontend mendeklarasikan
`VOLUME /data`, jadi kontainer yang dibuat ulang lewat API Docker tanpa mount eksplisit mendapat volume anonim kosong
tanpa pesan apa pun. Itu terjadi pada v0.46.0 (17–18 Nov 2026): aplikasi tidak melihat prompt, riwayat eval, decision
eval, pengaturan, dan konfigurasi gateway LLMOps, walau datanya tetap utuh di `ui_data`. Sejak v0.47.0 (18 Nov) mount itu
eksplisit (`Mounts: [{Type: volume, Source: rantai-llmops_ui_data, Target: /data}]`); log job yang sempat tertulis di
volume anonim (`68002b58…`, tidak dihapus) disalin ke `ui_data` tanpa menimpa. Rollback: `rantai-frontend-v0.46.0`
(berhenti, restart no). Periksa setelah membuat ulang: `/api/prompts` harus mengembalikan prompt yang ada.

**Sandbox kode gateway Rantai-Aql (`rantai-aql`).** Pemeriksa kode (HumanEval, MBPP) menolak menjalankan kode bila
namespace user/mount/PID tidak bisa dibuat (fail closed), sehingga semua jawaban kode tercatat salah. Kontainer sekarang
dibuat tanpa `seccomp=unconfined`/`apparmor=unconfined`; GSM8K tidak terpengaruh.

**Duo deployer (`rantai-duo-deployer`, profil `duo`).** Tab *Models* di `/duo` mengganti model atau adapter di
balik System 1/System 2 (`aql-s1`, `aql-s2`). Itu butuh Docker socket, yang setara akses root ke host, jadi socket
**tidak** dipasang di frontend (port 3000 terbuka dengan satu password bersama). Socket hanya ada di kontainer kecil
`duo-deployer`: image frontend yang sama dengan perintah `node deployer/duo-deployer.cjs`, tanpa port yang dibuka ke
host, di jaringan `llmops` (harus satu jaringan dengan `aql-s1`/`aql-s2`). Ia hanya menerima `GET /status`,
`POST /deploy` (model Hugging Face `owner/name` dan adapter di bawah `/root/.transformerlab`), dan `POST /rollback`
dengan `Authorization: Bearer $DUO_DEPLOYER_TOKEN`; jalur lain 404. Pemegang token hanya bisa mengganti model kedua
peran itu, bukan membuat kontainer sembarang. Menyalakan: buat token (`openssl rand -hex 24`), isi
`DUO_DEPLOYER_TOKEN` di frontend dan `duo-deployer`, `DUO_DEPLOYER_URL=http://duo-deployer:8097` di frontend, lalu
`docker compose --profile duo up -d duo-deployer frontend`. Mematikan: hentikan `rantai-duo-deployer` (tab *Models*
kembali hanya baca).

**Model Inspector terpisah (`rantai-model-inspector`, profil `deployer` / `duo`).** Tab *Inspect* di
`/models/[...id]` dan probe diagnostik di `/settings` membaca header & tile bobot GGUF/SafeTensors secara
read-only langsung dari volume model bernama. Agar parser biner tidak berbagi proses maupun izin root-setara
dengan Docker socket milik `rantai-deployer`, jalankan kontainer terpisah `rantai-model-inspector` (sudah
terdefinisi di `docker-compose.portainer.yml`): image frontend yang sama dengan perintah
`node deployer/deployer.cjs`, **tanpa `/var/run/docker.sock`**, `read_only: true`, batas `768m` RAM / `1.0` CPU,
dan mount read-only `tl_data:/inspect/tl:ro`, `ollama_data:/inspect/ollama:ro`, `vllm_hf_cache:/inspect/hf:ro`.
Di `rantai-frontend`, set `MODEL_INSPECT_DEPLOYER_URL=http://model-inspector:8097` (memakai `DEPLOYER_TOKEN` yang
sama). Verifikasi cepat setelah deploy: buka `/settings` → **System diagnostics** dan pastikan chip
`ollama_data :ro`, `tl_data :ro`, serta `No Docker socket (isolated)` tampil hijau.

---

## Catatan lain

- **Penyimpanan:** semuanya di volume bernama `tl_data`, `ui_data`,
  `ollama_data`. Selamat dari penaikan ulang.
- **Ekspor GGUF di dalam aplikasi** memerlukan soket Docker (bind mount, mati
  secara bawaan).
- **ARM64 / GB10:** citra backend dibangun untuk arm64; pemasangan pertama
  memilih roda cu130 sendiri.
