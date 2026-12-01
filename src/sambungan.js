// Sambungan keluar ke gateway (wss://<gateway>/mesin/ws): pengguna tidak perlu membuka port. Pesan pertama = halo
// dengan token perangkat. Putus biasa -> sambung lagi (1, 2, 4 ... 30 detik). Kode tutup dari gateway:
//   4011 token dicabut (Putuskan di web): akun lokal dihapus, berhenti         -> 'dicabut'
//   4012 protokol tidak didukung: mesin perlu diperbarui, berhenti             -> 'berhenti' ('protokol')
//   4002 digantikan sambungan lain dengan token yang sama, berhenti           -> 'berhenti' ('digantikan')
//        (menyambung lagi akan saling menggeser tanpa akhir)
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { hapusAkun, PROTOKOL } from './konfig.js';

const DIAM_MAKS_MS = 70_000; // gateway mengirim ping tiap 25 detik; tanpa kabar selama ini = sambungan mati

export class Sambungan extends EventEmitter {
  constructor({ gateway, token, info, penangan, jedaAwal = 1000, jedaMaks = 30_000 }) {
    super();
    this.url = `${gateway.replace(/^http/, 'ws').replace(/\/+$/, '')}/mesin/ws`;
    this.token = token;
    this.info = info;
    this.penangan = penangan;
    this.jedaAwal = jedaAwal;
    this.jedaMaks = jedaMaks;
    this.jeda = jedaAwal;
    this.ws = null;
    this.jalan = false;
    this.id = null;
  }

  mulai() {
    if (this.jalan) return;
    this.jalan = true;
    this.#sambung();
  }

  berhenti(alasan) {
    this.jalan = false;
    clearTimeout(this.ulang);
    clearTimeout(this.diam);
    if (this.ws && this.ws.readyState <= 1) this.ws.close(1000);
    if (alasan) this.emit('berhenti', alasan);
  }

  /** Perbarui info halo (mis. kemampuan) untuk sambungan berikutnya. */
  aturInfo(baru) {
    this.info = { ...this.info, ...baru };
  }

  /** Kabar ke semua tab web akun ini (mis. status, kemajuan render). */
  kabar(jenis, isi = {}) {
    this.#kirim({ ...isi, t: 'kabar', jenis });
  }

  #kirim(m) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  #jagaDiam() {
    clearTimeout(this.diam);
    this.diam = setTimeout(() => this.ws?.terminate(), DIAM_MAKS_MS);
    this.diam.unref?.();
  }

  #sambung() {
    if (!this.jalan) return;
    const ws = new WebSocket(this.url, { handshakeTimeout: 15_000 });
    this.ws = ws;
    ws.on('open', () => {
      this.#jagaDiam();
      ws.send(JSON.stringify({ t: 'halo', token: this.token, protokol: PROTOKOL, ...this.info }));
    });
    ws.on('ping', () => this.#jagaDiam());
    ws.on('message', async (data) => {
      this.#jagaDiam();
      let m;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (m.t === 'ok') {
        this.id = m.id;
        this.jeda = this.jedaAwal;
        this.emit('tersambung', { id: m.id });
      } else if (m.t === 'perintah') {
        const hasil = await this.penangan(m);
        if (ws === this.ws) this.#kirim({ t: 'balas', ke: m.dari, id: m.id, ...hasil });
      }
    });
    ws.on('error', () => undefined);
    ws.on('close', (kode) => {
      clearTimeout(this.diam);
      if (ws !== this.ws) return;
      if (kode === 4011) {
        hapusAkun();
        this.jalan = false;
        return this.emit('dicabut');
      }
      if (kode === 4012) return this.berhenti('protokol');
      if (kode === 4002) return this.berhenti('digantikan');
      if (!this.jalan) return;
      this.emit('terputus', { kode });
      this.ulang = setTimeout(() => this.#sambung(), this.jeda);
      this.jeda = Math.min(this.jedaMaks, this.jeda * 2);
    });
  }
}
