import type { ClientMsg, ServerMsg } from '../shared/rules.ts';

// WebSocket link to the Potato Hunt server. Keeps the session token in sessionStorage, so a dropped
// connection (or a page reload) rejoins the same seat inside the server's grace period.
export type NetStatus = 'offline' | 'connecting' | 'online' | 'reconnecting';

// Where the server lives: ?server=wss://... for testing, VITE_MULTIPLAYER_URL in a build,
// or the dev server's own host on port 8787 during `npm run dev`. Never a hard-coded production host.
export function serverUrl(): string | null {
  const q = new URLSearchParams(location.search).get('server');
  if (q && /^wss?:\/\//.test(q)) return q;
  const env = import.meta.env.VITE_MULTIPLAYER_URL as string | undefined;
  if (env) return env;
  if (import.meta.env.DEV) return `ws://${location.hostname || 'localhost'}:8787`;
  return null;
}

export class Net {
  status: NetStatus = 'offline';
  id = '';
  rtt = 0;
  onMsg: (m: ServerMsg) => void = () => {};
  onStatus: (s: NetStatus, detail?: string) => void = () => {};
  private ws: WebSocket | null = null;
  private want = false;
  private tries = 0;
  private pingT = 0;
  private droppedAt = 0;
  readonly url: string | null = serverUrl();

  connect() {
    if (!this.url) { this.set('offline', 'NO SERVER CONFIGURED FOR THIS BUILD'); return; }
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;
    this.want = true;
    this.set(this.droppedAt ? 'reconnecting' : 'connecting');
    let ws: WebSocket;
    try { ws = new WebSocket(this.url); } catch { this.set('offline', 'BAD SERVER ADDRESS'); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.tries = 0;
      ws.send(JSON.stringify({ t: 'hello', token: sessionStorage.getItem('db_token') ?? undefined } satisfies ClientMsg));
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.t === 'welcome') {
        this.id = m.id; sessionStorage.setItem('db_token', m.token);
        this.droppedAt = 0; this.set('online');
        clearInterval(this.pingT);
        this.pingT = window.setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 2000);
      }
      if (m.t === 'pong') { this.rtt = performance.now() - m.ts; return; }
      this.onMsg(m);
    };
    ws.onclose = () => {
      clearInterval(this.pingT);
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.want) { this.set('offline'); return; }
      if (!this.droppedAt) this.droppedAt = performance.now();
      // Keep retrying for the server's 20 s grace period, then give up honestly.
      if (performance.now() - this.droppedAt > 18000) { this.droppedAt = 0; this.set('offline', 'LOST CONNECTION TO THE SERVER'); return; }
      this.set('reconnecting');
      setTimeout(() => this.want && this.connect(), Math.min(3000, 400 * 2 ** this.tries++));
    };
  }

  send(m: ClientMsg) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  close() {
    this.want = false; this.droppedAt = 0;
    clearInterval(this.pingT);
    this.ws?.close();
    this.ws = null;
    this.set('offline');
  }

  private set(s: NetStatus, detail?: string) { this.status = s; this.onStatus(s, detail); }
}
