# Arsitektur RantAI-LLMOps

Dokumen ini menjelaskan bagaimana RantAI-LLMOps disusun: frontend, backend, trainer,
dan alur job — beserta catatan keputusan teknis yang penting diketahui sebelum
mengubah apa pun.

Ditujukan untuk engineer yang akan meneruskan atau mengaudit sistem ini.

---

## Daftar Isi

1. [Gambaran umum](#1-gambaran-umum)
2. [Frontend](#2-frontend)
3. [Backend](#3-backend)
4. [Trainer](#4-trainer)
5. [Alur job training](#5-alur-job-training)
6. [Serving](#6-serving)
7. [Status fitur](#7-status-fitur)
8. [Keputusan teknis](#8-keputusan-teknis)
9. [Jebakan yang sudah pernah menggigit](#9-jebakan-yang-sudah-pernah-menggigit)
10. [Gambar dan VLM](#10-gambar-dan-vlm)

---

## 1. Gambaran umum

RantAI-LLMOps adalah antarmuka web untuk siklus hidup model bahasa: impor model dan
dataset, fine-tune, evaluasi, ekspor, lalu serving — semuanya di infrastruktur sendiri.

Sistemnya terdiri dari tiga lapis:

```
┌─────────────────────────────────────────────────────────┐
│  Frontend — Next.js 16 (App Router)                     │
│  UI + BFF. Tidak pernah memanggil GPU langsung.         │
└────────────────────────┬────────────────────────────────┘
                         │ HTTP
┌────────────────────────┴────────────────────────────────┐
│  Backend — Transformer Lab (vendored, Python)           │
│  Job, dataset, model registry, compute provider.        │
└────────────────────────┬────────────────────────────────┘
                         │ meluncurkan job
┌────────────────────────┴────────────────────────────────┐
│  Trainer + Engine — Unsloth / TRL, vLLM / Ollama        │
│  Berjalan di GPU. Trainer di-clone per job dari repo.   │
└─────────────────────────────────────────────────────────┘
```

Prinsip yang dipegang: **frontend tidak pernah bicara langsung ke GPU.** Semua
orkestrasi lewat backend, sehingga mengganti engine atau memindahkan compute tidak
menyentuh UI.

---

## 2. Frontend

Next.js 16 dengan App Router (`src/proxy.ts` menggantikan middleware). Berperan ganda sebagai UI dan sebagai BFF
(*backend for frontend*) — route di `src/app/api/*` meneruskan permintaan ke backend
sambil menyembunyikan kredensial dari browser.

### Struktur

```
src/
  app/
    (app)/          halaman aplikasi (butuh login)
    login/          halaman masuk
    api/            BFF — 20 route group
  modules/          17 modul fitur, satu folder per domain
  components/       komponen bersama + primitives UI
  lib/              klien backend, store, util, status fitur
  hooks/            hook lintas modul
```

### Modul

Satu folder per domain, masing-masing berisi `components/`, `hooks/`, `lib/`, dan
`index.ts` sebagai permukaan publiknya:

| Modul | Isi |
|---|---|
| `auth` | Login, sesi |
| `hub` | Impor model & dataset dari Hugging Face |
| `datasets` | Kelola dataset |
| `finetune` | Konfigurasi run, monitor training, bandingkan run |
| `evals` | Evaluasi dan riwayat skor |
| `model-registry` | Daftar model dan adapter |
| `serve` | Konfigurasi serving |
| `playground` | Chat langsung ke engine |
| `prompts` | Registry prompt |
| `traces` | Observabilitas permintaan |
| `tasks` | Daftar job |
| `compute` | Provider dan sumber daya |
| `generations`, `settings`, `llm-ops` | Pendukung |

### BFF

Route di `src/app/api/` sengaja tipis: validasi masukan, panggil backend, bentuk
ulang respons. Logika domain tinggal di backend.

Konfigurasi koneksi ada di `src/lib/inference.ts` dan **hanya dibaca di server** —
variabelnya bukan `NEXT_PUBLIC`, jadi tidak pernah sampai ke browser:

| Variabel | Arti |
|---|---|
| `INFERENCE_BASE_URL` | Endpoint engine, kompatibel OpenAI |
| `INFERENCE_API_KEY` | Bearer token |
| `INFERENCE_TEAM_ID` | Header `X-Team-Id` untuk auth multi-tenant Transformer Lab |
| `INFERENCE_MODEL` | Nama model default |
| `INFERENCE_STREAM` | Matikan bila engine punya SSE yang rusak |

Karena BFF bicara ke **engine mana pun yang kompatibel OpenAI**, mengganti engine
cukup mengubah URL:

```
Ollama            → http://localhost:11434/v1
llama.cpp         → http://localhost:8080/v1
Transformer Lab   → http://localhost:8338/v1
vLLM              → http://vllm:8000/v1
```

---

## 3. Backend

Transformer Lab, **disalin apa adanya** ke `backend/` dan diperlakukan seperti
dependensi hulu.

| | |
|---|---|
| Sumber | `transformerlab/transformerlab-app` (folder `/api`) |
| Rilis | v0.40.0 (paket api 0.27.0) |
| Disalin | 15 Juni 2026 |
| Lisensi | AGPL-3.0 |
| Port | 8338 |

### Kenapa disalin, bukan dijadikan dependensi

Ini scaffolding sementara. Rencananya backend ini **akan ditulis ulang dalam Rust**,
jadi ia diperlakukan seperti pustaka pihak ketiga: **konfigurasi, jangan modifikasi.**
Semakin sedikit yang diubah, semakin mudah menyinkronkan ulang atau menggantinya.

Aturan praktisnya: kalau sebuah perilaku bisa diatur lewat parameter atau env,
lakukan itu. Mengedit `backend/` adalah pilihan terakhir.

### Yang disediakan backend

- Job: buat, jalankan, pantau, baca log
- Dataset dan model registry
- Compute provider — orkestrasi GPU lokal maupun remote
- Auth multi-tenant, dengan header `X-Team-Id`
- Permukaan inferensi kompatibel OpenAI di `/v1`

Catatan penomoran: rute orkestrasi ada di root (`/experiment`, `/model`, `/jobs`),
sedangkan `/v1` khusus permukaan inferensi. `TL_ROOT` di `inference.ts` adalah base
tanpa `/v1`, dipakai bersama oleh helper orkestrasi.

---

## 4. Trainer

Trainer **tidak ikut di dalam backend.** Ia hidup di repo ini pada
`trainers/unsloth-llm-train/`, dan Transformer Lab meng-clone-nya per job.

| Berkas | Isi |
|---|---|
| `task.yaml` | Kontrak job: repo, direktori, setup, run, parameter default |
| `train.py` | Skrip training: memuat model, memasang LoRA, menjalankan SFT |

### Kontrak job

```yaml
github_repo_url: https://github.com/RantAI-dev/RantAI-LLMOps
github_repo_dir: trainers/unsloth-llm-train
resources:
  accelerators: "NVIDIA:1"
setup: "uv pip install unsloth transformers torch datasets huggingface-hub wandb s3fs"
run: "python unsloth-llm-train/train.py"
```

Dua konsekuensi penting:

1. **Direktorinya harus sudah ada di branch default** sebelum job dijalankan, karena
   Transformer Lab meng-clone repo ini saat job mulai. Push saja sudah cukup — backend
   tidak perlu dibangun ulang.
2. **`s3fs` ada di setup** supaya `dataset` boleh berupa URI `s3://`. Korpus
   on-premise tidak perlu dipublikasikan ke Hugging Face Hub agar bisa dilatih.

### Fork, bukan salinan

`train.py` adalah fork dari trainer upstream, sengaja dijaga tetap mirip agar mudah
di-diff. Perbedaannya didaftar di docstring berkas itu sendiri. Dua yang paling
berpengaruh ke mutu:

- **Loss hanya dihitung pada giliran asisten.** Secara bawaan SFT menghitung loss pada
  seluruh urutan, termasuk konteks dan pertanyaan — model jadi diberi ganjaran karena
  mereproduksi kutipan, bukan karena menjawab.
- **Dataset gagal muat menghentikan training.** Upstream menyediakan dataset cadangan;
  perilaku itu membuat job selesai dan dilaporkan sukses padahal model dilatih dengan
  data yang salah.

Sisanya menyangkut kecocokan perangkat keras dan auditabilitas: kuantisasi 4-bit
dimatikan (GB10 punya 128 GB unified memory), optimizer lepas dari bitsandbytes, dan
jumlah sampel yang melebihi `max_seq_length` dicatat di log agar pemotongan tidak
terjadi diam-diam.

---

## 5. Alur job training

```
UI Fine-tune
   │  pilih model, dataset, hyperparameter
   ▼
BFF  /api/finetune
   │  validasi, susun parameter
   ▼
Backend  /compute_provider/providers/<id>/launch/
   │  buat job, alokasikan GPU
   ▼
Compute provider
   │  clone repo → jalankan setup → jalankan train.py
   ▼
train.py
   │  tarik dataset (lokal atau s3://)
   │  muat model dasar, pasang adapter LoRA
   │  latih; tulis log lewat lab.log
   ▼
Artefak adapter tersimpan di workspace job
```

### Memantau job

Trainer menulis log lewat `lab.log`, yang masuk ke **catatan job**, bukan stdout.
Untuk membacanya:

```
GET /experiment/<exp>/jobs/<id>/output
```

Kurva loss di UI diambil dari teks log itu: `src/modules/finetune/lib/parse-loss.ts`
memindai baris dict milik HF Trainer (`'loss': X` dan `'eval_loss': X`). Kurva baru
dirender setelah ada minimal dua titik.

> **Kalau kurva tidak muncul, curigai format lognya dulu.** Parser mencari bentuk
> `'loss': 0.83`. Log yang menulis `loss=0.83` tidak akan pernah cocok, dan gejalanya
> terlihat seperti fitur yang hilang padahal datanya yang beda bentuk.

### Menghitung jumlah langkah

Jumlah langkah bersifat deterministik:

```
langkah = ceil(jumlah_baris / (batch_size × gradient_accumulation_steps))
```

Jangan menebaknya dari persentase progres yang dibulatkan — itu pernah meleset jauh.

---

## 6. Serving

Adapter hasil training disajikan lewat vLLM, dengan beberapa adapter LoRA menempel
pada satu model dasar yang dimuat sekali.

```
Klien  ──►  Gateway (auth + allowlist)  ──►  vLLM  ──►  GPU
            API key wajib                     base + N adapter
```

### Gateway

`docker/backend/gateway.py` — proxy tipis di depan engine. Fungsinya dua:

1. **Auth.** Setiap permintaan wajib membawa `Authorization: Bearer <key>`.
   Perilakunya **gagal-tertutup**: daftar key kosong berarti menolak semua, bukan
   membuka semua.
2. **Allowlist model.** Nama model yang tidak terdaftar ditolak walaupun engine
   sebenarnya melayaninya.

Permukaannya sengaja sempit — hanya `/v1/chat/completions`, `/v1/completions`, dan
`/v1/embeddings` yang diteruskan. Rute administratif seperti menarik atau menghapus
model tidak pernah diteruskan, jadi memegang key tidak berarti bisa mengubah server.

Ada dua instans terpisah dengan daftar key masing-masing: satu di depan Ollama, satu
di depan vLLM.

### SGLang

Engine ketiga (`SGLANG_BASE_URL`), bentuknya sama dengan vLLM: satu model dasar plus
adapter LoRA, dipilih per permintaan. Dua perbedaan yang gagal diam-diam kalau tidak
ditangani:

1. **Cara memilih adapter.** SGLang memakai `model: "base:ask"`. Nama lain apa pun —
   `ask` saja, salah ketik, adapter yang sudah dilepas — dijawab model dasar dengan
   status 200. `sglangRequestModel` (`src/lib/inference-engines.ts`) menerjemahkan
   nama yang dipakai klien dan menolak sisanya dengan 404. Gateway melakukan hal yang
   sama bila `GATEWAY_ENGINE=sglang` (`docker/backend/gateway.py`, layanan
   `rantai-gateway-sglang`, port 11440): `ask` atau `base:ask` diteruskan sebagai
   `base:ask`, nama yang tidak dilayani dijawab 404 tanpa diteruskan ke SGLang.
2. **`target_modules` milik Unsloth.** Unsloth menyimpannya sebagai regex; SGLang hanya
   menerima `all` atau daftar modul. Entrypoint "Deploy SGLang"
   (`src/lib/serve-sglang-container.ts`) menyalin adapter ke `/tmp/loras` di dalam
   container lalu menulis daftar modul dari isi bobotnya. Berkas adapter asli tidak
   diubah karena vLLM membaca berkas yang sama.
3. **Pasang/lepas adapter tanpa restart.** Kartu "SGLang LoRA adapters" di Deployments
   memanggil `/load_lora_adapter` dan `/unload_lora_adapter` (`src/lib/engine-lora.ts`).
   Adapter Unsloth perlu disiapkan dulu, jadi entrypoint menjalankan helper kecil di
   port internal 30001: `POST /prepare` membuat salinan di `/tmp/loras-hot/<nama>`
   (symlink ke berkas asli + config berisi daftar modul), `GET /adapters` mendaftar
   adapter hasil training di volume TL. Pool memori LoRA ditetapkan saat start, jadi
   entrypoint memasang `--max-lora-rank` minimal 16 (`SGLANG_MAX_LORA_RANK`, rank
   bawaan trainer); adapter dengan rank lebih besar harus ikut saat deploy atau nilai
   itu dinaikkan. Menaikkannya memakan KV cache: di GB10 dengan SEA-LION 8B, 16 → 32
   mengurangi KV cache dari ±28,7 ribu menjadi ±19,3 ribu token. Adapter yang dipasang dicatat di
   `adapter-manifest-sglang.json` dan dipasang ulang otomatis setelah SGLang restart,
   sama seperti vLLM: saat frontend start dan tiap `ADAPTER_RECONCILE_INTERVAL_S`
   detik (60; `src/instrumentation.ts`). Selama jeda itu, permintaan ke adapter yang
   hilang dijawab 404, bukan model dasar. Diuji di box: restart `rantai-sglang-8b`
   (±140 detik) → tiga adapter bawaan kembali sendiri, adapter tambahan pulih lewat
   reconcile.

`--mem-fraction-static` dihitung dari memori GPU yang **bebas** saat container mulai,
bukan dari total. Di GB10 dengan SEA-LION 8B, 0,38 ≈ 24 GB (bobot 17,7 GB + KV cache
26 ribu token).

**Beban engine.** Halaman Traces menampilkan panel "Engine load" dari `/metrics`
Prometheus milik vLLM dan SGLang (`src/lib/engine-metrics.ts`, `/api/serve/metrics`,
diperbarui tiap 5 detik): permintaan berjalan dan antre, pemakaian KV cache, token
keluaran per detik, rata-rata TTFT dan latensi, cache hit prefix, dan slot LoRA SGLang.
Angka kumulatif dihitung sejak engine start, termasuk lalu lintas yang tidak lewat LLMOps.

### Peregrine

Engine keempat (`PEREGRINE_BASE_URL`): [RantAI-dev/peregrine](https://github.com/RantAI-dev/peregrine),
engine CPU murni Rust untuk GGUF. Di GB10 ia jalan di core ARM, jadi tidak memakai memori GPU
(tapi tetap memakai RAM unified). Layanan compose `peregrine` (profile `peregrine`, tanpa port
host karena tidak punya auth) menarik image multi-arch `ghcr.io/rantai-dev/peregrine` (bisa diganti
lewat `PEREGRINE_IMAGE`) dan dibatasi `PEREGRINE_THREADS` /
`PEREGRINE_CPUS`. Image-nya distroless tanpa `curl`, jadi `-m hf:…` gagal di dalam kontainer
("curl is required to fetch hf: models"); karena itu `peregrine-fetch` mengunduh
`PEREGRINE_HF_FILE` dari `PEREGRINE_HF_REPO` ke volume `peregrine_home` lebih dulu (sekali saja),
lalu Peregrine memuat path lokalnya. Di GB10, Qwen3-1.7B Q4_K_M (1,1 GB) dimuat dalam ±7 detik
dengan kernel NEON + i8mm. Perbedaannya dengan engine lain:

1. **Tanpa LoRA.** Adapter harus di-merge lalu diekspor ke GGUF dulu; panel adapter tidak
   muncul untuk Peregrine (`capabilities.lora: false`).
2. **Nama model.** Dengan satu model dimuat, Peregrine menjawab nama `model` apa pun dengan
   model itu. Aturan `served-only` di katalog membuat LLMOps menolak nama yang tidak ada di
   `/v1/models` dengan 404, sebelum permintaan dikirim.
3. **Gambar.** `/v1/models` melaporkan `architecture.input_modalities`; model teks saja
   (semua model Peregrine saat ini) membuat permintaan bergambar ditolak 400 di LLMOps.
4. **Metrik.** Hanya gauge antrean gaya llama-server (`llamacpp:requests_processing`,
   `llamacpp:requests_deferred`) plus `peregrine_requests_total` dan
   `peregrine_tokens_predicted_total`; KV cache, token prompt, TTFT dan latensi tidak ada,
   jadi panel Engine load tidak menampilkannya.
5. **Fine-tune ke Peregrine.** Job fine-tune teks yang selesai punya tombol "Serve on Peregrine"
   (`src/modules/finetune/components/peregrine-serve.tsx`). BFF `/api/serve/peregrine` menerima
   `{ fineTuneJobId }`, menghitung tag ekspornya (`fineTuneTag`) dari job TL, lalu meneruskan
   `{ fineTuneTag }` ke `rantai-deployer`. Deployer mengecek volume TL (`PEREGRINE_TL_VOLUME`,
   read-only) lewat kontainer pembantu: belum diekspor → 404 (UI lalu menjalankan ekspor GGUF
   dengan tipe pilihan, default `q4_k_m`, dan mencoba lagi), model vision → 422 (Peregrine teks
   saja). File yang dipilih (urutan `q4_k_m`, `q5_k_m`, `q8_0`, `f16`, `bf16`) disalin ke
   `peregrine_home/models/<tag>.gguf`, lalu Peregrine diganti dengan pola swap + rollback yang
   sama dengan model HF. Alias = tag, jadi model itu muncul di Interact sebagai `rantai-…`.
   Setiap ganti model (HF maupun fine-tune) baru dianggap siap setelah `/health` OK **dan** satu
   chat 1-token dijawab (429/503 saat pemanasan ditunggu); model yang termuat tapi tidak bisa chat,
   misalnya model embedding BERT, di-rollback ke model sebelumnya dengan pesan yang jelas.
6. **Gateway.** `rantai-gateway-peregrine` (profil `peregrine`, port host 11441) adalah gateway.py
   dengan `GATEWAY_ENGINE=peregrine`: API key wajib, dan nama yang tidak ada di `/v1/models`
   Peregrine dijawab 404 tanpa diteruskan.

Semua perbedaan per engine (env, cara membaca model, aturan nama, kemampuan) ada di satu
tempat: `src/lib/engine-catalog.ts`. Nama metrik per engine ada di `METRIC_NAMES`
(`src/lib/engine-metrics.ts`), driver LoRA di `LORA_DRIVERS` (`src/lib/engine-lora.ts`).

### Unified Deployer (`rantai-deployer`)

`rantai-frontend` tidak pernah memegang `/var/run/docker.sock` di produksi (karena socket Docker
setara akses `root` host). Semua kontrol kontainer dari UI melewati satu layanan internal terpisah,
**`rantai-deployer`** (`src/deployer/server.ts`, dibundel menjadi `deployer/deployer.cjs` dengan
alias kompatibilitas `deployer/duo-deployer.cjs` dan network alias `deployer` + `duo-deployer`),
tanpa port host dan dilindungi `Authorization: Bearer $DEPLOYER_TOKEN` (fallback
`DUO_DEPLOYER_TOKEN`).

Endpoint yang diizinkan sangat sempit:
- **Kapasitas & 4 engine inference** (`src/lib/engine-deployer.ts`, `src/lib/serve-peregrine-deployer.ts`,
  `src/lib/serve-gpu-deployer.ts`):
  `GET /capacity`, `POST /engines/start`, `POST /engines/stop`,
  `GET/POST /engines/{peregrine,vllm,sglang}/{status,deploy}` — dibatasi *allowlist* 4 kontainer kelolaan
  (`ollama`, `rantai-peregrine`, `rantai-vllm-managed`, `rantai-sglang-managed`) sehingga layanan
  lain di host tidak pernah bisa disentuh. Pergantian model Peregrine (GGUF) maupun vLLM/SGLang
  (Safetensors + GPU NVIDIA) me-recreate kontainer dengan cek health dan rollback otomatis ke
  `<nama>-prev` bila gagal start.
- **Kontrol RAM Ollama (`/api/serve/ollama`):** membaca model yang sedang aktif di memori (`/api/ps`),
  melakukan *Unload* instan (`keep_alive: 0`) tanpa mematikan kontainer, atau *Load* dengan preflight
  guardrail buffer 8 GiB via `rantai-deployer`.
- **Guardrail keras (blokir 409):** sebelum menyalakan engine, deployer memastikan sisa memori
  unified tetap ≥ `DEPLOYER_MIN_FREE_MEM_GIB` (default **8 GiB**), sisa disk ≥
  `DEPLOYER_MIN_FREE_DISK_GIB` (default **20 GiB**), cap CPU Peregrine ≤
  `DEPLOYER_MAX_PEREGRINE_CPUS` (default **8 core**), serta kunci mutex satu operasi pada satu
  waktu. Di UI `/serve`, panel *Host capacity & guardrails* menampilkan rincian memori dan
  peringatan model Gateway aktif saat hendak mematikan Ollama. Sejak v0.60.2 `GET /capacity` juga memuat
  `speech[]` (kontainer `rantai-asr`: memori cgroup, reservasi `gpuUtil x total + 1 GiB`, model) dan
  `memory.speechMemoryBytes` (yang lebih besar dari keduanya, 0 bila mati); `enginesMemoryBytes` sudah termasuk itu,
  sedangkan `engines[]` tetap 4 id (Playground, metrik, dan LoRA membaca daftar itu).
- **Benchmark CPU Peregrine (sejak v0.59.0):** `POST /engines/peregrine/bench` (202, jalan di latar),
  `GET /engines/peregrine/bench/status`. Memakai mutex satu operasi yang sama dengan deploy.
- **Pencari model terlatih (sejak v0.60.2):** `GET /models/trained/speech` dan `GET /models/trained/adapters`
  (`src/lib/serve-trained-models.ts`). Satu skrip tetap di kontainer pembantu `curlimages/curl` (volume TL read-only,
  `NetworkMode: none`, `Tty`, log dibaca utuh), setiap berkas diratakan ke satu baris bertanda `@@`; parser murni
  `parseTrainedScan` membuang path di luar `jobs/<id>/models/<nama>` dan penanda yang bukan JSON (dihitung di `skipped`).
  Cache 30 detik + satu pemindaian untuk pemanggil bersamaan; tidak memakai mutex engine. Frontend:
  `src/lib/trained-locator.ts` (deployer dulu; pencari shell lama hanya di luar `HOST_RUNNER=sidecar`).
- **Unduh export fine-tune:** `GET /artifacts/finetune?tag=&quant=` men-stream satu GGUF dari volume TL
  lewat Docker archive API (kontainer pembantu yang hanya dibuat, tidak dijalankan). Hanya dipanggil
  frontend setelah link bertanda tangan terverifikasi.
- **Semantic Duo:** `GET /status`, `POST /deploy`, `POST /rollback` tetap dilayani dari kontainer
  deployer yang sama.

### CPU / Edge: benchmark, akurasi, mesin edge (sejak v0.59.0)

Tab **CPU / Edge** di halaman Deploy (`?tab=edge`, `src/modules/serve/components/edge-tab.tsx`) punya dua
bagian: riwayat benchmark CPU dan daftar mesin edge. Frontend tidak punya Docker socket, jadi semua yang
menyentuh Docker lewat `rantai-deployer`; frontend hanya menyimpan, menampilkan, dan mem-probe lewat HTTP.

**Benchmark.** `serve-peregrine-bench.ts` (di deployer) menjalankan `peregrine bench -m <model> --json` di
kontainer sekali pakai dari image Peregrine yang sama: entrypoint ditimpa ke `/usr/local/bin/peregrine`,
tanpa jaringan, `NanoCpus` = jumlah thread, memori = perkiraan model + 2 GiB, volume model `:ro`. Sumber
model: `served` (GGUF yang sedang dilayani `rantai-peregrine`), `hf` (repo + file; diunduh ke volume bila
belum ada) atau `finetune` (export di volume TL, disalin sebagai `<tag>.<quant>.gguf`). `peregrine bench`
tidak melaporkan RAM puncak, jadi deployer memantau `docker stats` tiap 500 ms (puncak = pemakaian −
`inactive_file`). Keluarannya berupa JSON multibaris yang didahului log; `parseBenchOutput`
(`src/lib/cpu-bench.ts`) mengambil objek terakhir yang memuat kedua angka throughput. Panggilan benchmark
dan `GET` statusnya dilindungi `guardApi` di `/api/serve/peregrine/bench`; tersimpan ke riwayat saat status
selesai dibaca pertama kali.

**Dua store baru** (`createJsonDirStore`, satu berkas JSON per rekaman di `RANTAI_DATA_DIR`):
- `cpu-benchmarks` (`src/lib/cpu-bench-store.ts`): id = sha256(`startedAt|file`), jadi menyimpan dua kali
  hasil yang sama tidak menggandakan. Dipakai `/api/edge/benchmarks` (daftar, tempel JSON dari mesin lain,
  hapus) dan `/api/edge/benchmarks/[id]/accuracy` (tautkan/lepas).
- `edge-machines` (`src/lib/edge-machine-store.ts`): token akses adalah *heavy field*: tidak pernah keluar
  dari API (hanya `hasToken`). Maksimum 200 mesin. Routes: `/api/edge/machines`, `/[id]`, `/[id]/probe`.

**Selisih akurasi** tidak menjalankan eval baru: benchmark ditautkan ke dua run eval yang sudah ada
(klasifikasi atau grounding), satu CPU (engine `peregrine`) dan satu referensi GPU. "Dataset sama" dinilai
dari sidik jari (FNV-1a) instruksi yang terurut di kasus-kasus tersimpan (`datasetFingerprint`); bila beda,
tautan ditolak.

**Probe mesin edge** (`edge-probe.ts`) memanggil `/health` dan `/v1/models` Peregrine di URL terdaftar.
Pertahanan SSRF: hanya `http`/`https`, tanpa kredensial dan path, daftar blokir loopback / link-local /
nama layanan internal, cek hasil DNS saat probe, `redirect: "manual"`, batas waktu 3 detik. Env
`EDGE_ALLOW_INTERNAL=true` mencabut cek alamat (hanya untuk LAN uji).

**Perintah pasang** (`edge-install.ts`) menghasilkan perintah binari (`install.sh` + `peregrine serve`) dan
Docker (`docker run … -v "$PWD/peregrine-models:/models" -e PEREGRINE_CACHE_DIR=/models/.cache`, `--user`
uid host, `--host 0.0.0.0`) untuk model HF maupun export fine-tune. Peregrine tidak punya autentikasi,
jadi dialognya selalu menampilkan peringatan untuk tidak membukanya ke internet. Untuk export, UI meminta
`/api/edge/artifacts/sign` (login wajib) yang menghasilkan link `…/api/edge/artifacts/download?tag=&quant=&exp=&sig=`:
HMAC-SHA256 atas `tag|quant|exp` dengan `EDGE_LINK_SECRET` (kosong = diturunkan dari `AUTH_SECRET`),
berlaku 1 jam. Rute `download` tidak memakai `guardApi` karena mesin edge tidak punya cookie; itu satu-satunya
pengecualian di `src/proxy.ts` (GET, path persis itu), dan semua kegagalan (tanda tangan salah, kedaluwarsa,
secret kosong, berkas tidak ada) dijawab 401 yang sama. Tanda tangan dibandingkan dengan `timingSafeEqual`,
alamat dasar link dari `PUBLIC_BASE_URL` atau header `Host`.

### Adapter dipatri, bukan ditempel

Adapter yang dimuat saat berjalan **hilang begitu engine dimuat ulang**. Setelah
restart, permintaan ke adapter itu gagal — atau lebih buruk, diam-diam dilayani versi
lama. Karena itu setiap adapter dipatri di konfigurasi serving.

Nama yang dilayani adalah **peran, bukan versi**. Menaikkan versi cukup memindahkan
penunjuknya; kode klien tidak berubah.

### Model keputusan (System One)

Selain LLM, LLMOps melatih dan menyajikan **model keputusan**: satu model bahasa dengan
kepala klasifikasi yang menjawab beberapa pertanyaan bertipe (pilihan, ya/tidak/tidak
tahu, skor) beserta probabilitasnya. vLLM, Ollama, dan llama.cpp tidak bisa melayaninya,
jadi ada server tersendiri.

```
Klien ──► gateway-decision (API key) ──► rantai-decision (PyTorch, /v1/systemone) ──► GPU
                                          ▲
Fine-tune (metode "decision") ─ adaptor ──┘  dimuat lewat Deployments → Decision models
```

- **Trainer:** `trainers/unsloth-decision-train/`, dijalankan sebagai job TL subtipe
  `DECISION` (bukan `TRAIN`). Dataset: JSONL/JSON `{state, questions, gold}`, divalidasi
  oleh pemeriksa TypeScript dan Python yang berbagi satu fixture uji.
- **Server:** `docker/decision/server.py`. Muat/bongkar model lewat rute admin
  (token terpisah); rute admin **tidak pernah** diteruskan gateway.
- **Eval:** tab Decision di Evals mengirim tiap baris test set ke model yang *sedang
  disajikan* lewat jalur yang sama dengan klien, lalu menghitung metrik. Run berjalan di
  server (boleh ditutup halamannya) dan disimpan satu file per run.
- **Test set** berasal dari file test sebuah dataset (terdaftar otomatis, tidak pernah
  menimpa set yang sudah ada), unggahan di Evals, atau split Hugging Face.

### Menambah dataset

Satu pintu: dialog "Add dataset" (Datasets dan Fine-tune) → `POST /api/datasets/upload`
→ `ingestDataset` di `src/lib/finetune.ts`. Browser meninjau 1 MB pertama memakai
parser yang sama dengan server, tetapi **server memvalidasi ulang seluruh berkas** dan
tidak menyimpan apa pun kalau ditolak. Batas 100 MB; tujuan workspace atau S3.

### Jejak permintaan dari gateway

Gateway dapat menulis satu baris metadata per permintaan (model, status, token, latensi —
**tanpa teks prompt maupun jawaban**) ke `inference-log.jsonl` yang dibaca halaman
Traces. Aktifkan dengan `GATEWAY_TRACE_FILE=/data/inference-log.jsonl` dan pasang volume
data aplikasi ke gateway. Mati secara bawaan; kegagalan menulis tidak pernah mengganggu
permintaan.

> **Catatan keamanan:** gateway yang menerima trace harus memasang seluruh volume data
> aplikasi (`/data`, yang juga memuat konfigurasi gateway dan pengaturan) dengan hak tulis.
> Kodenya hanya menambahkan satu baris ke log, tetapi gateway menghadap jaringan; aktifkan
> hanya di gateway yang memang perlu tercatat. Di UGM baru `rantai-gateway-decision` yang
> aktif; tiga gateway lain (memakai image backend) belum.

---

## 7. Status fitur

### Navigasi (sejak 8 Desember 2026)

Sidebar disusun mengikuti urutan kerja (`src/components/layout/nav.ts`). Menu lama tetap bisa dibuka
lewat redirect di `next.config.ts`, dan halaman yang punya tab menyimpan tabnya di `?tab=`.

| Grup | Menu | Route | Isi (dan menu lama yang dilebur ke dalamnya) |
|---|---|---|---|
| — | Dashboard | `/dashboard` | Ringkasan |
| Build | Models | `/models` | Your models + Get from Hugging Face (dulu Model Registry + Hub) |
| Build | Datasets | `/datasets` | Your datasets + Get from Hugging Face (dulu Dataset + tab Datasets di Hub) |
| Build | Fine-tune | `/finetune` | Single run, Sweep, Compare |
| Build | Evaluate | `/evals` | Benchmarks (run, compare, base vs fine-tune), Grounding, Classification, Side-by-side (dulu Generations), Advanced (Decision, Vision, Speech (ASR)) |
| Build | Prompts | `/prompts` | Prompt registry |
| Run | Playground | `/playground` | Chat (dulu Interact, `/interact`) + Speech (`?tab=speech`, transkripsi) |
| Run | Deploy | `/deploy` | Engines, Adapters, CPU / Edge, Speech, API access, Hardware (dulu Deployments `/serve` + Compute) |
| Monitor | Jobs | `/jobs` | Semua job (dulu Tasks) |
| Monitor | Monitoring | `/monitoring` | Log tiap request chat (dulu Traces) |
| Apps | Semantic Duo | `/duo` | Aplikasi Nafs-Aql; hilang bila `DUO_ENABLED=false` |

**Dihapus (8 Desember 2026, v0.58.0):** Notes (`/notes`, isinya cuma satu catatan uji) dan tab Fine-tune
"Full pipeline" (dulu Workflows, terakhir dipakai 30 Agustus 2026). `/notes` diarahkan ke Dashboard,
`/workflows` ke Fine-tune. Prompt sisa uji otomatis (`ui-…-prompt`, `api-…-prompt`) dihapus dari box, dan
uji e2e Prompts sekarang menghapus prompt buatannya sendiri.

Kotak pencarian di
header sekarang benar-benar berfungsi: mengetik nama menu (juga nama lama seperti "Hub" atau "Interact")
lalu Enter membuka halamannya.

### Status backend tiap halaman

Per 24 September 2026: **semua entri `live`** — tidak ada lagi yang `mock`.
Enam kartu berisi angka nol yang dulu tersisa di dalam halaman sudah dihapus
pada tanggal yang sama.

> **Koreksi 24 September 2026.** Versi sebelumnya dokumen ini menulis "5 live,
> 11 mock" dan menyebut halaman Deployments, Model Registry, Dataset serta Tasks
> sebagai mock. **Itu salah.** Keempat halaman itu membaca endpoint sungguhan.
> Kesalahannya ada pada registry lama yang memberi satu label untuk satu halaman
> penuh, padahal yang belum didukung hanya satu-dua kartu di dalamnya. Registry
> sekarang memberi satu kunci untuk satu widget.


### Log isi permintaan dari gateway (diagnosis)

Untuk menelusuri jawaban yang dilaporkan salah oleh klien, gateway dapat menyimpan **isi lengkap** permintaan dan
jawaban: `GATEWAY_BODY_LOG_DIR=/logs` (pasang volume tersendiri, bukan volume data aplikasi). Satu berkas JSONL per hari
(`bodies-YYYY-MM-DD.jsonl`, mode 600), dihapus otomatis setelah `GATEWAY_BODY_LOG_DAYS` hari (bawaan 14). Gambar inline
diganti sha256 dan ukurannya; API key hanya disimpan sebagai sidik 8 karakter. Isinya data pengguna (percakapan siswa):
nyalakan untuk jangka terbatas, beri tahu pemilik data, dan jangan dipakai untuk training tanpa izin terpisah.

### Halaman yang membaca data nyata

| Halaman | Endpoint |
|---|---|
| Jobs | `/api/tasks/list`, `/api/tasks/{id}/output` |
| Datasets | `/api/datasets/list`, `/preview`, `/upload` (termasuk unduh Hugging Face) |
| Models | `/api/models/catalog` — juga sumber pemilih model untuk deploy vLLM |
| Deploy | `/api/serve/info`, `/api/serve/vllm`, `/api/adapters`, `/api/serve/gateway`, `/api/serve/speech/asr`, `/api/compute/*` |
| Playground | `/api/chat`, `/api/speech/engines`, `/api/speech/transcribe` |
| Fine-tune | `/api/finetune/*` |
| Evaluate | `/api/evals/*` (termasuk `/api/evals/asr/*`) |
| Prompts | `/api/prompts/*` |
| Monitoring | `/api/traces` |

**"Unreachable" bukan tanda mock.** Itu hasil probe jujur: mesinnya memang mati
atau belum dikonfigurasi (`VLLM_BASE_URL` kosong). Begitu pula "Total Models 0"
di Model Registry — katalog backend memang kosong, halamannya tetap nyata.

### Kartu placeholder yang dihapus (24 September 2026)

Enam entri mock terakhir tidak pernah punya backend dan hanya menampilkan nol.
Yang benar-benar tampil di layar dihapus dari UI:

| Dihapus | Di mana |
|---|---|
| "Used by: N workflows" | kartu dataset |
| Sortir "Usage count" | filter dataset |
| Min VRAM Required, Recommended GPU, GPU Count Required, Deployment Readiness | detail model |

Sisanya (`model.usage`, `model.evaluation`, `task.resourceMonitor`,
`task.costEstimate`) ternyata **tidak pernah dirender di komponen mana pun** —
hanya field bernilai nol di lapisan data, jadi cukup dihapus dari registry.

### Suite RAG tidak ada

Empat entri `rag.*` di registry lama adalah sisa rencana yang tidak pernah
dibangun: tidak ada halaman, route, maupun modulnya di `src/`. Entri-entri itu
sudah dihapus agar tidak menyesatkan pembaca berikutnya.

### Penandanya belum terpasang

`MockBadge` dan `MockBanner` ada di `src/components/ui/`, tetapi **tidak dipakai
di satu halaman pun**. Artinya label di registry ini murni catatan pengembang —
tidak pernah tampil ke pengguna dan tidak membatasi apa pun. Itu sebabnya tidak
ada titik merah di dashboard.

> Perbarui file ini dengan bukti, bukan asumsi — cara memverifikasi: telusuri
> `fetch("/api/` di modul yang bersangkutan, lalu pastikan route-nya benar-benar
> ada di `src/app/api/`.

---

## 8. Keputusan teknis

### Backend disalin dan akan ditulis ulang

Transformer Lab dipakai agar bisa bergerak cepat, bukan sebagai pilihan akhir.
Rencananya diganti dengan implementasi Rust. Semua keputusan lain mengikuti dari sini:
jangan menanam logika di `backend/`, dan jangan membangun ketergantungan pada detail
internalnya.

### Trainer dipegang sendiri

Awalnya job memakai trainer milik upstream, yang berarti perilaku seperti kuantisasi
dan penanganan dataset gagal **mustahil diubah dari sisi kita**. Sejak trainer di-fork
ke repo ini, perilaku itu bisa dikendalikan — dan perubahan paling berpengaruh ke mutu
model justru ada di sana, bukan di hyperparameter.

### Satu permukaan inferensi

Semua engine diakses lewat protokol OpenAI. Konsekuensinya menyenangkan: menukar
Ollama dengan vLLM atau llama.cpp tidak menyentuh kode aplikasi, dan klien pihak ketiga
bisa memakai SDK OpenAI biasa.

### Pin image backend berdasarkan digest

Image backend dipin per digest, bukan tag `latest`. Menarik ulang dari `latest` pernah
merusak auth — gejalanya mirip kehilangan data, padahal skemanya utuh dan hanya perlu
menerbitkan ulang kunci.

---

## 9. Jebakan yang sudah pernah menggigit

Daftar ini bukan teori. Semuanya sudah pernah terjadi dan memakan waktu.

### Next.js diam-diam memotong body di atas 10 MB

Next 16 membatasi body permintaan yang melewati proxy sebesar 10 MB dan **memotongnya
tanpa error**: unggahan 15 MB tampak sukses dengan baris yang hilang. Batasnya dinaikkan
lewat `experimental.proxyClientMaxBodySize` (110 MB, di atas batas dataset 100 MB).
Verifikasi dengan berkas besar sungguhan, bukan hanya yang kecil.

### `guided_json` diterima lalu diabaikan

Pada vLLM yang dipakai, parameter `guided_json` di tingkat atas diterima tanpa error
lalu **tidak pernah dipakai**. Permintaan sukses, sampler tidak pernah dibatasi.
Gunakan `response_format: {type: "json_schema"}`.

Yang membuatnya berbahaya: keluaran tetap terlihat benar selama modelnya kebetulan
terlatih mengeluarkan JSON. Pagarnya tidak pernah berjalan, dan tidak ada yang tahu.

### `minItems`/`maxItems` tidak ditegakkan

Skema menjamin **bentuk** tiap item, bukan **cacahnya**. Terukur: model mengeluarkan 7
item saat diminta 5 meski batasnya dipasang. Potong sendiri setelah JSON diparse.

### `max_steps` positif menimpa jumlah epoch

Nilai positif membuat training berhenti lebih awal, tetapi log terbaca seperti job yang
selesai normal. Kunci di `-1` agar jumlah langkah mengikuti epoch.

### Loop tunggu yang habis waktunya harus gagal

Sebuah watcher kehabisan iterasi lalu **melanjutkan ke langkah berikutnya** —
menyalakan engine sementara training masih berjalan di 78%. Keduanya berebut GPU
yang single-tenant, NVML rusak, dan training gagal dua kali.

Aturannya: loop tunggu yang kehabisan waktu harus **gagal**, bukan lanjut.

### GPU harus benar-benar bebas sebelum training

Engine dihentikan dan memori bebas diverifikasi sebelum job dimulai. Kalau tidak
terverifikasi bebas, batalkan dan nyalakan kembali engine — jangan lanjut dengan
harapan.

### Escaping di heredoc merusak diam-diam

Menulis skrip berisi regex atau escape lewat heredoc bash pernah mengubah pola menjadi
byte kontrol. Akibatnya pemeriksa **selalu lolos** karena polanya tidak pernah cocok
dengan apa pun.

Tulis berkas lewat editor, bukan heredoc. Dan setelah sebuah pemeriksa melaporkan
bersih, uji dulu pemeriksanya dengan kasus yang wajib ditolak.

### Disk penuh menggagalkan training di tengah jalan

Image dan artefak menumpuk sampai 98%. Training butuh ruang untuk checkpoint, dan
kalau habis di tengah, kegagalannya membingungkan. Periksa ruang kosong sebelum job
panjang.

---

## 10. Gambar dan VLM

Model yang membaca gambar (SEA-LION v4 8B VL = Qwen3-VL, Gemma-SEA-LION v4 4B VL = Gemma-3) dilayani,
dilatih, dan dievaluasi lewat LLMOps. Rencana dan hasil uji: `docs/RENCANA-VLM.md`.

### Format konten

Satu format di seluruh jalur: `content` berupa string **atau** array bagian OpenAI,
`{type:"text"}` dan `{type:"image_url", image_url:{url}}`. vLLM, SGLang dan `/v1` Ollama sudah memahaminya,
jadi tidak ada konversi di tengah. Aturannya ada di satu tempat, `src/lib/chat-content.ts` (murni, dipakai
browser dan server): URL gambar boleh `data:image/(png|jpeg|webp|gif);base64,...`, rujukan tersimpan
`/api/chat-images/<sha256>`, atau `https://` pada host publik. `file://`, `http://`, host privat, nama satu
label (alias Docker) dan IPv6 ditolak karena engine yang mengambil URL itu. Batas bawaan (env): 4 gambar per
pesan, 8 per permintaan, 8 MB per gambar, 24 MB per body (di bawah 32 MB milik gateway). Pelanggaran jumlah = 400,
ukuran = 413.

### Chat

```
Playground ──(array content, gambar = rujukan /api/chat-images/<sha>)──► /api/chat
   /api/chat: batas body → validateMessages → tolak model yang PASTI teks-saja →
              tukar rujukan jadi data URL → engine (vLLM / SGLang / Ollama)
```

- Gambar dikecilkan di browser (sisi terpanjang ≤ 1280 px, JPEG) lalu disimpan sekali sebagai
  `$RANTAI_DATA_DIR/chat-images/<sha>`; percakapan hanya menyimpan rujukan. Daftar percakapan tetap kecil
  (10 percakapan bergambar ≈ 4 KB). `pruneChatImages` membuang gambar yang tak dirujuk dan lebih tua dari 7 hari,
  dan **tidak menghapus apa pun** bila daftar percakapan tidak bisa dibaca.
- Kemampuan vision: `src/lib/model-capabilities.ts` (satu sumber untuk Playground, Fine-tune, Evals) memakai
  `vision_config`, arsitektur, `pipeline_tag`, `capabilities` Ollama, dan nama model. vLLM/SGLang tidak
  melaporkan kemampuan, jadi hanya kecocokan nama yang positif yang berarti; "tidak cocok" = tidak diketahui
  dan permintaan tetap dilewatkan (engine yang memutuskan). Hanya model Ollama yang jelas tanpa `vision` yang ditolak.
- Batas di engine (`DeployVllmParams.limitMmImages/maxImagePixels`): vLLM
  `--limit-mm-per-prompt '{"image":N}'` dan `--mm-processor-kwargs '{"max_pixels":N}'`; SGLang
  `--limit-mm-data-per-request` dan `--mm-process-config`. Hanya dipasang bila diisi **dan** basenya vision.
  Satu token gambar Qwen3-VL ≈ 32×32 piksel (+22 token tetap); tanpa batas, gambar 16 juta piksel bisa belasan
  ribu token. Gemma-3 selalu 256 token per gambar.

### Dataset bergambar

ZIP: `train.jsonl` (wajib), `eval.jsonl` (opsional), `images/**`. Satu baris =
`{"messages":[user(image + text), assistant]}`; path gambar relatif (tanpa `..`), atau `https://`/`s3://`.
Validator ada dua dan kembar: `src/lib/vlm-schema.ts` dan `trainers/unsloth-vision-train/vlm_schema.py`,
dikunci oleh satu fixture (`fixtures/vlm_cases.jsonl`, 58 kasus). Browser memeriksa seluruh ZIP, **server memeriksa
ulang** semuanya terhadap gambar yang benar-benar tersimpan; satu gambar hilang saja sudah menolak.

Unggah (`/api/datasets/vision/*`): `init` → gambar per batch (≤ 20 MB) → `complete` (menulis JSONL, validasi ulang;
gagal = dataset dihapus). Ke workspace, tiap gambar lewat API unggah bertahap Transformer Lab
(`/upload/init`, chunk, `/upload/complete`, lalu `/data/fileupload?upload_id=&relpath=images/x.png`) karena
`/data/fileupload` biasa mengabaikan `relpath`; ±0,3 dtk per gambar (2.200 gambar ≈ 11,5 menit). Tata letak:
`<workspace>/datasets/<id>/{train.jsonl, eval.jsonl, images/}` atau `s3://bucket/prefix/<id>/...`.
Status unggahan yang terbuka disimpan di memori satu proses (restart server = mulai ulang). `DELETE` hanya untuk
unggahan yang masih terbuka; dataset S3 yang sudah selesai belum punya tombol hapus.

### Trainer vision

`trainers/unsloth-vision-train/` (stack pustaka sama dengan trainer decision: torch 2.10+cu130, unsloth 2026.10.8,
transformers 5.17, trl 1.15). Beda dari trainer SFT teks:
- Model dimuat dengan `FastVisionModel`, `device_map={"":0}` (tanpa offload ke CPU saat GPU dipakai bersama).
- Data tetap `messages` dengan gambar; gambar didecode malas per baris (`vlm_data.as_hf_dataset` membungkus
  dataset sebagai `datasets.Dataset` dengan `with_transform`, karena `SFTTrainer` menolak tipe lain).
- Loss hanya pada jawaban. Penanda giliran diturunkan dari template chat model; sebelum training, satu batch
  diperiksa (0% atau 100% dilatih = gagal; token gambar tidak boleh dilatih; token akhir giliran harus dilatih).
- Audit panjang menghitung token gambar. Adapter disimpan **bersama processor** (bukan hanya tokenizer).
- Lapisan vision dibekukan secara bawaan. LoRA di vision tower hanya bisa dilayani vLLM
  (`--enable-tower-connector-lora`), tidak oleh SGLang.

### Serving adapter VL

vLLM melayani adapter bahasa seperti adapter teks (`--enable-lora`). SGLang hanya menerapkan LoRA pada modul bahasa:
`serve-sglang-container.ts` membaca header safetensors adapter dan **menolak** adapter yang menyentuh
`visual.`/`vision_tower`/`multi_modal_projector` dengan pesan yang menyebut jalan keluarnya, di entrypoint dan di
helper pasang-saat-jalan.

### Eval bergambar

`Evals → Vision` meniru eval Decision: runner di server (boleh menutup halaman), satu berkas per run di
`$RANTAI_DATA_DIR/vlm-eval-runs`, set uji di `$RANTAI_DATA_DIR/vlm-eval-sets/<id>/{meta.json,rows.jsonl,images/}`.
Model yang **sedang dilayani** dipanggil lewat jalur klien; permintaan gagal = `case.error`, bukan salah.
Penilaian murni di `src/lib/vlm-eval.ts`: `exact`, `latex` (buang `$`, `\[ \]`, pagar kode dan semua spasi, plus CER),
`numeric` (±5% seperti ChartQA, jadi "2019" vs "2017" dihitung benar), `anls`, `choice`.
Prompt set ChartQA harus meminta jawaban pendek, kalau tidak model menjawab kalimat dan semua baris salah.

### Teks ke suara (TTS)

```
Dataset teks+audio (ZIP, format yang sama dengan ASR) -> Fine-tune "Text to speech" (VITS) -> model VitsModel + rantai_speech.json kind:"tts"
   -> Deploy > Speech > Text to speech (rantai-tts, CPU) -> Playground > Speech > Speak dan Evaluate > Advanced > Speech (TTS)
```

- **Model.** `facebook/mms-tts-ind` (VITS, ±36 juta parameter, 16 kHz, satu pembicara, 35 simbol kosakata). Hasil fine-tune
  juga `VitsModel`, ditandai `rantai_speech.json` dengan `kind: "tts"`. Pencari model terlatih (`locateTrainedSpeechModels`) dan
  `GET /api/serve/speech/models` melayani ASR dan TTS dengan rute yang sama.
- **Trainer** `trainers/vits-tts-train/`: berbasis `ylacombe/finetune-hf-vits` (MIT; kode modelnya turunan VITS Transformers, Apache-2.0, header dipertahankan), pin `transformers==5.17.0` (satu baris `pad_token_id` di `configuration_vits.py` ditambal), diskriminator dikonversi dari
  `facebook/mms-tts` (`full_models/ind/D_100000.pth`). Validator dataset kembar `src/lib/speech-schema.ts` dan
  `speech_schema.py`; pembuat dataset `scripts/speech/make_tts_dataset.py`. Normalisasi teks (angka menjadi kata, `%` menjadi
  "persen", karakter di luar kosakata dibuang dan dihitung) ada di `tts_train_utils.py` dan **disalin apa adanya** ke
  `docker/speech/tts_server.py`; tes `test_text_functions_are_a_verbatim_copy_of_the_trainer_helpers` memastikan keduanya sama.
  Fixture bersama: `trainers/vits-tts-train/fixtures/{id_numbers.json,id_text_cases.json}`.
- **Serving.** `rantai-deployer` membuat `rantai-tts` (alias `tts` dan `rantai-tts`, port 8300) dari image vLLM yang sama,
  tetapi menjalankan `python3 -c "$TTS_SERVER_PY"` (`src/lib/tts-server-script.ts`, dihasilkan oleh
  `scripts/gen-tts-server-script.mjs` dari `docker/speech/tts_server.py`) di **CPU**, bukan vLLM. Sampai tiga suara per kontainer,
  `Memory` = `MemorySwap` = `TTS_MEMORY_LIMIT_BYTES` (bawaan 4 GiB), sisa memori host harus tetap >= 8 GiB, satu operasi engine
  pada satu waktu (`acquireEngineOp`, dibagi dengan ASR). Sesudah `/health` ok, deployer menyintesis "Halo." per model; gagal =
  rollback ke `rantai-tts-prev`. Kapasitas host menjumlahkan kedua layanan suara (`capacity.speech` berisi dua entri).
- **Rute.** Deployer: `GET /engines/tts/status`, `POST /engines/tts/deploy`, `POST /engines/tts/stop`. BFF:
  `GET/POST /api/serve/speech/tts`, `POST /api/serve/speech/tts/stop`, dan `POST /api/speech/speak` (JSON `{model,input,speed?,seed?}`,
  maks 1000 karakter, balasan `audio/wav` dengan `X-Audio-Seconds`, `X-Synth-Ms`, `X-Dropped-Chars`). Klien: `synthesize()` di `speech-engines.ts`,
  bawaan `http://tts:8300/v1` bila deployer terpasang (`SPEECH_TTS_BASE_URL` menimpa).
- **Gerbang.** `gateway.py` mendapat `GATEWAY_ROUTES` (`path=upstream`): `/v1/audio/speech` ke `tts:8300`, jalur lain ke upstream
  bawaan; `/v1/models` digabung dari semua upstream; balasan biner tidak ditangkap log isi. Lihat `docs/DEPLOY-PORTAINER.md`.
- **Eval** (`Evaluate > Advanced > Speech (TTS)`, `src/lib/tts-eval*.ts`, rute `/api/evals/tts`): TTS mengucapkan tiap kalimat,
  hakim Whisper (`rantai-asr`) menuliskannya kembali, lalu **CER/WER** terhadap teks asli dihitung (bolak-balik). Set teks di
  `$RANTAI_DATA_DIR/tts-eval-sets`, run (beserta audio) di `tts-eval-runs`. Pembanding memakai bootstrap berpasangan dengan
  `metric: "cer"` dan hanya membandingkan run dengan set **dan** hakim yang sama. Skor MOS-lite (1-5) diisi pengguna per klip.
  Bendera otomatis per klip memakai `TTS_THRESHOLDS`; **nama bendera mengikuti audionya**: `too_short` = lebih dari 25 karakter/dtk
  (audio terlalu pendek untuk teksnya), `too_long` = kurang dari 2,5 karakter/dtk (rencana awal menuliskannya terbalik). Ambang itu belum
  diukur pada keluaran asli (TODO box).
- **UI.** Deploy > Speech memuat kartu TTS (`tts-card.tsx`); Playground > Speech punya sub-tab Transcribe dan Speak (`tts-panel.tsx`),
  termasuk tombol "Check with speech recognition" yang memutar balik hasil lewat ASR dan menampilkan CER.
- **Lisensi.** MMS-TTS CC-BY-NC 4.0 dan data SEACrowd `indspeech_news_tts` CC-BY-NC-SA 4.0: hanya demo/internal, tidak komersial.
  Dialog Deploy dan dokumen ini menyebutkannya; pemilik sudah menyetujui pemakaian itu.

### Jebakan baru

- **`SFTTrainer` hanya menerima `datasets.Dataset`/`IterableDataset`** — dataset map-style buatan sendiri gagal
  setelah semua persiapan lain lolos. Bungkus dengan `Dataset.with_transform`.
- **Router percakapan TL mengurutkan dengan `updatedAt`**: satu percakapan yang `updatedAt`-nya bukan string ISO
  membuat seluruh daftar menjadi `[]` (GET gagal diam-diam, UI tampak kosong) sampai berkas itu dihapus.
- **Gambar di riwayat chat**: jangan simpan base64 di percakapan; sesi seluruhnya dikirim ulang tiap 500 ms saat stream.
- **CSP `img-src` tidak punya `blob:`**; pratinjau memakai data URL, bukan `URL.createObjectURL`.
- **`node_modules` repo dibuat di Windows** (modul native `win32` saja): tes di Linux memakai salinan terpisah.

---

## 11. Suara (Speech)

Pengenalan suara (ASR, Whisper) dilatih, dilayani, dinilai, dan dipakai dari Playground lewat LLMOps. Rencana,
keputusan, dan hasil uji: `docs/RENCANA-SPEECH.md`. TTS (MMS-VITS Indonesia) memakai jalur yang sama: dilatih (`trainers/vits-tts-train/`), dilayani di CPU (`rantai-tts`), dinilai, dan dipakai dari tab Speak; rencana dan keputusannya di `docs/RENCANA-TTS.md`. Lihat "Teks ke suara (TTS)" di bawah.

```
Dataset (ZIP -> WAV 16 kHz mono di browser) -> Fine-tune "Speech recognition" -> model Whisper hasil merge
   -> Deploy > Speech (rantai-asr, vLLM) -> Playground > Speech (mikrofon/unggah) dan Evaluate > Advanced > Speech (ASR)
```

### Format audio

Satu format di seluruh jalur: **WAV PCM16 mono 16 kHz**. Browser mengubah berkas apa pun (mp3, m4a, webm, rekaman
mikrofon) lewat `AudioContext` (`src/lib/audio-browser.ts`); server hanya mau WAV dan memeriksanya dengan
`parseWav` (`src/lib/wav.ts`): bukan WAV = 415, lebih dari `SPEECH_MAX_SECONDS` (600) atau `SPEECH_MAX_UPLOAD_BYTES`
(25 MiB) = 413. Dataset: `train.jsonl` (atau `test.jsonl` untuk set uji) berisi `{"audio":"audio/0001.wav","text":"..."}`,
`speaker` dan `language` opsional, klip 0,3-30 dtk. Validator kembar: `src/lib/speech-schema.ts` dan
`trainers/whisper-asr-train/speech_schema.py`, dikunci satu fixture (`fixtures/speech_cases.jsonl`). Unggah
dataset (`/api/datasets/speech/*`) per batch seperti dataset gambar; server memeriksa ulang setiap WAV.

### Metrik

`src/lib/speech-metrics.ts` (murni, dipakai browser dan server): **WER dan CER korpus** (jumlah kesalahan / jumlah kata
atau huruf rujukan, bukan rata-rata per klip). Normalisasi pada rujukan **dan** hasil: NFKC, huruf kecil, semua selain huruf/angka
menjadi spasi. Angka tidak diubah jadi kata ("2026" beda dari "dua ribu dua puluh enam"), dan UI bilang begitu.
Pembanding dua run memakai bootstrap berpasangan (1000 putaran, seed 3407): vonis "lebih baik" hanya bila **seluruh**
interval 95% selisih WER di bawah nol. Trainer menghitung angka yang sama (`asr_train_utils.py`, satu fixture `wer_cases.json`).

### Trainer

`trainers/whisper-asr-train/`: Transformers 5.17 + PEFT (LoRA) di atas torch 2.10 cu130, **tanpa Unsloth**; `datasets` dipaku **3.6.0**
(4.x memakai `torchcodec`, rusak di aarch64). Hasilnya model yang sudah **di-merge** (vLLM menyajikannya apa adanya) plus
`rantai_speech.json` dan artefak `asr_eval.json` (WER/CER sebelum dan sesudah). Sumber data: ZIP unggahan atau id Hugging Face
(FLEURS `id_id`, kolom `raw_transcription`). Submit: `src/app/api/finetune/submit/route.ts` (method `asr`), cabang uji lewat `ASR_TRAINER_BRANCH`.

### Serving

`rantai-deployer` membuat kontainer `rantai-asr` (alias `asr`, port 8000) dari `vllm serve <model> --enforce-eager`
(`src/lib/serve-speech-deployer.ts`, rute `/api/serve/speech/asr`). Satu model sekaligus; ganti model = kontainer lama
diganti, yang lama disimpan sebagai `rantai-asr-prev` untuk kembali. Pagar: `gpuUtil` 0,02-0,12 (bawaan 0,05), sisa memori host
harus tetap >= 8 GiB, satu operasi engine pada satu waktu (`acquireEngineOp`). Argumen tambahan vLLM lewat `ASR_VLLM_EXTRA_ARGS`
(mis. `--task transcription` bila diperlukan). Rencana B bila vLLM tak bisa menyajikan Whisper: `ASR_IMAGE` menunjuk image server
Transformers dengan antarmuka `/v1/audio/transcriptions` yang sama. Registri suara **terpisah** dari katalog engine chat
(`src/lib/speech-engines.ts`): `SPEECH_ASR_BASE_URL` (bawaan `http://asr:8000/v1` hanya bila deployer terpasang).
Gerbang opsional untuk klien luar: profil compose `speech` (port 11442), lihat `docs/DEPLOY-PORTAINER.md`.

Sejak v0.60.2: sesudah `/v1/models` menjawab, deployer mengirim **satu transkripsi uji** (1 detik hening, `ASR_WARMUP_URL`,
batas `DEPLOYER_ASR_WARMUP_TIMEOUT_MS`) sebelum menyatakan `ready`, karena permintaan pertama vLLM ±60 dtk (`--enforce-eager`);
status memuat `warmupMs`, dan transkripsi uji yang gagal (mis. pustaka audio hilang) memicu rollback ke `rantai-asr-prev`.

### Model terlatih dan Registry

`GET /api/serve/speech/models` (`?details=1` menambah `generation` dan `files`) menggabungkan job fine-tune `asr`/`tts`
dengan hasil pemindaian deployer (per `jobId`) dan menandai `served` bila `rantai-asr` siap dan melayani path itu; base
Hugging Face yang sedang dilayani ikut sebagai baris `source: "hf"`. Job COMPLETE tanpa penanda `rantai_speech.json` tetap
muncul dengan `path: null` ("No saved model found for this job"); bila pemindaian gagal, `error` berisi sebabnya.
Deploy > Speech (sumber Fine-tune) dan Model Registry memakai rute ini. Registry menampilkan baris
`speech-ft-<jobId>` / `speech-hf-<owner>--<repo>` sebagai "Speech Recognition" atau "Text-to-Speech", **baca-saja**
(tanpa Hapus, Fine-tune, Compare), dan `deleteModels` menjawab id `speech-*` sebagai gagal.

### Eval

`Evaluate > Advanced > Speech (ASR)` meniru eval Vision: set uji di `$RANTAI_DATA_DIR/asr-eval-sets/<id>/`
(`meta.json`, `rows.jsonl`, `audio/`), run di `$RANTAI_DATA_DIR/asr-eval-runs` (jalan di server, halaman boleh ditutup, 2 klip
sekaligus). Set dibuat dari ZIP yang sudah dinormalkan browser; server menolak apa pun yang bukan PCM16 mono 16 kHz 0,3-30 dtk
(batas: `ASR_EVAL_MAX_ROWS` 1000, `ASR_EVAL_MAX_BYTES` 300 MB, `ASR_EVAL_MAX_CLIP_BYTES` 10 MB; unggahan 100 MiB karena
`proxyClientMaxBodySize` 110 MB). Permintaan yang gagal = `case.error`, **bukan** salah ucap, dan tidak masuk angka; semua gagal = run `error`.
Sejak v0.60.2 run mengirim **satu permintaan pemanasan** (klip pertama, tidak dinilai dan tidak disimpan) sebelum worker mulai,
dan laporan memuat `medianLatencyMs`, `p90LatencyMs`, `maxLatencyMs` (opsional, run lama tetap terbaca) di samping mean dan RTF.
Mean menyesatkan bila ada klip yang kena pemanasan: run fine-tune `43ade15f` ber-mean 601 ms padahal median 174 ms
(dua klip pertama 63 dtk, satu per worker), sama dengan base.

### Jebakan baru

- **`datasets` 4.x + `torchcodec`** merusak decode audio di aarch64; jangan naikkan, jangan tambah `torchaudio`/`librosa`/`evaluate`.
- **Whisper memotong label** di 448 token: baris yang lebih panjang dibuang, dan trainer gagal bila lebih dari 2% baris terbuang.
- **Label diberi `-100`** pada padding, dan token awal decoder tidak boleh ikut dilatih (`strip_leading_decoder_start`).
- **Image vLLM tanpa `soundfile` dan `av`**: setiap transkripsi menjawab 400 "Invalid or unsupported audio file" meski WAV-nya sah. Entrypoint `rantai-asr` memasangnya (pip, perlu internet saat start pertama) dan server baru jalan setelah itu. Hasil Fase 0 lengkap di `docs/RENCANA-SPEECH.md`.
- **Latensi eval yang melonjak = pemanasan, bukan model**: permintaan pertama ke vLLM ±60 dtk; baca median, bukan mean (diagnosis L0 di `docs/RENCANA-SPEECH-LANJUTAN.md`).
- **Pencari model lewat sidecar selalu kosong di box** (allowlist substring): pencari kini lewat deployer, jangan menambah entri `_ALLOWED`.
- **Model speech bukan model chat**: `withoutSpeech()` (`model-capabilities.ts`) menyaring Whisper/Orpheus dari pemilih chat, eval lm-eval, dan Deploy vLLM.
- **Normaliser teks TTS ada dua salinan** (`tts_train_utils.py` dan `docker/speech/tts_server.py`): ubah yang pertama, lalu jalankan ulang
  `node scripts/gen-tts-server-script.mjs` agar `tts-server-script.ts` ikut, dan biarkan tes salinan-apa-adanya lulus.
- **Env `TTS_SERVER_PY` harus < 128 KB** (batas satu argumen/env Linux); tes `tts-server-script.test.ts` membatasinya 100 KB.
- **Angka harus jadi kata sebelum VITS**: kosakata MMS tidak punya digit, jadi "2026" tanpa normalisasi diam-diam hilang. `X-Dropped-Chars` menghitung sisanya.
- **`MemorySwap` harus sama dengan `Memory`** untuk `rantai-tts`; tanpa itu batas 4 GiB bisa dilewati lewat swap dan CPU box ikut tersendat.
- **Dua lencana status di tab Speech** (ASR dan TTS): tes dan e2e memakai `data-testid` `asr-card`/`tts-card`, jangan mencari teks "Not deployed" saja.
- **Nama bendera eval TTS terbalik di rencana** (lihat atas); jangan "memperbaiki" ke arah rencana.

---

## 12. Model Viewer, Observability Analytics & Diagnostics

Sejak integrasi Model Viewer dan Fase 1–2 (`feat/model-viewer`):

- **Dedicated Read-Only Model Inspector (`rantai-model-inspector`):**
  - Menjalankan bundle `deployer/deployer.cjs` yang sama tetapi **tanpa `/var/run/docker.sock`**, root filesystem `read_only`, `no-new-privileges`, batas `768 MiB` RAM / `1 CPU`, dan hanya memasang volume model bernama secara read-only (`tl_data:/inspect/tl:ro`, `ollama_data:/inspect/ollama:ro`, `vllm_hf_cache:/inspect/hf:ro`).
  - Frontend mengarahkan `/api/models/inspect` dan probe kesehatan `GET /models/inspect/health` ke `MODEL_INSPECT_DEPLOYER_URL` (fallback ke `DEPLOYER_URL` bila belum dipisah), memakai `DEPLOYER_TOKEN` yang sama.
  - Browser hanya mengirim `modelId` terdaftar & `artifactId` opaque — tidak pernah path filesystem atau URL bebas. Parser independen membaca header GGUF v2/v3 dan SafeTensors (+ shard manifest), memvalidasi descriptor via `/proc/self/fd` + `O_NOFOLLOW`, dan membatasi seluruh operasi baca (histogram ≤2.048 posisi, weight tile ≤64×64 sel, 2D norm profile ≤64×64 strided, opt-in health scan ≤8 MiB). Mendukung decoder `F32`, `F16`, `BF16`, dan GGUF `Q8_0`, `Q6_K`, `Q5_K`, `Q5_1`, `Q5_0`, `Q4_K`, `Q4_1`, `Q4_0`, `Q3_K`, `Q2_K` (diverifikasi terhadap `gguf-py`; `Q8_1`/`Q8_K`/`IQ*` belum). Aktivasi/attention dinamis tetap eksplisit `unsupported`.
- **Monitoring (`/monitoring`):** memiliki 3 tab (`Traces`, `Analytics`, `Runtime Console`):
  - `GET /api/traces/analytics` menghitung `p50/p95/p99` TTFT/total/decode/tok/s, phase split, dan bucket tren waktu dari `inference-log.jsonl` (dengan rotasi atomik otomatis pada batas 10 MiB) + ring-buffer in-memory snapshot Prometheus `/metrics` (`src/lib/engine-metrics-history.ts`). Grafik dirender lewat ECharts Canvas2D modular (`next/dynamic({ ssr: false })`).
  - `GET /api/serve/console` menampilkan status read-only semua engine, model resident (termasuk VRAM & context Ollama `/api/ps`), KV/prefix cache, dan slot LoRA.
- **Playground Session Inspector:** pencarian sesi di sidebar + drawer transkrip/telemetri per turn + ekspor JSON/Markdown di sisi client; `inference-log.jsonl` tetap metadata-only tanpa teks percakapan.
- **Model Fit, Unified Leaderboard & Linux Diagnostics:**
  - Tab *Compatibility* di `/models/[...id]` memuat kalkulator **estimasi** bobot + KV cache terhadap `/api/serve/capacity` aktual dan tabel kompatibilitas 4 engine.
  - Tab *Leaderboard* di `/evals` (`GET /api/evals/leaderboard`) menggabungkan LM-Eval, CPU Bench, Grounding, dan kecepatan serving dengan flag kontrak comparability.
  - `/settings` (`GET /api/settings/diagnostics`) menampilkan arsitektur Linux host, RAM/disk/CPU, peringatan swap `/proc/meminfo`, status mount `:ro` & isolasi *no Docker socket* pada inspector, serta matriks kapabilitas engine.

---

## Rujukan

| Berkas | Isi |
|---|---|
| `docs/MODEL-VIEWER-RUNBOOK.md` | Runbook teknis, keamanan & bukti verifikasi Model Viewer + Fase 1–2 |
| `docs/RENCANA-INTEGRASI-SMILEY.md` | Peta integrasi bertahap Smiley ke LLMOps |
| `docs/SETUP.md` | Menyiapkan lingkungan pengembangan |
| `docs/DEPLOY-PORTAINER.md` | Deployment lewat Portainer |
| `docs/ROADMAP.md` | Rencana pengembangan |
| `backend/README.VENDORED.md` | Provenance backend dan rencana migrasi |
| `trainers/unsloth-llm-train/train.py` | Trainer, dengan deviasi didaftar di docstring |
| `trainers/unsloth-vision-train/train.py` | Trainer vision (VLM), lihat bagian 10 |
| `docs/RENCANA-VLM.md` | Rencana, keputusan dan hasil uji VLM |
| `src/components/layout/nav.ts` | Susunan menu sidebar dan pencarian halaman |
| `src/lib/inference.ts` | Konfigurasi koneksi engine |
| `docker-compose.portainer.yml` | Definisi layanan, termasuk adapter yang dipatri |
