<p align="center">
  <b>◆ hypeframe</b><br>
  Mesin lokal untuk <a href="https://hype-frame.com">HypeFrame Web</a>.<br>
  Klip dari kode, render video, dan agen AI berjalan di perangkatmu sendiri. Web hanya tampilannya.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/hypeframe"><img alt="npm" src="https://img.shields.io/npm/v/hypeframe?color=3DD6C3&label=npm"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/lisensi-MIT-3DD6C3"></a>
  <a href="README.md"><img alt="English" src="https://img.shields.io/badge/read-English-B49CFF"></a>
</p>

```bash
curl -fsSL https://hype-frame.com/install | bash
```

> **Pratinjau.** HypeFrame Web sedang dibuka bertahap. Protokol dan perintah masih bisa berubah sebelum versi 1.0.

## Daftar isi

- [Cara kerja](#cara-kerja)
- [Pasang](#pasang)
- [Mulai cepat](#mulai-cepat)
- [Perintah](#perintah)
- [Render](#render)
- [Keamanan dan privasi](#keamanan-dan-privasi)
- [Folder data](#folder-data)
- [Memecahkan masalah](#memecahkan-masalah)
- [Untuk pengembang](#untuk-pengembang)
- [Lisensi](#lisensi)

## Cara kerja

```
 Browser kamu (HP / PC)                Server HypeFrame                    Perangkat kamu
┌──────────────────────────┐     ┌──────────────────────────┐     ┌──────────────────────────────┐
│ HypeFrame Web            │◄───►│ Gateway                  │◄────│ hypeframe (mesin lokal)      │
│ editor, pratinjau,       │ WS  │ akun, daftar perangkat,  │ WS  │ (menghubungi gateway lebih   │
│ project tersimpan di     │     │ meneruskan pesan kendali │     │  dulu, tanpa membuka port)   │
│ browser                  │     └──────────────────────────┘     │ Chrome tanpa layar + ffmpeg  │
│                          │◄────────── http://127.0.0.1 ─────────│ layanan render lokal         │
└──────────────────────────┘   berkas project dan hasil render    └──────────────────────────────┘
                               langsung, tidak lewat server
```

- **Sambungan.** Mesin membuka sambungan keluar ke gateway HypeFrame. Tidak perlu membuka port atau mengatur router.
- **Yang lewat gateway hanya pesan kendali kecil**, misalnya "status" dan "minta kunci render".
- **Berkas tidak lewat server.** Project dan hasil render berpindah langsung antara browser dan mesin lewat
  `127.0.0.1`, di perangkat yang sama.
- **Mesin motion yang sama.** Render memakai mesin motion yang sama dengan aplikasi HypeFrame di HP dan render server,
  jadi hasilnya sama.

## Pasang

**macOS dan Linux**

```bash
curl -fsSL https://hype-frame.com/install | bash
```

**Windows** (PowerShell)

```powershell
irm https://hype-frame.com/install.ps1 | iex
```

Pemasang mengunduh satu program `hypeframe` dari [GitHub Releases](https://github.com/sairidev/hypeframe/releases),
mencocokkannya dengan `SHA256SUMS`, menaruhnya di `~/.hypeframe/bin`, lalu menambahkan folder itu ke `PATH`.
**Tidak perlu Node.js.** Setelah itu buka terminal baru dan ketik `hypeframe`. Untuk versi tertentu:
`HYPEFRAME_VERSION=0.3.0` (bash: `curl … | HYPEFRAME_VERSION=0.3.0 bash`). Untuk memperbarui: `hypeframe update`.

**Android** (di Termux dari [F-Droid](https://f-droid.org/packages/com.termux/), disarankan, atau
[Google Play](https://play.google.com/store/apps/details?id=com.termux), Android 11 ke atas; keduanya tidak bisa saling
menimpa, jadi hapus yang satu sebelum memasang yang lain)

```bash
pkg install -y curl && curl -fsSL https://hype-frame.com/install | bash
termux-wake-lock; hypeframe start
```

Di Termux, pemasang yang sama menyiapkan semuanya sendiri lewat `pkg`: Node.js, ffmpeg, dan Chromium (untuk render;
unduhan besar, sekali saja; lewati dengan `--no-render`), lalu hypeframe dari npm. `termux-wake-lock` menjaga Android
tidak menghentikan mesin saat layar mati; biarkan Termux terbuka. Agen AI di HP berjalan di Linux mini (Ubuntu lewat
`proot-distro`) yang disiapkan sendiri saat kamu pertama memasang agen (sekitar 100 MB, sekali saja); login agennya
terbuka di browser HP.

**Dengan Node.js** (20.3 atau lebih baru), paket npm-nya sama saja:

```bash
npx hypeframe          # jalankan sekali, tanpa memasang
npm i -g hypeframe     # pasang tetap
```

| | |
|---|---|
| Sistem | Windows 10/11 (x64; ARM64 lewat emulasi), macOS (Apple Silicon atau Intel), Linux x64 atau arm64 (glibc atau musl/Alpine) |
| Android | Lewat Termux: pemasang menambahkan Node.js, ffmpeg, dan Chromium lewat `pkg`. Bisa tidaknya render tergantung Chromium itu (`hypeframe doctor` memberi tahu); agen yang hanya punya program glibc tidak bisa jalan di sana. |
| iPhone / iPad | Tidak bisa menjalankan mesin. Pakai HypeFrame Web dengan render "Di browser ini". |
| Chrome | Memakai Chrome atau Edge yang sudah terpasang. Kalau tidak ada, Chrome for Testing diunduh sekali (± 150 MB). |
| ffmpeg | Ikut di paket npm. Program tunggal mengunduh ffmpeg yang sama sekali saja (± 28 MB) dan memeriksa sha256-nya. |
| RAM | 8 GB atau lebih untuk video 1080p. 4 GB cukup untuk video kecil. |
| Disk | ± 120 MB untuk program, ditambah Chrome dan ffmpeg bila diunduh. |

## Mulai cepat

1. Buka [HypeFrame Web](https://hype-frame.com) lalu masuk dengan akun Google.
2. Di perangkat yang akan bekerja, [pasang](#pasang) hypeframe, buka terminal baru, lalu jalankan `hypeframe`.

```
  ◆ hypeframe v0.3.0
  mesin lokal untuk HypeFrame Web

  Akun       ▲ belum tersambung
  Mesin      mati
  Perangkat  LAPTOP-RAFI (windows)
  Render     Chrome · GPU mati
  24 jam     -
  Versi      0.3.0 · Bun 1.4.4 (standalone)

◆  Mau apa?
│  ● Nyalakan mesin (sambungkan akun dulu)
│  ○ Buka HypeFrame Web
│  ○ ✦ Asisten AI (belum ada agen)
│  ○ Pengaturan (nama, bahasa, nyala otomatis, akun)
│  ○ Bantuan & perawatan (periksa, perbarui, panduan awal)
│  ○ Keluar
└
```

Saat pertama dibuka, panduan singkat menuntun memilih bahasa, menyambungkan akun HypeFrame, memilih asisten AI, lalu
menyalakan mesin; setiap langkah bisa dilewati, dan panduannya ada di **Bantuan & perawatan** setelahnya. Nama agen di
perintah boleh singkat: `hypeframe agent add codex` (atau `antigravity`, `opencode`).

3. Pilih **Nyalakan mesin**. Mesin mencetak kode dan tautan, lalu membuka browser:

```
16:03:20  ● Buka https://hype-frame.com/sambung?kode=KJ4M-7QXP lalu tekan Sambungkan. Kode: KJ4M-7QXP
```

4. Periksa nama perangkat di halaman itu, lalu tekan **Sambungkan**.

```
16:03:31  ✔ Tersambung ke akun r***@gmail.com
16:03:32  ✔ Mesin siap. Biarkan jendela ini terbuka selama memakai HypeFrame Web.
16:03:32  ↳ Tekan Ctrl+C untuk berhenti.
16:03:36  ✔ Render siap (Chrome 131.0.6778.86).
```

Biarkan jendela itu terbuka: di sana tercatat render dan apa yang dikerjakan asisten AI (obrolan dibuka, tiap pesan,
alat yang dipakai, permintaan izin, selesai). Tekan **Enter** kapan saja untuk melihat status sekarang. Di HypeFrame
Web, pojok layar menampilkan **"Mesin: LAPTOP-RAFI · tersambung"**. Lain
kali cukup jalankan `hypeframe` lagi; perangkat yang sudah tersambung tidak perlu kode baru.

Teks terminal memakai Bahasa Indonesia bila sistemmu berbahasa Indonesia, selain itu bahasa Inggris. Kunci pilihannya
dengan `hypeframe config --language id|en|auto` atau `HYPEFRAME_LANG`.

## Perintah

`hypeframe` tanpa perintah membuka menu di terminal. Di luar terminal (layanan, nyala otomatis, CI) mesin langsung
menyala. Setiap pilihan menu juga ada sebagai perintah:

| Perintah | Fungsi |
|---|---|
| `hypeframe start` | Nyalakan mesin; menyambungkan akun dulu bila perlu |
| `hypeframe login` | Sambungkan perangkat ini ke akun HypeFrame |
| `hypeframe logout` | Hapus token perangkat dari komputer ini (`keluar` juga bisa). Untuk mencabut dari sisi akun, pakai **Putuskan** di web |
| `hypeframe status` | Akun, mesin, render, versi |
| `hypeframe open` | Buka HypeFrame Web di browser |
| `hypeframe doctor` | Periksa Node, ruang disk, ffmpeg, Chrome dan encodernya, gateway, web |
| `hypeframe bench` | Ukur encoding H.264 720p dan 1080p di Chrome render; perkiraan untuk video 60 detik |
| `hypeframe history` | Render 24 jam terakhir, dengan lokasi berkasnya |
| `hypeframe autostart on\|off` | Nyalakan mesin saat masuk ke komputer (folder Startup / LaunchAgent / systemd user) |
| `hypeframe config` | Nama perangkat, GPU, bahasa; interaktif di terminal |
| `hypeframe clean` | Hapus Chrome unduhan, cache halaman render, log lama, dan render yang gagal. Video yang sudah jadi tetap disimpan |
| `hypeframe report` | Buat laporan masalah (versi, pengaturan, log terbaru) dengan token disamarkan |
| `hypeframe update` | Perbarui ke versi terbaru (menjalankan pemasang lagi, atau `npm i -g hypeframe@latest` untuk pemasangan npm) |
| `hypeframe agent list` | Agen AI di komputer ini dan apakah sudah siap |
| `hypeframe agent check <id>` | Coba buka obrolan dengan agen dan tunjukkan alasannya kalau gagal (mis. `antigravity`), dengan kata-kata agennya sendiri |
| `hypeframe agent add\|login\|remove <id>` | Pasang agen lalu masuk dengan akunmu sendiri (`antigravity-acp`, `codex-acp`, `opencode`), masuk akun lagi, atau lepas. Agen yang sudah kamu pasang sendiri dipakai apa adanya; `--download` tetap mengambil unduhan resmi |
| `hypeframe blender status\|pasang\|hapus` | Blender untuk Studio Blender: lihat Blender yang ditemukan dan GPU-nya, unduh Blender 5.3.1 resmi (dicek sha256), atau hapus |
| `hypeframe blender path <berkas>` | Pakai Blender yang kamu pasang sendiri (kosong = cari otomatis lagi) |

| Pilihan | Arti |
|---|---|
| `--gpu` / `--no-gpu` | Render memakai GPU perangkat: lebih cepat untuk WebGL berat. Tanpa itu, render memakai SwiftShader seperti render server, jadi hasilnya sama persis |
| `--name <nama>` | Nama perangkat di web (bawaan: nama komputer, paling panjang 40 huruf) |
| `--no-browser` | Jangan buka browser saat menyambungkan; tautan tetap dicetak. Untuk server tanpa layar |
| `--language id\|en\|auto` | Bahasa terminal (bersama `config`) |
| `--gateway <url>` | Alamat gateway (bawaan `https://api.sairipedia.com`) |
| `--web <url>` | Alamat HypeFrame Web (bawaan `https://hype-frame.com`). Halaman render diambil dari sini, dan hanya alamat ini yang boleh memakai layanan render lokal |

Ejaan 0.1.0 `--nama` dan `--tanpa-browser` tetap berlaku.

| Variabel lingkungan | Arti |
|---|---|
| `HYPEFRAME_GATEWAY_URL`, `HYPEFRAME_WEB_URL` | Sama dengan `--gateway`, `--web` |
| `HYPEFRAME_DIR` | Folder data (bawaan `~/.hypeframe`) |
| `HYPEFRAME_CHROME` | Chrome tertentu, menggantikan pencarian otomatis |
| `HYPEFRAME_BLENDER` | Blender tertentu, menggantikan pencarian otomatis |
| `HYPEFRAME_LANG` | `id` atau `en` |
| `NO_COLOR`, `FORCE_COLOR` | Matikan atau paksa warna terminal |

Satu folder data hanya menjalankan satu mesin. Salinan kedua berhenti dengan pesan "Mesin sudah berjalan di terminal
lain."

### Mengelola perangkat

Halaman **Setelan → Perangkat saya** di HypeFrame Web menampilkan nama, sistem, status, versi mesin, dan kesiapan render
tiap perangkat. Kamu bisa **ganti nama**, **jadikan utama** (dipakai bila beberapa tersambung), atau **putuskan** (token
dicabut dan mesin di komputer itu langsung berhenti). Satu akun paling banyak **5 perangkat**. Mesin yang terlalu lama
ditandai **Perlu diperbarui**: jalankan `hypeframe update` atau `npx hypeframe@latest`.

## Render

**Yang dirender di mesin:** simpan video bila "Di mesin" dipilih, dan klip dari kode (mesin dulu, lalu render server
untuk paket Max, lalu browser).

**Jalannya satu render**

1. Web meminta kunci render ke mesin lewat gateway, lalu mengirim project langsung ke `http://127.0.0.1:<port>` per
   potongan 8 MB, masing-masing dengan sidik sha256.
2. Mesin membuka Chrome tanpa layar dengan profil baru dan memuat halaman render HypeFrame. Halaman itu diambil dari
   HypeFrame Web dan disimpan per versi; berkas yang jarang dipakai seperti huruf dan efek diambil saat dibutuhkan.
3. Hasil MP4 (H.264) kembali ke browser. Klip transparan menjadi WebM.

**Batasan:** satu render dalam satu waktu (yang lain antre), paling lama 30 menit per render, hasil disimpan 24 jam.
**Klip transparan** butuh Chrome yang bisa membuat VP9 dengan alpha. Chrome tanpa layar di Windows tidak bisa, jadi
mesin menolaknya dengan cepat dan web membuatnya di tempat lain; terminal memberi tahu hal ini saat mesin menyala.

### Blender (Studio Blender)

Studio Blender di HypeFrame Web menjalankan skrip Python di Blender sungguhan di mesin ini (komputer, server, atau Google
Colab; tidak pernah di browser). Pasang sekali dengan `hypeframe blender pasang` (build resmi Blender 5.3.1, dicek dengan
sha256 terbitannya; di Linux sebagai root pustaka X/GL yang dibutuhkan dipasang dengan apt-get), atau tunjuk Blender
sendiri dengan `hypeframe blender path`. Mesin memberi tahu web Blender yang ada dan GPU Cycles yang bisa dipakai (OptiX,
CUDA, HIP, Metal, oneAPI). Paket tugas berisi `blender.json` (hasil, mesin render, sampel, bingkai, ukuran), `skrip.py`, dan
berkas project; pembungkus HypeFrame menerapkan setelan di sekitar skrip lalu mengembalikan MP4 (WebM dengan alfa), PNG,
`.glb` beranimasi, atau berkas `.blend`. Galat skrip kembali dengan traceback Blender. Blender adalah perangkat lunak GPL
yang dijalankan sebagai program terpisah; tidak dibundel dengan HypeFrame.

## Agen AI

Mengobrol dengan agen AI yang berjalan di komputer ini, dari halaman Asisten di HypeFrame Web (di komputer ini, atau di
HP/tablet selama mesin menyala). Siapkan tiap agen sekali di terminal: jalankan `hypeframe`, pilih **✦ Asisten AI**,
pilih agennya, lalu **Pasang dan masuk akun** (atau `hypeframe agent add <id>`).

Setiap agen masuk dengan **akun dan langgananmu sendiri**; HypeFrame tidak membayar atau meneruskan layanan AI apa pun.

| Agen | Id | Akun |
|---|---|---|
| Antigravity | `antigravity-acp` | akun Google-mu (termasuk paket Google AI) |
| Codex | `codex-acp` | akun ChatGPT-mu (Plus, Pro…), lewat "Sign in with ChatGPT" |
| OpenCode | `opencode` | penyedia yang kamu atur di OpenCode |

Claude Code tidak ditawarkan: Anthropic tidak mengizinkan login langganan Claude Pro/Max di aplikasi lain, hanya kunci
API. Punya langganan Claude? Pakai aplikasi Claude sendiri lalu sambungkan HypeFrame lewat MCP (HypeFrame Web →
Setelan → MCP).

- Agen diunduh dari [ACP Registry](https://agentclientprotocol.com) resmi dan dicocokkan dengan sha256-nya, lalu
  dijalankan tanpa diubah. Agen yang sudah kamu pasang sendiri (program yang sama di `PATH`; di Windows berkas `.exe`)
  dipakai tanpa diunduh lagi, dan **Lepas** tidak menghapus salinan milikmu.
- Setiap obrolan bekerja di `~/.hypeframe/proyek/<project>`. Yang dijaga HypeFrame:
  - baca/tulis berkas lewat HypeFrame di luar folder itu ditolak;
  - permintaan izin untuk tempat di luar folder itu ditolak tanpa ditanyakan;
  - permintaan yang tidak menyebut tempat, dan perintah terminal, mengikuti mode izin di web (Setelan > Izin alat AI):
    Manual bertanya dulu, Otomatis langsung menjalankan, Tidak menolak;
  - mode agen yang melewati izin (mis. "bypass permissions", "accept edits", atau "full access" di setelan agenmu) dikembalikan
    ke mode biasa di setiap obrolan, dan tidak ditawarkan di web.
- Alat bawaan agen yang tidak pernah bertanya mengikuti setelan agen itu sendiri, dan HypeFrame tidak mengurung proses
  agen. Biarkan setiap agen di setelan "tanya".
- Model, mode, dan pilihan lain agen bisa dipilih di web.
- Riwayat obrolan disimpan di folder project (`riwayat/`, paling besar 2 MB per obrolan) dan di browser. Gateway hanya
  meneruskan.
- Berkas yang dibuat agen di folder project (gambar, audio, video, huruf, Lottie/JSON, sampai 4 MB) masuk ke project
  yang terbuka lewat alat `add_file_from_computer`.
- **Terminal penuh** (0.9.3): tombol terminal di obrolan agen di web membuka program terminal asli agen itu di perangkat
  ini (TUI OpenCode, Codex CLI, `agy` Antigravity) di tab browser tersebut, jadi semua perintah, pengaturan, model, dan
  mode agen bisa dipakai. Di dalamnya berlaku setelan agen itu sendiri (aturan izin HypeFrame hanya untuk alat HypeFrame
  yang ia dapat). Codex CLI diunduh sekali dari rilis GitHub resminya (sha256 diperiksa), kecuali `codex` sudah
  terpasang. Butuh program dari pemasang (terminal semu Bun, juga di Windows), atau Node di Linux dan Android.

## Keamanan dan privasi

- **Hanya pesan yang diizinkan.** Mesin menerima `status`, `kunci` (kunci render), dan pesan obrolan agen
  (`agen.mulai`, `agen.kirim`, `agen.izin`, `agen.batal`, `agen.opsi`, `agen.riwayat`, `agen.akun`), terminal penuh agen
  (`terminal.buka`, `terminal.tutup`, dan aliran `tty`-nya), selain itu ditolak. Gateway juga menyaring, tetapi mesin
  tidak bergantung pada itu. Pesan obrolan hanya sampai ke agen yang kamu pasang dan masuki akunnya di komputer ini.
  Terminal penuh hanya menjalankan program terminal agen yang terpasang di folder project-nya (bukan shell sendiri),
  untuk tab pemilik mesin yang sudah masuk; ketikan hanya diterima dari tab yang memegangnya, dan terminal yang 15 menit
  tidak dibuka ditutup.
- **Layanan render lokal** hanya mendengarkan di `127.0.0.1`. CORS hanya untuk alamat HypeFrame Web, dengan izin akses
  jaringan lokal dari Chrome. Setiap render butuh tiket bertanda tangan (HMAC-SHA256) dengan kunci acak yang dibuat
  setiap mesin menyala; kunci itu hanya diberikan lewat gateway ke tab yang masuk dengan akun pemilik mesin.
- **Chrome yang merender tidak punya internet.** Semua nama host diblokir kecuali `127.0.0.1`, jadi kode di klip tidak
  bisa mengirim data keluar.
- **Token perangkat** (`hfm_…`) tersimpan di `~/.hypeframe/akun.json`, hanya bisa dibaca pemilik. Token tidak pernah
  dicetak, dan disamarkan di berkas log maupun laporan masalah. Gateway hanya menyimpan sidiknya (sha256).
- **Kode pancingan.** Jangan menyetujui kode yang tidak kamu jalankan sendiri. Bila kode diminta dari jaringan yang
  berbeda dengan browser kamu, halaman persetujuan menampilkan peringatan.
- **Yang dikirim ke server:** nama perangkat, sistem operasi, versi mesin, kemampuan render, port lokal, dan daftar agen
  (id, nama, siap). Obrolan agen lewat gateway ke tab browser milikmu sendiri dan tidak disimpan di sana. Project dan
  video tidak dikirim.

Menemukan celah keamanan? Lihat [SECURITY.md](SECURITY.md).

## Folder data

```
~/.hypeframe/
├── bin/hypeframe      program tunggal (pemasang curl)
├── akun.json          token perangkat (hanya dibaca pemilik)
├── settings.json      nama, GPU, bahasa, alamat
├── mesin.kunci        satu mesin per folder
├── agen/<id>/         agen AI terpasang (cara menjalankannya; kunci API yang kamu ketik, hanya bisa dibaca pemilik;
│                      kerja/ = folder kosong tempat proses agen dimulai)
├── proyek/<project>/  folder kerja agen (satu-satunya tempat agen boleh membaca dan menulis); riwayat/ = riwayat obrolan
├── log/hypeframe.log  log teks biasa, token disamarkan (diputar tiap 1 MB)
├── cache/
│   ├── chrome/        Chrome for Testing (bila diunduh)
│   ├── ffmpeg/        ffmpeg untuk program tunggal (unduhan terverifikasi)
│   └── halaman/<ver>/ halaman render dari HypeFrame Web (2 versi terakhir)
└── kerja/render/      tugas render dan hasilnya (dihapus otomatis)
```

Untuk menghapus semuanya: tekan **Putuskan** di web, jalankan `hypeframe autostart off`, hapus folder `~/.hypeframe`, lalu hapus baris `# hypeframe` yang ditambahkan pemasang di profil shell (Windows: entri `.hypeframe\bin` di `PATH` pengguna). Pemasangan npm dihapus dengan `npm rm -g hypeframe`.

## Memecahkan masalah

Mulai dengan `hypeframe doctor`: semua kebutuhan mesin diperiksa, dan yang menghalangi render ditandai.

| Gejala | Penyebab dan cara mengatasi |
|---|---|
| `hypeframe` tidak dikenal tepat setelah dipasang | Buka terminal baru supaya `PATH` yang baru terbaca |
| `npx` tidak dikenal | Node.js belum terpasang atau terlalu lama. Pakai pemasang curl/PowerShell, atau pasang Node.js 20.3+ |
| "Gateway tidak terjangkau. Mencoba lagi..." | Internet atau server bermasalah. Mesin terus mencoba sendiri |
| "Kode sudah kedaluwarsa" | Kode berlaku 10 menit. Jalankan `hypeframe` lagi |
| "Akun ini sudah punya 5 perangkat" | Putuskan satu perangkat di **Perangkat saya** |
| Web menampilkan "terputus" | Jendela mesin tertutup, komputer tidur, atau internet putus. Jalankan lagi; mesin juga menyambung ulang sendiri |
| "Render di mesin ini belum bisa: …" | Chrome atau halaman render belum siap. Mesin mencoba lagi tiap 10 menit. Periksa internet, atau atur `HYPEFRAME_CHROME` |
| Web: "mesin tidak bisa dijangkau dari browser ini" | Web dibuka di perangkat lain, atau izin akses jaringan lokal ditolak. Buka web di perangkat yang sama dan izinkan aksesnya. Sementara itu video dibuat di browser |
| "klip transparan dibuat di tempat lain" | Chrome ini tidak punya VP9 alpha. Klip transparan dibuat di server atau browser |
| "Versi mesin ini terlalu lama" | `hypeframe update` atau `npx hypeframe@latest` |
| "sudah tersambung dari jendela atau komputer lain" | Token yang sama dipakai di tempat lain. Tutup salah satunya |
| Render 1080p gagal "Encoding error." | Memori tidak cukup. Tutup aplikasi lain, atau pilih kualitas **Hemat** |

Masih bermasalah? Jalankan `hypeframe report` dan kirim berkasnya ke tim HypeFrame.

## Untuk pengembang

Repo ini monorepo kecil bergaya [OpenCode](https://opencode.ai): TypeScript, Bun untuk alat kerja, dan paket yang
berjalan di Node.js biasa. Struktur folder, perintah pengembangan, dan protokol ada di [README.md](README.md#development)
(bahasa Inggris), juga [CONTRIBUTING.md](CONTRIBUTING.md) dan [AGENTS.md](AGENTS.md).

```bash
npm install
npm run dev -- status       # jalankan dari sumber (tsx)
npm run typecheck
npm test
npm run build
```

## Lisensi

[MIT](LICENSE) untuk kode di repo ini. Paket yang ikut terpasang membawa lisensinya sendiri: `ws`, `yauzl`,
`picocolors`, `@clack/prompts` (MIT); `puppeteer-core`, `@puppeteer/browsers` (Apache-2.0); `ffmpeg-static`
(GPL-3.0-or-later, termasuk biner ffmpeg yang diunduhnya; program tunggal mengunduh ffmpeg yang sama). Program tunggal juga berisi runtime [Bun](https://bun.sh) (MIT; berisi JavaScriptCore, LGPL-2.1).

Chrome for Testing diunduh dari Google dengan ketentuan Google. Halaman render HypeFrame (termasuk Remotion dan GSAP)
**tidak** ada di paket ini; halaman itu diambil dari HypeFrame Web saat dipakai dan mengikuti lisensinya masing-masing.
