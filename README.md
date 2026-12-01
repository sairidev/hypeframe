# HypeFrame Mesin

Mesin di perangkat untuk **HypeFrame Web**. Klip dari kode, render video, dan (segera) asisten AI berjalan di
komputer kamu sendiri. Web HypeFrame hanya menjadi tampilannya.

```bash
npx hypeframe-mesin
```

> **Status: pratinjau.** HypeFrame Web sedang dibuka bertahap. Protokol dan perintah di bawah bisa berubah sebelum
> versi 1.0.

## Daftar isi

- [Cara kerja](#cara-kerja)
- [Kebutuhan](#kebutuhan)
- [Mulai cepat](#mulai-cepat)
- [Pilihan perintah](#pilihan-perintah)
- [Mengelola perangkat](#mengelola-perangkat)
- [Render](#render)
- [Keamanan dan privasi](#keamanan-dan-privasi)
- [Folder data](#folder-data)
- [Memecahkan masalah](#memecahkan-masalah)
- [Untuk pengembang](#untuk-pengembang)
- [Lisensi](#lisensi)

## Cara kerja

```
 Browser kamu (HP / PC)                Server HypeFrame                    Perangkat kamu
â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”     â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”     â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
â”‚ HypeFrame Web            â”‚â—„â”€â”€â”€â–ºâ”‚ Gateway                  â”‚â—„â”€â”€â”€â”€â”‚ hypeframe-mesin              â”‚
â”‚ editor, pratinjau,       â”‚ WS  â”‚ akun, daftar perangkat,  â”‚ WS  â”‚ (menghubungi gateway lebih   â”‚
â”‚ project tersimpan di     â”‚     â”‚ meneruskan pesan kendali â”‚     â”‚  dulu, tanpa membuka port)   â”‚
â”‚ browser                  â”‚     â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜     â”‚ Chrome tanpa layar + ffmpeg  â”‚
â”‚                          â”‚â—„â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ http://127.0.0.1 â”€â”€â”€â”€â”€â”€â”€â”€â”€â”‚ layanan render lokal         â”‚
â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜   berkas project dan hasil render    â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
                               langsung, tidak lewat server
```

- **Sambungan.** Mesin membuka sambungan keluar ke gateway HypeFrame. Kamu tidak perlu membuka port atau mengatur
  router.
- **Pesan lewat gateway.** Yang lewat gateway hanya pesan kendali yang kecil, misalnya "status" dan "minta kunci
  render".
- **Berkas tidak lewat server.** Project dan hasil render dikirim langsung antara browser dan mesin lewat
  `127.0.0.1`, di perangkat yang sama.
- **Mesin motion yang sama.** Render memakai mesin motion yang sama dengan aplikasi HypeFrame di HP dan render
  server, jadi hasilnya sama.

## Kebutuhan

| | |
|---|---|
| Node.js | 20.3 atau lebih baru ([unduh](https://nodejs.org/id/download)) |
| Sistem | Windows 10/11, macOS, Linux (x64 atau arm64) |
| Android | Lewat Termux (`pkg install nodejs`). Asisten bisa jalan; render hanya bila Chromium tersedia. Untuk Android, aplikasi HypeFrame (APK) tetap cara termudah. |
| iPhone / iPad | Tidak bisa menjalankan mesin. Pakai HypeFrame Web dengan render "Di browser ini". |
| Chrome | Memakai Chrome atau Edge yang sudah terpasang. Kalau tidak ada, Chrome for Testing diunduh sekali (Â± 150 MB). |
| RAM | Disarankan 8 GB atau lebih untuk video 1080p. 4 GB cukup untuk video kecil. |

## Mulai cepat

1. Buka HypeFrame Web lalu masuk dengan akun Google.
2. Di komputer yang akan dipakai, buka Terminal (Windows: PowerShell) dan jalankan:

   ```bash
   npx hypeframe-mesin
   ```

3. Mesin menampilkan kode dan tautan, lalu mencoba membuka browser:

   ```
   HypeFrame mesin 0.1.0 (windows, LAPTOP-RAFI)
   Buka https://hypeframe.sairipedia.com/sambung?kode=KJ4M-7QXP lalu tekan Sambungkan. Kode: KJ4M-7QXP
   ```

4. Di halaman itu, periksa nama perangkatnya, lalu tekan **Sambungkan**.
5. Terminal menampilkan:

   ```
   Tersambung ke akun r***@gmail.com
   Mesin siap. Biarkan jendela ini terbuka selama memakai HypeFrame Web.
   Render siap (Chrome 131.0.6778.86).
   ```

Biarkan jendela itu terbuka. Di HypeFrame Web, pojok layar menampilkan **"Mesin: LAPTOP-RAFI Â· tersambung"**.

Lain kali cukup jalankan `npx hypeframe-mesin` lagi. Perangkat yang sudah tersambung tidak perlu kode baru.

## Pilihan perintah

```
npx hypeframe-mesin [--nama NAMA] [--gpu] [--tanpa-browser] [--gateway URL] [--web URL]
npx hypeframe-mesin keluar
```

| Pilihan | Arti |
|---|---|
| `--nama NAMA` | Nama perangkat yang tampil di web (bawaan: nama komputer, paling panjang 40 huruf). Bisa diganti juga dari web. |
| `--gpu` | Render memakai GPU perangkat: lebih cepat untuk efek WebGL berat. Tanpa pilihan ini, render memakai SwiftShader seperti server render, supaya hasilnya sama persis. |
| `--tanpa-browser` | Tidak membuka browser saat menyambungkan. Tautannya tetap dicetak. Berguna untuk server tanpa layar. |
| `--gateway URL` | Alamat gateway (bawaan `https://api.sairipedia.com`). |
| `--web URL` | Alamat HypeFrame Web (bawaan `https://hypeframe.sairipedia.com`). Halaman render diambil dari sini, dan hanya alamat ini yang boleh memakai layanan render lokal. |
| `keluar` | Menghapus token perangkat dari komputer ini. Untuk memutus dari sisi akun, pakai **Putuskan** di web. |

Variabel lingkungan:

| Variabel | Arti |
|---|---|
| `HYPEFRAME_GATEWAY_URL` | Sama dengan `--gateway`. |
| `HYPEFRAME_WEB_URL` | Sama dengan `--web`. |
| `HYPEFRAME_MESIN_DIR` | Folder data (bawaan `~/.hypeframe-mesin`). |
| `HYPEFRAME_CHROME` | Jalur Chrome tertentu, menggantikan pencarian otomatis. |

Satu folder data hanya bisa dipakai satu mesin sekaligus. Menjalankan dua kali menghasilkan pesan "Mesin sudah
berjalan di terminal lain."

## Mengelola perangkat

Halaman **Setelan â†’ Perangkat saya** di HypeFrame Web menampilkan untuk setiap perangkat:

- nama;
- sistem operasi;
- status (tersambung / terputus);
- versi mesin;
- kesiapan render.

Aksi yang tersedia:

- **Ganti nama.**
- **Jadikan utama.** Mesin ini yang dipakai bila ada beberapa yang tersambung.
- **Putuskan.** Token perangkat dicabut, dan mesin di komputer itu langsung berhenti dengan pesan "Perangkat ini sudah
  diputus dari akun".

Batasan:

- Satu akun bisa punya paling banyak **5 perangkat**.
- Mesin yang versinya terlalu lama ditandai **Perlu diperbarui**. Perbarui dengan:

  ```bash
  npx hypeframe-mesin@latest
  ```

## Render

**Yang dirender di mesin**
- Simpan video, bila "Di mesin" dipilih.
- Klip dari kode, dengan urutan: mesin dulu, lalu render server untuk paket Max, lalu browser.

**Jalannya satu render**
1. Web meminta kunci render ke mesin lewat gateway, lalu mengirim project langsung ke `http://127.0.0.1:<port>` mesin.
   Project dikirim per potongan 8 MB, masing-masing dengan sidik sha256.
2. Mesin membuka Chrome tanpa layar dengan profil baru, lalu memuat halaman render HypeFrame. Halaman render diambil
   dari HypeFrame Web, disimpan per versi, dan berkas yang jarang dipakai seperti huruf dan efek diambil saat
   dibutuhkan.
3. Hasil MP4 (H.264) diunduh kembali ke browser. Klip transparan menjadi WebM.

**Batasan**
- Satu render dalam satu waktu; render lain menunggu di antrean.
- Satu render paling lama 30 menit.
- Hasil disimpan 24 jam di folder mesin.
- **Klip transparan** butuh Chrome yang bisa membuat VP9 dengan alpha. Chrome tanpa layar di Windows tidak bisa,
  jadi mesin menolaknya dengan cepat dan web membuatnya di tempat lain. Terminal memberi tahu hal ini saat mesin
  menyala.

## Keamanan dan privasi

**Pesan yang diterima mesin**
- Mesin hanya menerima jenis pesan yang diizinkan (`status`, `kunci`). Gateway dan mesin sama-sama menolak jenis lain,
  jadi server tidak bisa menyuruh mesin menjalankan perintah sembarangan.
- Terminal jarak jauh tidak ada.

**Layanan render lokal**
- Hanya mendengarkan di `127.0.0.1`.
- CORS hanya untuk alamat HypeFrame Web, dengan izin "akses jaringan lokal" dari Chrome.
- Setiap render butuh tiket yang ditandatangani (HMAC-SHA256) dengan kunci acak yang dibuat setiap mesin menyala.
- Kunci itu hanya diberikan lewat gateway ke tab yang login dengan akun pemilik mesin.

**Chrome yang merender**
- Tidak punya akses internet; semua nama host diblokir kecuali `127.0.0.1`.
- Kode di klip tidak bisa mengirim data keluar.

**Token perangkat**
- Token (`hfm_â€¦`) tersimpan di `~/.hypeframe-mesin/akun.json`, hanya bisa dibaca pemilik.
- Token tidak pernah dicetak.
- Gateway hanya menyimpan sidiknya (sha256).

**Kode pancingan**
- Jangan menyetujui kode yang tidak kamu jalankan sendiri.
- Bila kode diminta dari jaringan yang berbeda dengan browser kamu, halaman persetujuan menampilkan peringatan.

**Apa yang dikirim ke server**
- Nama perangkat, sistem operasi, versi mesin, kemampuan render, dan port lokal.
- Project dan hasil video tidak dikirim ke server.

## Folder data

```
~/.hypeframe-mesin/
â”œâ”€â”€ akun.json          token perangkat (hanya dibaca pemilik)
â”œâ”€â”€ mesin.kunci        penanda satu mesin per folder
â”œâ”€â”€ cache/
â”‚   â”œâ”€â”€ chrome/        Chrome for Testing (bila diunduh)
â”‚   â””â”€â”€ halaman/<versi>/  halaman render dari HypeFrame Web (2 versi terakhir)
â””â”€â”€ kerja/render/      tugas render dan hasilnya (dihapus otomatis)
```

Untuk menghapus semuanya:

1. tekan **Putuskan** di web;
2. hapus folder `~/.hypeframe-mesin`.

## Memecahkan masalah

| Gejala | Penyebab dan cara mengatasi |
|---|---|
| `npx` tidak dikenal | Node.js belum terpasang atau terlalu lama. Pasang Node.js 20.3+. |
| "Gateway tidak terjangkau. Mencoba lagi..." | Internet atau server sedang bermasalah. Mesin mencoba lagi sendiri. |
| "Kode sudah kedaluwarsa" | Kode berlaku 10 menit. Jalankan lagi `npx hypeframe-mesin`. |
| "Akun ini sudah punya 5 perangkat" | Putuskan satu perangkat di **Perangkat saya**. |
| Penanda di web "terputus" | Jendela mesin tertutup, komputer tidur, atau internet putus. Jalankan lagi; mesin juga menyambung ulang sendiri. |
| "Render di mesin ini belum bisa: â€¦" | Chrome atau halaman render belum siap. Mesin mencoba lagi tiap 10 menit. Periksa internet, atau atur `HYPEFRAME_CHROME`. |
| Web: "mesin tidak bisa dijangkau dari browser ini" | Web dibuka di perangkat lain, atau izin "akses jaringan lokal" ditolak. Buka web di perangkat yang sama dengan mesin dan izinkan aksesnya. Video tetap dibuat di browser. |
| "Klip transparan belum bisa dibuat di mesin ini" | Chrome perangkat ini tidak punya VP9 alpha. Klip transparan dibuat di server atau browser. |
| "Versi mesin ini terlalu lama" | Jalankan `npx hypeframe-mesin@latest`. |
| "Mesin ini sudah tersambung dari jendela atau komputer lain" | Token yang sama dipakai di tempat lain. Tutup salah satunya. |
| Render 1080p gagal "Encoding error." | Memori perangkat tidak cukup. Tutup aplikasi lain, atau pilih kualitas **Hemat**. |

## Untuk pengembang

```
bin/hypeframe-mesin.js    CLI: pairing, sambungan, layanan render, persiapan Chrome
src/konfig.js             folder data, akun lokal, kunci satu-instans
src/pasang.js             pairing kode (seperti `gh auth login`)
src/sambungan.js          WebSocket ke gateway, sambung ulang, kode tutup 4011/4012/4002
src/penangan.js           daftar jenis pesan yang diizinkan
src/render/layanan.js     API render lokal (sama dengan render server HypeFrame)
src/render/kerja.js       Chrome tanpa layar + ffmpeg untuk satu tugas
src/render/chrome.js      mencari/mengunduh Chrome, memeriksa encoder (H.264, VP9 alpha)
src/render/halaman.js     halaman render dari HypeFrame Web, cache per versi
uji/                      uji node:test
```

### Protokol (versi 1)

**Pesan antara mesin dan gateway** (`wss://<gateway>/mesin/ws`)

| Arah | Pesan |
|---|---|
| mesin â†’ gateway | `{t:'halo', token, protokol:1, versi, os, nama, kemampuan:{render, chrome, transparan}, portLokal}` |
| gateway â†’ mesin | `{t:'ok', id}` atau tutup `4001` (halo tidak valid), `4011` (token dicabut), `4012` (protokol lain), `4002` (digantikan) |
| gateway â†’ mesin | `{t:'perintah', dari, id, jenis, ...}` |
| mesin â†’ gateway | `{t:'balas', ke: dari, id, ok, ...}` (hanya ke tab yang meminta) / `{t:'kabar', jenis, ...}` (ke semua tab akun) |

- Pesan paling besar 256 KB.
- Mesin mengirim paling banyak 300 pesan per menit.

**API layanan render lokal** (`http://127.0.0.1:<port>`, `Authorization: Bearer v1.<isi>.<HMAC>`)

| Jalur | Fungsi |
|---|---|
| `POST /tugas` | buat tugas |
| `PUT /tugas/:job/potongan/:n` | potongan paket ZIP, header `x-sha256` |
| `POST /tugas/:job/mulai` | `{jumlah, ukuran, sha256}` |
| `GET /tugas/:job` | status |
| `GET /tugas/:job/hasil` | hasil MP4/WebM, mendukung `Range` |
| `DELETE /tugas/:job` | batalkan |

Paket ZIP berisi `klip.json` (`{klip}`) atau `proyek.json` (`{proyek, setelan}`), ditambah `aset/<id>`.

### Menjalankan uji

```bash
npm install
npm test                          # unit + layanan render dengan perender tiruan
HF_UJI_CHROME=1 npm test          # ditambah render sungguhan dengan Chrome
                                  # butuh halaman render: HF_DIST_RENDER=<folder dist-render>
```

## Lisensi

[MIT](LICENSE) untuk kode di repo ini.

Paket lain yang dipasang npm membawa lisensinya sendiri:

| Paket | Lisensi |
|---|---|
| `ws` | MIT |
| `yauzl` | MIT |
| `puppeteer-core` | Apache-2.0 |
| `@puppeteer/browsers` | Apache-2.0 |
| `ffmpeg-static` | GPL-3.0-or-later (paket dan biner ffmpeg yang diunduhnya) |

Chrome for Testing diunduh dari Google dengan ketentuan Google.

Halaman render HypeFrame (termasuk Remotion dan GSAP di dalamnya) **tidak** ada di paket ini. Halaman itu diambil dari
HypeFrame Web saat dipakai dan mengikuti lisensinya masing-masing.
