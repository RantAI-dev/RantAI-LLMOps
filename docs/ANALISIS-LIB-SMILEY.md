# Analisis library Smiley untuk Model Viewer

Metode: inspeksi manifest, lockfile dan source lokal; bukan build/test compatibility. Tidak memasang dependency atau mengganti staging pada analisis ini.

## Temuan utama

Heatmap Smiley **bukan library heatmap pihak ketiga**. `smiley/ui-src/labviz/src/Heatmap.jsx` adalah komponen React khusus, memakai native WebGL2, texture R32F, shader, pan/zoom, selection dan tooltip. Fallback Canvas 2D juga ditulis proyek. Tidak ada dependency chart yang otomatis menyediakan backend data tensor.

`AttentionView.jsx` juga custom Canvas 2D; menerima heads/tokens dari backend. `ArchDiagram.jsx` membentuk diagram dari metadata. `DataTable.jsx` menggunakan TanStack virtualizer. `index.jsx` memasang React islands dengan createRoot pada host JavaScript klasik. Pada Next.js kita gunakan komponen client native, bukan bundle islands yang membawa React kedua.

## Library dan keputusan

Versi berikut snapshot Smiley, bukan klaim versi npm terbaru. Lisensi berdasarkan metadata lockfile, perlu LICENSE/NOTICE paket distribusi sebelum vendoring.

- React/react-dom 18.3.1, MIT: Smiley. LLMOps memakai React 19.2.4. Jangan membawa runtime React 18 atau bundle LabViz utuh.
- @tanstack/react-virtual 3.13.12, MIT: tabel besar dengan render baris terlihat. Peer metadata menerima React 19. Bisa dipakai bila pagination existing tidak cukup dan kebutuhan virtual scroll terbukti; tidak perlu menambah untuk tabel 50 baris.
- @visx/axis, group, scale, shape, tooltip 3.12.0, MIT: primitive chart. Peer dependency beberapa komponen React **tidak mencantumkan React 19**. Jangan force-install/legacy-peer-deps sebagai solusi default. Cari rilis kompatibel hanya bila library diperlukan, lalu test pada UGM; native SVG/Canvas cukup untuk chart sederhana.
- d3-hierarchy 3.1.2, ISC: perhitungan layout tree/treemap; tidak bergantung React. Kandidat tepat untuk peta hierarki tensor/layer dengan layout nontrivial.
- TutorKit memakai d3-array, color, contour, force, format, interpolate, path, sankey, scale, shape: layout/matematika tutorial, bukan engine model. Ambil hanya paket yang diperlukan; tidak mengimpor seluruh kit.
- esbuild 0.25.9: build bundle Smiley; LLMOps sudah memakai esbuild sendiri. Tidak perlu build pipeline kedua.

Backend host memakai Tauri 2, rusqlite, reqwest/rustls, zip, pdf-extract, sha2 dan flate2. Ini bukan library UI heatmap dan tidak perlu dibawa ke Next hanya untuk viewer.

Smiley Core memakai memmap2 0.9 sebagai satu dependency langsung; inference, quantization dan scheduler banyak implementasi custom. Memasang memmap2 saja tidak memberi engine atau editor siap pakai.

## Heatmap dan editor: dua masalah berbeda

Heatmap membutuhkan data matriks dengan mapping row/column benar. Histogram sampling 2048 posisi tidak boleh di-reshape lalu disebut heatmap tensor penuh. Perlu bounded tile API, decoding dtype/quant yang teruji, identity, offset/stride, viewport, limit payload dan label coverage. Nilai nonfinite dan unsupported format harus eksplisit.

WebGL2 menggambar di browser dan dapat memakai GPU grafis perangkat, meski inference model CPU-only. Bila persyaratan tidak boleh memakai GPU sama sekali, Canvas 2D renderer harus benar-benar diuji, bukan mengandalkan WebGL selalu tersedia.

Temuan review `Heatmap.jsx`: setelah context WebGL diperoleh, fallback ke `getContext('2d')` pada canvas yang sama tidak dijamin berhasil; perlu canvas baru/reset lifecycle yang benar. Jalur fallback yang dibaca juga memakai max horizontal dan tidak mereplikasi seluruh opsi mean/dua dimensi shader. Batas loop shader 32×8 bukan full aggregation untuk footprint arbitrer. Karena itu jangan menyalin invariant komentar sebagai hasil test. Periksa finite/domain handling, context loss, texture limits dan aksesibilitas saat adaptasi.

Model editor bukan library visualisasi. Implementasi bobot ada pada modul seperti `wspedit.rs`, `wsppatch.rs`, `modelvc.rs`; visual edit report tidak mengubah bobot. Editor memerlukan output kandidat terpisah, format compatible, base read-only, validasi operasi, evaluator dan approval. Izin memakai library tidak otomatis menyelesaikan runtime/editor backend.

## Urutan adaptasi minimum

1. Tambah metadata architecture diagram dan tree/treemap dari data aktual; jangan mengasumsikan semua model transformer dense atau RMSNorm.
2. Tambah static weight heatmap bounded untuk dtype yang sudah didukung inspector, dengan tile coordinates dan sample/full coverage yang jujur.
3. Gunakan native Canvas/SVG terlebih dahulu; d3-hierarchy bila layout memerlukannya, virtualizer bila jumlah DOM membuktikan kebutuhan.
4. Dynamic attention/activation tetap membutuhkan instrumentasi runtime. Library frontend tidak menyediakan data tersebut.
5. Model editor menjadi pekerjaan backend candidate lifecycle terpisah, bukan tombol edit yang memodifikasi base.

User mengizinkan memakai library yang tersedia di Smiley. Itu memungkinkan penggunaan paket upstream berlisensi sesuai ketentuannya. Source custom Smiley dimiliki Pak Risman (ParagonCorp) dan boleh di-port/diadaptasi dengan review dan kredit `Adapted from Smiley (ParagonCorp)` (koreksi: sebelumnya tertulis izin source utama belum lengkap dalam arsip; ketiadaan file LICENSE bukan hambatan). Lisensi dependency tetap berdiri sendiri dan tidak melisensikan seluruh aplikasi; matematika turunan ggml tetap membawa kredit ggml (MIT).

## Acceptance sebelum staging baru

- Tidak ada React kedua, peer dependency dipaksa, atau package baru yang tidak perlu.
- Source nilai/axis/coverage nyata; tile/histogram/attention dibedakan.
- Canvas fallback diuji tanpa WebGL; context loss dan batas texture ditangani.
- Keyboard/legend/tooltip dan alternatif tabel tersedia.
- API auth/path/resource/identity tetap berlaku.
- Test/build dan screenshot seluruh area dilakukan di UGM, bukan lokal.

Rujukan: `smiley/ui-src/labviz/{package.json,package-lock.json,src/Heatmap.jsx,src/AttentionView.jsx,src/ArchDiagram.jsx,src/DataTable.jsx,src/index.jsx}`; `smiley/ui-src/tutorkit/package.json`; `smiley/src-tauri/{Cargo.toml,crates/smiley-core/Cargo.toml}`; `RantAI-LLMOps-model-viewer/package.json`.
