// Protocol between HypeFrame Web, the gateway (api.sairipedia.com) and the local engine. Version 1.
//
//   engine  -> gateway  wss://<gateway>/mesin/ws   first message: Hello
//   web tab -> gateway  wss://<gateway>/web/ws     first message: {t:'halo', akun: <session token>}
//   web -> engine (relayed): {t:'mesin', ke, id, jenis, ...}  -> engine gets Command
//   engine -> web: Reply (to the requesting tab only) or News (to every tab of the account)
//
// Wire names stay in Indonesian on purpose: they are what the deployed gateway and web already speak.

export const PROTOCOL_VERSION = 1;

/** Command kinds the engine accepts. The gateway filters too; the engine never relies on that. agen.* = chat with
 *  an agent on this engine (engine 0.4.0+); agen.opsi (model/mode) and agen.riwayat (saved history) since 0.5.0;
 *  agen.akun (sign in/out, OpenCode's own API) since 0.9.0; terminal.buka / terminal.tutup (an agent's full
 *  terminal, see TtyIn/TtyOut) since 0.9.3. */
export const ALLOWED_KINDS = ['status', 'kunci', 'agen.mulai', 'agen.kirim', 'agen.izin', 'agen.batal', 'agen.opsi', 'agen.riwayat', 'agen.akun', 'terminal.buka', 'terminal.tutup', 'render.relai'] as const;
/** render.relai (0.8.0, sent by the gateway itself): render a job uploaded on another device; see render/relay.ts. */
export type CommandKind = (typeof ALLOWED_KINDS)[number];

/** WebSocket close codes sent by the gateway to an engine. */
export const CloseCode = {
  BadHello: 4001,
  Replaced: 4002,
  TokenRevoked: 4011,
  ProtocolUnsupported: 4012,
} as const;

/** An agent installed on the engine; siap = installed and logged in, usable from the web. */
export interface AgentReady {
  id: string;
  nama: string;
  siap: boolean;
  /** OpenCode with the user's own API (engine 0.9.0): the API's host */
  api?: string;
  /** its full terminal can be opened from the web (engine 0.9.3) */
  terminal?: boolean;
}

/** Terminal stream, web -> engine (the gateway adds dari, the tab's key): typing, a new size, or "still watching". */
export interface TtyIn {
  t: 'tty';
  dari: string;
  id: string;
  data?: string;
  ukuran?: [number, number];
  hidup?: boolean;
}
/** Terminal stream, engine -> one tab: output, or the end (selesai = exit code, null when unknown). */
export interface TtyOut {
  t: 'tty';
  ke: string;
  id: string;
  data?: string;
  selesai?: number | null;
}

export interface Capabilities {
  render: boolean;
  chrome: string | null;
  /** Chrome can encode VP9 with alpha (transparent clips). */
  transparan: boolean;
  /** engine 0.9.2: why render cannot start yet (absent while it is still being prepared) */
  renderGalat?: string;
  /** engine 0.9.2: the command that helps ('hypeframe chromium' | 'hypeframe doctor' | 'hypeframe chrome-hp'), shown on
   *  the web to copy */
  renderSaran?: string;
  /** engine 0.10.0, phones: 'browser' = this engine does not render; videos are made in the HypeFrame Web tab on the
   *  phone (its own Chrome, with the phone's GPU). Absent: the engine renders (or explains why not). */
  renderDi?: 'browser';
  /** engine 0.9.3: this engine can run an agent's full terminal (a pseudo terminal is available) */
  terminal?: boolean;
  agen?: AgentReady[];
  /** engine 0.15.0: Blender on this device (Studio Blender, Studio 3D render with Cycles); gpu = Cycles backend or null */
  blender?: { versi: string; gpu: string | null; gpuNama?: string } | null;
  /** engine 0.15.0: why Blender is not available and the command that helps ('hypeframe blender pasang') */
  blenderSaran?: string;
}

/** Engine -> one web tab (ke = the tab key from Command.dari): run a HypeFrame tool there. nama '_berkas' (0.5.0+) is
 *  one piece of a file from the project folder: arg {id, i, n, nama, mime, ukuran, data: base64}; the last piece's
 *  answer says which asset it became. */
export interface EngineRequest {
  t: 'minta';
  ke: string;
  id: string;
  jenis: 'alat';
  nama: string;
  arg: unknown;
}
/** The tab's answer (gateway adds dari), or {ok:false, error:'tab'|'jenis'} from the gateway. */
export interface EngineAnswer {
  t: 'jawab';
  id: string;
  ok?: boolean;
  error?: string;
  isError?: boolean;
  content?: unknown[];
  [key: string]: unknown;
}

export interface Hello {
  t: 'halo';
  token: string;
  protokol: number;
  versi: string;
  os: string;
  nama: string;
  kemampuan: Capabilities;
  portLokal: number;
}

export interface Command {
  t: 'perintah';
  dari: string;
  id: string;
  jenis: string;
  [key: string]: unknown;
}

export interface Reply {
  t: 'balas';
  ke: string;
  id: string;
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

export interface News {
  t: 'kabar';
  jenis: string;
  [key: string]: unknown;
}

/** Pairing code shape shown to the user, e.g. KJ4M-7QXP (no 0/O/1/I). */
export const PAIRING_CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

/** Render ticket: v1.<base64url JSON>.<HMAC-SHA256(key, "tiket.<json>")>, signed by the web tab with the engine key. */
export interface TicketBody {
  job: string;
  akun: string;
  detik: number;
  w: number;
  h: number;
  fps: number;
  menit: number;
  maksMb: number;
  buat: number;
  exp: number;
  /** blender (engine 0.15.0): package blender.json + skrip.py + aset/<id>, run by Blender (see blender/job.ts) */
  jenis: 'video' | 'klip' | 'blender';
}

export const JOB_ID = /^r_[a-f0-9]{16}$/;

/**
 * Error texts the web matches (src/mesin/renderMesin.ts GALAT_MESIN) to fall back to the server or the browser.
 * Changing them breaks that fallback: keep them byte-for-byte.
 */
export const EngineError = {
  NotReady: 'Render di mesin ini belum siap.',
  ChromeStopped: 'Chrome berhenti mendadak.',
  Timeout: 'Render melebihi batas waktu dan dihentikan.',
  EmptyResult: 'Hasil render kosong.',
  NoTransparent: 'Klip transparan belum bisa dibuat di mesin ini.',
  Restarted: 'Mesin dimulai ulang saat videomu diproses. Coba render lagi.',
  ServiceError: 'Galat layanan render.',
  QueueFull: 'Antrean render di mesin ini sedang penuh.',
  BadPackage: 'Paket berisi berkas yang tidak diizinkan.',
} as const;
