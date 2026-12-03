// Outgoing connection to the gateway (wss://<gateway>/mesin/ws): users never open a port. First message = Hello with
// the device token. Ordinary drops reconnect (1, 2, 4 ... 30 s). Close codes from the gateway:
//   4011 token revoked (Disconnect on the web): local account deleted, stop      -> 'revoked'
//   4012 protocol unsupported: the engine must be updated, stop                  -> 'stopped' ('protocol')
//   4002 replaced by another connection with the same token, stop               -> 'stopped' ('replaced')
//        (reconnecting would make two copies kick each other forever)
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { CloseCode, PROTOCOL_VERSION, type Capabilities, type Command } from '../../../protocol/src/index.js';
import { deleteAccount } from '../config/account.js';

const SILENCE_MAX_MS = 70_000; // the gateway pings every 25 s; silence this long = dead connection

export interface EngineInfo {
  versi: string;
  os: string;
  nama: string;
  kemampuan: Capabilities;
  portLokal: number;
}

export class Connection extends EventEmitter {
  private url: string;
  private ws: WebSocket | null = null;
  private running = false;
  private delay: number;
  private retry?: NodeJS.Timeout;
  private silence?: NodeJS.Timeout;
  id: string | null = null;

  constructor(
    private o: { gateway: string; token: string; info: EngineInfo; handler: (c: Command) => Promise<Record<string, unknown>>; initialDelay?: number; maxDelay?: number },
  ) {
    super();
    this.url = `${o.gateway.replace(/^http/, 'ws').replace(/\/+$/, '')}/mesin/ws`;
    this.delay = o.initialDelay ?? 1000;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.connect();
  }

  stop(reason?: string) {
    this.running = false;
    clearTimeout(this.retry);
    clearTimeout(this.silence);
    if (this.ws && this.ws.readyState <= 1) this.ws.close(1000);
    if (reason) this.emit('stopped', reason);
  }

  /** Update hello info (e.g. capabilities) for the next connection. */
  setInfo(next: Partial<EngineInfo>) {
    this.o.info = { ...this.o.info, ...next };
  }

  /** News to every web tab of this account (status, render progress, agent chat). */
  news(kind: string, body: Record<string, unknown> = {}) {
    this.send({ ...body, t: 'kabar', jenis: kind });
  }

  /** Terminal output to one web tab (ke = the `dari` of the tab that opened the terminal). */
  tty(ke: string, body: Record<string, unknown>) {
    this.send({ ...body, t: 'tty', ke });
  }

  private nextReq = 1;
  private waiting = new Map<string, { ok: (v: Record<string, unknown>) => void; timer: NodeJS.Timeout }>();
  /**
   * Ask one web tab (ke = the `dari` of a command it sent) to do something, e.g. run a HypeFrame tool. Resolves with
   * the tab's answer, or {ok:false, error} when the tab is gone ('tab'), the engine is offline ('terputus') or the
   * time runs out ('waktu'). Never rejects.
   */
  request(ke: string, kind: 'alat', body: Record<string, unknown>, timeoutMs = 55_000): Promise<Record<string, unknown>> {
    if (!this.connected) return Promise.resolve({ ok: false, error: 'terputus' });
    // random, not a counter: a late answer meant for a request from before an engine restart cannot match a new one
    const id = `q${this.nextReq++}${crypto.randomBytes(6).toString('hex')}`;
    return new Promise((ok) => {
      const timer = setTimeout(() => (this.waiting.delete(id), ok({ ok: false, error: 'waktu' })), timeoutMs);
      timer.unref?.();
      this.waiting.set(id, { ok, timer });
      this.send({ ...body, t: 'minta', ke, id, jenis: kind });
    });
  }
  private answer(m: Record<string, unknown>) {
    const w = this.waiting.get(String(m.id));
    if (!w) return;
    clearTimeout(w.timer);
    this.waiting.delete(String(m.id));
    const { t: _t, id: _id, dari: _dari, ...rest } = m;
    w.ok(rest);
  }
  private dropWaiting() {
    for (const w of this.waiting.values()) (clearTimeout(w.timer), w.ok({ ok: false, error: 'terputus' }));
    this.waiting.clear();
  }

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN && !!this.id;
  }

  private send(m: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private watchSilence() {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => this.ws?.terminate(), SILENCE_MAX_MS);
    this.silence.unref?.();
  }

  private connect() {
    if (!this.running) return;
    const ws = new WebSocket(this.url, { handshakeTimeout: 15_000 });
    this.ws = ws;
    ws.on('open', () => {
      this.watchSilence();
      ws.send(JSON.stringify({ t: 'halo', token: this.o.token, protokol: PROTOCOL_VERSION, ...this.o.info }));
    });
    ws.on('ping', () => this.watchSilence());
    ws.on('message', async (data) => {
      this.watchSilence();
      let m: Record<string, unknown>;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (m.t === 'ok') {
        this.id = String(m.id);
        this.delay = this.o.initialDelay ?? 1000;
        this.emit('connected', { id: m.id });
      } else if (m.t === 'perintah') {
        const result = await this.o.handler(m as unknown as Command);
        if (ws === this.ws) this.send({ t: 'balas', ke: m.dari, id: m.id, ...result });
      } else if (m.t === 'jawab') {
        this.answer(m);
      } else if (m.t === 'tty') {
        // typing / size for a full terminal (the gateway set dari to the sending tab)
        this.emit('tty', m);
      }
    });
    ws.on('error', () => undefined);
    ws.on('close', (code) => {
      clearTimeout(this.silence);
      if (ws !== this.ws) return;
      this.id = null;
      this.dropWaiting();
      if (code === CloseCode.TokenRevoked) {
        deleteAccount();
        this.running = false;
        return this.emit('revoked');
      }
      if (code === CloseCode.ProtocolUnsupported) return this.stop('protocol');
      if (code === CloseCode.Replaced) return this.stop('replaced');
      if (!this.running) return;
      this.emit('disconnected', { code });
      this.retry = setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(this.o.maxDelay ?? 30_000, this.delay * 2);
    });
  }
}
