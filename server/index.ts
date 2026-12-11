// DUNGEON BREAK — Potato Hunt authoritative multiplayer server.
// Plain Node (24+ runs this TypeScript directly) + the `ws` package. No accounts, no database.
// The server owns: lobbies, roles, characters, maps, timers, movement checks, captures, the one
// Mini Potato key, escapes, round winners, scores and the final winner. Clients only send input.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { Grid } from '../src/shared/grid.ts';
import { ONLINE_MAPS } from '../src/shared/maps.ts';
import { CollisionWorld } from '../src/systems/Collision.ts';
import * as R from '../src/shared/rules.ts';
import type { ClientMsg, ServerMsg, Role, Score, KeyView } from '../src/shared/rules.ts';

const PORT = Number(process.env.PORT ?? 8787);
const ROUND_TIME = Number(process.env.ROUND_SECONDS ?? 180);
const GRACE = Number(process.env.RECONNECT_GRACE ?? 20);           // seconds a dropped player keeps their seat
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const TICK = 1 / 20;
const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 500);
const MAX_SOCKETS = Number(process.env.MAX_SOCKETS ?? 2000);
const RESULT_PAUSE = 7;

interface Player {
  id: string; token: string; ws: WebSocket | null; room: Room | null; slot: number;
  ready: boolean; awayAt: number;
  // round state
  role: Role; x: number; z: number; f: number; alive: boolean; budget: number; lastMove: number;
  dashUses: number; dashT: number; stunT: number; trapUses: number; badJoins: number;
}

interface RoundState {
  grid: Grid; world: CollisionWorld; mapId: string; labels: string[];
  ph: 'countdown' | 'play' | 'ended'; t: number; time: number;
  key: { s: 'hidden' | 'ground' | 'carried'; x: number; z: number; carrier: Player | null; found: boolean; label: string; lockId: string; lockUntil: number };
  exit: { ix: number; iz: number }; trap: { x: number; z: number; armed: boolean } | null;
  camp: number; ward: number; clueT: number; endT: number; chefSpeed: number; potatoes: number;
}

interface Room {
  code: string; host: string; players: Player[]; state: 'lobby' | 'match';
  round: number; scores: Map<string, number>; roundWinners: (string | null)[]; lastChef: string | null;
  rs: RoundState | null;
}

const byToken = new Map<string, Player>();
const rooms = new Map<string, Room>();
const now = () => performance.now() / 1000;
const rid = (n: number) => randomBytes(n).toString('base64url');
const shuffle = <T>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function send(p: Player, m: ServerMsg) { if (p.ws && p.ws.readyState === WebSocket.OPEN) p.ws.send(JSON.stringify(m)); }
function sendAll(room: Room, m: ServerMsg) { const s = JSON.stringify(m); for (const p of room.players) if (p.ws?.readyState === WebSocket.OPEN) p.ws.send(s); }
const online = (p: Player) => !!p.ws && p.ws.readyState === WebSocket.OPEN;

// ---------- lobby ----------
function lobbyMsg(room: Room, you: Player): ServerMsg {
  return {
    t: 'lobby', code: room.code, you: you.id, state: room.state, max: R.MAX_PLAYERS,
    players: room.players.map((p) => ({ id: p.id, slot: p.slot, ready: p.ready, online: online(p), host: p.id === room.host })),
  };
}
function syncLobby(room: Room) { for (const p of room.players) send(p, lobbyMsg(room, p)); }

function newCode() {
  const A = 'BCDFGHJKLMNPQRSTVWXZ';   // no vowels: no accidental words, no 0/O or 1/I confusion
  for (;;) { const c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join(''); if (!rooms.has(c)) return c; }
}

function joinRoom(p: Player, room: Room) {
  const used = new Set(room.players.map((q) => q.slot));
  p.slot = [0, 1, 2, 3, 4, 5].find((s) => !used.has(s))!;
  p.room = room; p.ready = false;
  room.players.push(p);
  room.scores.set(p.id, room.scores.get(p.id) ?? 0);
  syncLobby(room);
}

function leaveRoom(p: Player, why: 'left' | 'timeout') {
  const room = p.room;
  if (!room) return;
  if (room.rs && room.state === 'match') eliminate(room, p, why === 'left' ? 'left the dungeon' : 'lost connection', true);
  room.players = room.players.filter((q) => q !== p);
  p.room = null;
  if (why === 'left') send(p, { t: 'left' });
  if (!room.players.length) { rooms.delete(room.code); return; }
  if (room.host === p.id) room.host = room.players[0].id;
  if (room.state === 'match' && room.players.filter(online).length < 2) endMatch(room, true);
  syncLobby(room);
}

// ---------- match and rounds ----------
function startMatch(room: Room) {
  room.state = 'match'; room.round = 0; room.roundWinners = []; room.lastChef = null;
  for (const p of room.players) room.scores.set(p.id, 0);
  syncLobby(room);
  startRound(room);
}

function scoresOf(room: Room): Score[] { return room.players.map((p) => ({ id: p.id, slot: p.slot, wins: room.scores.get(p.id) ?? 0 })); }

function startRound(room: Room) {
  if (room.players.filter(online).length < 2) { endMatch(room, true); return; }   // everyone dropped during the result pause
  room.round++;
  const def = ONLINE_MAPS[(room.round - 1) % ONLINE_MAPS.length];
  const grid = new Grid(def.rows), world = new CollisionWorld();
  grid.buildCollision(world);
  const ex = grid.exit();
  world.circle(ex.ix, ex.iz, R.WARD_R, { potato: false, chef: true });   // the chef can never stand on the exit
  const players = room.players.filter(online);
  // Exactly one chef, picked at random, never the same player twice in a row when avoidable.
  const pool = players.filter((p) => p.id !== room.lastChef);
  const chef = (pool.length ? pool : players)[Math.floor(Math.random() * (pool.length || players.length))];
  room.lastChef = chef.id;
  const variants = shuffle([...R.VARIANTS]);
  const spawns = shuffle(grid.find('p')), chefSpawn = grid.find('c')[0];
  const keys = grid.find('k'), ki = Math.floor(Math.random() * keys.length);
  const roles: Record<string, Role> = {}, slots: Record<string, number> = {}, sp: Record<string, [number, number]> = {};
  let vi = 0, si = 0;
  for (const p of room.players) {
    const isChef = p === chef;
    p.role = isChef ? 'chef' : variants[vi++ % variants.length];
    const s = isChef ? chefSpawn : spawns[si++ % spawns.length];
    p.x = s.x; p.z = s.z; p.f = isChef ? 0 : Math.PI;
    p.alive = online(p); p.budget = 0; p.lastMove = now(); p.dashUses = 1; p.dashT = 0; p.stunT = 0; p.trapUses = 1;
    roles[p.id] = p.role; slots[p.id] = p.slot; sp[p.id] = [p.x, p.z];
  }
  const potatoes = room.players.filter((p) => p.role !== 'chef' && p.alive).length;
  room.rs = {
    grid, world, mapId: def.id, labels: def.keys ?? [], ph: 'countdown', t: 0, time: ROUND_TIME,
    key: { s: 'hidden', x: keys[ki].x, z: keys[ki].z, carrier: null, found: false, label: def.keys?.[ki] ?? 'SOMEWHERE', lockId: '', lockUntil: 0 },
    exit: { ix: ex.ix, iz: ex.iz }, trap: null, camp: 0, ward: 0, clueT: R.CLUE_AFTER, endT: 0,
    chefSpeed: R.chefSpeed(players.length), potatoes,
  };
  sendAll(room, { t: 'round', round: room.round, total: R.ROUNDS, map: def.id, roles, slots, spawns: sp, time: ROUND_TIME, countdown: R.COUNTDOWN, scores: scoresOf(room), chefSpeed: room.rs.chefSpeed });
}

function endRound(room: Room, winner: Player | null, reason: string) {
  const rs = room.rs!;
  if (rs.ph === 'ended') return;
  rs.ph = 'ended'; rs.endT = RESULT_PAUSE;
  if (winner) room.scores.set(winner.id, (room.scores.get(winner.id) ?? 0) + 1);
  room.roundWinners.push(winner?.id ?? null);
  sendAll(room, { t: 'roundEnd', round: room.round, winner: winner?.id ?? null, reason, scores: scoresOf(room), roundWinners: room.roundWinners });
}

function endMatch(room: Room, early: boolean) {
  if (room.state !== 'match') return;
  const scores = scoresOf(room);
  const { winner, tieBreak } = R.matchWinner(scores, room.roundWinners);
  sendAll(room, { t: 'matchEnd', winner, scores, roundWinners: room.roundWinners, tieBreak, early });
  room.state = 'lobby'; room.rs = null;
  for (const p of room.players) p.ready = false;
  syncLobby(room);
}

function dropKey(room: Room, p: Player) {
  const k = room.rs!.key;
  if (k.carrier !== p) return;
  // The carrier's last validated spot is, by construction, somewhere a potato can stand.
  k.s = 'ground'; k.carrier = null; k.x = p.x; k.z = p.z;
  // Whoever dropped it cannot grab it straight back (a reconnect must not undo a drop).
  k.lockId = p.id; k.lockUntil = room.rs!.t + 5;
  sendAll(room, { t: 'ev', e: 'key_dropped', x: k.x, z: k.z });
}

function eliminate(room: Room, p: Player, why: string, gone = false) {
  const rs = room.rs;
  if (!rs || rs.ph === 'ended') return;
  if (p.role === 'chef') { if (gone) endRound(room, null, 'THE CHEF LEFT. ROUND CANCELLED.'); return; }
  if (!p.alive) return;
  dropKey(room, p);
  p.alive = false;
  sendAll(room, { t: 'ev', e: gone ? 'gone' : 'captured', id: p.id, text: why });
}

// ---------- movement validation ----------
function speedOf(rs: RoundState, p: Player) {
  if (p.stunT > 0) return 0;
  if (p.role === 'chef') return rs.chefSpeed * (rs.ward > 0 ? R.CAMP_SLOW : 1);
  return R.P_SPEED * (p.dashT > 0 ? R.DASH_BOOST : 1);
}

function onPos(room: Room, p: Player, x: number, z: number, f: number) {
  const rs = room.rs;
  if (!rs || rs.ph !== 'play' || !p.alive) return;
  const t = now(), sp = speedOf(rs, p);
  // Movement budget: 15% tolerance for jitter, capped so bunched packets cannot add up to a teleport.
  p.budget = Math.min(sp * 0.45 + 0.35, p.budget + sp * (t - p.lastMove) * 1.15);
  p.lastMove = t;
  p.f = f;
  const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  const go = Math.min(d, p.budget);
  if (go > 0) {
    const steps = Math.ceil(go / 0.2), pos = { x: p.x, z: p.z };
    const rad = p.role === 'chef' ? R.C_RADIUS : R.P_RADIUS, who = p.role === 'chef' ? 'chef' : 'potato';
    for (let i = 0; i < steps; i++) {   // small steps from the last resolved spot, so nobody can tunnel through a wall
      pos.x += (dx / d) * (go / steps); pos.z += (dz / d) * (go / steps);
      rs.world.resolve(pos, rad, who);
    }
    const b = rs.grid.bounds;
    pos.x = Math.max(b.minX + 2, Math.min(b.maxX - 2, pos.x)); pos.z = Math.max(b.minZ + 2, Math.min(b.maxZ - 2, pos.z));
    p.budget -= Math.hypot(pos.x - p.x, pos.z - p.z);
    p.x = pos.x; p.z = pos.z;
  }
  if (Math.hypot(x - p.x, z - p.z) > 0.45) send(p, { t: 'correct', x: p.x, z: p.z });
}

function onTrap(room: Room, p: Player) {
  const rs = room.rs;
  if (!rs || rs.ph !== 'play' || p.role !== 'chef' || p.trapUses <= 0) return;
  const bx = p.x - Math.sin(p.f) * 0.9, bz = p.z - Math.cos(p.f) * 0.9;
  const bad = Math.hypot(bx - rs.exit.ix, bz - rs.exit.iz) < 4 ? 'NOT ON THE EXIT!'
    : rs.grid.find('k').some((k) => Math.hypot(bx - k.x, bz - k.z) < 2.5) ? 'NOT ON A KEY SPOT!'
    : rs.world.overlaps(bx, bz, 0.5, 'potato') ? 'NO ROOM HERE!' : '';
  if (bad) { send(p, { t: 'ev', e: 'trap_refused', text: bad }); return; }
  p.trapUses = 0;
  rs.trap = { x: bx, z: bz, armed: true };
  send(p, { t: 'ev', e: 'trap_set', x: bx, z: bz });
}

function onDash(room: Room, p: Player) {
  const rs = room.rs;
  if (!rs || rs.ph !== 'play' || p.role === 'chef' || !p.alive || p.dashUses <= 0 || p.stunT > 0) return;
  p.dashUses = 0; p.dashT = R.DASH_TIME;
  p.budget += R.P_SPEED * R.DASH_BOOST * 0.1;
  sendAll(room, { t: 'ev', e: 'dash', id: p.id });
}

// ---------- simulation ----------
function tickRoom(room: Room, dt: number) {
  const rs = room.rs;
  if (!rs) return;
  rs.t += dt;
  if (rs.ph === 'ended') {
    rs.endT -= dt;
    if (rs.endT <= 0) { if (room.round >= R.ROUNDS) endMatch(room, false); else startRound(room); }
    return;
  }
  if (rs.ph === 'countdown') {
    if (rs.t >= R.COUNTDOWN) { rs.ph = 'play'; for (const p of room.players) { p.lastMove = now(); p.budget = 0; } sendAll(room, { t: 'ev', e: 'go' }); }
    snapshots(room);
    return;
  }
  rs.time -= dt;
  const chef = room.players.find((p) => p.role === 'chef');
  const potatoes = room.players.filter((p) => p.role !== 'chef' && p.alive);
  for (const p of room.players) { p.dashT = Math.max(0, p.dashT - dt); p.stunT = Math.max(0, p.stunT - dt); }

  // Captures (server distance check on validated positions; a dropped chef cannot catch anyone).
  if (chef && online(chef)) for (const p of potatoes) {
    if (Math.hypot(p.x - chef.x, p.z - chef.z) < R.CATCH_R) eliminate(room, p, 'captured');
  }
  // The one key: touched first = owned. Messages are handled one at a time, so it can never split.
  const k = rs.key;
  if (k.s !== 'carried') {
    const taker = potatoes.find((p) => p.alive && online(p) && !(p.id === k.lockId && rs.t < k.lockUntil) && Math.hypot(p.x - k.x, p.z - k.z) < R.KEY_R);
    if (taker) {
      k.s = 'carried'; k.carrier = taker; k.found = true;
      sendAll(room, { t: 'ev', e: 'key_taken', by: taker.id });
    }
  } else if (k.carrier) {
    k.x = k.carrier.x; k.z = k.carrier.z;
    if (Math.hypot(k.x - rs.exit.ix, k.z - rs.exit.iz) < R.ESCAPE_R) { endRound(room, k.carrier, 'ESCAPED WITH THE MINI POTATO'); return; }
  }
  // The trap.
  if (rs.trap?.armed) for (const p of potatoes) {
    if (Math.hypot(p.x - rs.trap.x, p.z - rs.trap.z) < R.TRAP_R) {
      rs.trap.armed = false; p.stunT = R.STUN;
      sendAll(room, { t: 'ev', e: 'trapped', id: p.id, x: rs.trap.x, z: rs.trap.z });
      break;
    }
  }
  // Exit ward: loiter near the exit and it burns (slows) the chef until he walks away.
  if (chef) {
    const d = Math.hypot(chef.x - rs.exit.ix, chef.z - rs.exit.iz);
    if (rs.ward > 0) { if (d > R.CAMP_R + 1.5) { rs.ward = 0; rs.camp = 0; sendAll(room, { t: 'ev', e: 'ward_off' }); } }
    else {
      rs.camp = d < R.CAMP_R ? rs.camp + dt : Math.max(0, rs.camp - dt * 2);
      if (rs.camp > R.CAMP_T) { rs.ward = 1; sendAll(room, { t: 'ev', e: 'ward_on' }); }
    }
  }
  // Clues for an undiscovered key: the area name plus a rough direction.
  if (!k.found) {
    rs.clueT -= dt;
    if (rs.clueT <= 0) {
      rs.clueT = R.CLUE_EVERY;
      const jx = k.x + (Math.random() - 0.5) * 6, jz = k.z + (Math.random() - 0.5) * 6;
      for (const p of potatoes) send(p, { t: 'ev', e: 'clue', text: k.label, x: jx, z: jz });
    }
  }
  if (!room.players.some((p) => p.role !== 'chef' && p.alive)) { endRound(room, chef ?? null, 'EVERY POTATO WAS CAUGHT'); return; }
  if (rs.time <= 0) { endRound(room, chef ?? null, "TIME'S UP. DINNER IS SERVED"); return; }
  snapshots(room);
}

// Per-player snapshots: the chef does not see hidden potatoes, nobody sees a hidden key from afar.
function snapshots(room: Room) {
  const rs = room.rs!;
  const alive = room.players.filter((p) => p.role !== 'chef' && p.alive).length;
  for (const me of room.players) {
    if (!online(me)) continue;
    const spectator = !me.alive;
    const list: [string, number, number, number, number][] = [];
    for (const p of room.players) {
      if (!p.alive && p.role !== 'chef') continue;
      const d = Math.hypot(p.x - me.x, p.z - me.z);
      if (me.role === 'chef' && p !== me && rs.grid.hidden(p.x, p.z) && d > R.HIDE_SEE_R) continue;
      let fl = 0;
      if (p.dashT > 0) fl |= R.F_DASH;
      if (p.stunT > 0) fl |= R.F_STUN;
      if (rs.key.carrier === p && (p === me || d < R.KEY_SEE_R || spectator)) fl |= R.F_KEY;
      if (!online(p)) fl |= R.F_AWAY;
      list.push([p.id, Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100, Math.round(p.f * 100) / 100, fl]);
    }
    const k = rs.key;
    let key: KeyView;
    if (k.s === 'carried') key = { s: 'carried', mine: k.carrier === me };
    else if (spectator || (k.found && me.role !== 'chef') || Math.hypot(k.x - me.x, k.z - me.z) < R.KEY_SEE_R) key = { s: k.found ? 'ground' : 'hidden', x: k.x, z: k.z };
    else key = { s: k.found ? 'ground' : 'unknown' };
    const tr = rs.trap;
    const trap: [number, number, number] | null = tr && (me.role === 'chef' || spectator || Math.hypot(tr.x - me.x, tr.z - me.z) < R.TRAP_SEE_R) ? [tr.x, tr.z, tr.armed ? 1 : 0] : null;
    send(me, { t: 'snap', time: Math.max(0, rs.time), ph: rs.ph, alive, total: rs.potatoes, p: list, key, trap, ward: rs.ward });
  }
}

// ---------- connections ----------
function handle(p: Player, m: ClientMsg) {
  const room = p.room;
  switch (m.t) {
    case 'ping': return send(p, { t: 'pong', ts: num(m.ts) ?? 0 });
    case 'create': {
      if (rooms.size >= MAX_ROOMS) return send(p, { t: 'error', msg: 'THE SERVER IS FULL, TRY AGAIN SOON' });
      if (room) leaveRoom(p, 'left');
      const r: Room = { code: newCode(), host: p.id, players: [], state: 'lobby', round: 0, scores: new Map(), roundWinners: [], lastChef: null, rs: null };
      rooms.set(r.code, r);
      return joinRoom(p, r);
    }
    case 'join': {
      const code = String(m.code ?? '').toUpperCase().slice(0, 8);
      const r = rooms.get(code);
      if (!r) { if (++p.badJoins > 5) p.ws?.terminate(); return send(p, { t: 'error', msg: 'NO ROOM WITH THAT CODE' }); }   // no code guessing
      if (r === room) return syncLobby(r);
      if (r.state !== 'lobby') return send(p, { t: 'error', msg: 'THAT MATCH HAS ALREADY STARTED' });
      if (r.players.length >= R.MAX_PLAYERS) return send(p, { t: 'error', msg: 'THAT ROOM IS FULL (6/6)' });
      if (room) leaveRoom(p, 'left');
      return joinRoom(p, r);
    }
    case 'leave': return leaveRoom(p, 'left');
    case 'ready': if (room && room.state === 'lobby') { p.ready = !!m.v; syncLobby(room); } return;
    case 'start': {
      if (!room || room.state !== 'lobby') return;
      if (room.host !== p.id) return send(p, { t: 'error', msg: 'ONLY THE HOST CAN START' });
      const on = room.players.filter(online);
      if (on.length < 2) return send(p, { t: 'error', msg: 'NEED AT LEAST 2 PLAYERS' });
      if (!on.every((q) => q.ready)) return send(p, { t: 'error', msg: 'EVERYONE MUST BE READY' });
      return startMatch(room);
    }
    case 'pos': {
      const x = num(m.x), z = num(m.z), f = num(m.f);
      if (room && x !== null && z !== null && f !== null) onPos(room, p, x, z, f);
      return;
    }
    case 'dash': if (room) onDash(room, p); return;
    case 'trap': if (room) onTrap(room, p); return;
  }
}

function originAllowed(origin: string | undefined) {
  if (!ORIGINS.length) return true;
  if (!origin) return false;
  let host = '';
  try { host = new URL(origin).hostname; } catch { return false; }
  return ORIGINS.some((o) => (o.startsWith('*.') ? host.endsWith(o.slice(1)) : origin === o || host === o));
}

const http = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, rooms: rooms.size, players: byToken.size })); return; }
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('DUNGEON BREAK multiplayer server is running. Connect with the game.\n');
});
const wss = new WebSocketServer({ server: http, maxPayload: 2048, verifyClient: (info: { origin: string }) => originAllowed(info.origin) });

wss.on('error', (e) => console.error('[ws server]', e.message));
wss.on('connection', (ws) => {
  let me: Player | null = null;
  // Oversized or broken frames make ws emit 'error' on the socket; without a listener that would crash the process.
  ws.on('error', () => {});
  if (wss.clients.size > MAX_SOCKETS) { ws.close(1013, 'server full'); return; }
  const hello = setTimeout(() => { if (!me) ws.terminate(); }, 5000);   // sockets must say hello quickly
  // Token bucket: about 40 messages a second with bursts of 60 (the game sends ~16/s).
  let tokens = 60, refill = Date.now();
  ws.on('message', (raw) => {
    const n = Date.now();
    tokens = Math.min(60, tokens + (n - refill) * 0.04); refill = n;
    if (--tokens < 0) { ws.terminate(); return; }
    let m: ClientMsg;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!me) {
      if (m.t !== 'hello') return;
      const back = typeof m.token === 'string' ? byToken.get(m.token) : undefined;
      if (back && !online(back)) {
        me = back; me.ws = ws; me.awayAt = 0; clearTimeout(hello);
        send(me, { t: 'welcome', id: me.id, token: me.token, resumed: true });
        if (me.room) {
          syncLobby(me.room);
          const rs = me.room.rs;
          if (rs && me.room.state === 'match') {
            const roles: Record<string, Role> = {}, slots: Record<string, number> = {}, sp: Record<string, [number, number]> = {};
            for (const q of me.room.players) { roles[q.id] = q.role; slots[q.id] = q.slot; sp[q.id] = [q.x, q.z]; }
            send(me, { t: 'round', round: me.room.round, total: R.ROUNDS, map: rs.mapId, roles, slots, spawns: sp, time: rs.time, countdown: rs.ph === 'countdown' ? R.COUNTDOWN - rs.t : 0, scores: scoresOf(me.room), chefSpeed: rs.chefSpeed });
            me.lastMove = now(); me.budget = 0;
          }
        }
        return;
      }
      me = { id: rid(6), token: rid(18), ws, room: null, slot: 0, ready: false, awayAt: 0, role: 'raw', x: 0, z: 0, f: 0, alive: false, budget: 0, lastMove: 0, dashUses: 0, dashT: 0, stunT: 0, trapUses: 0, badJoins: 0 };
      byToken.set(me.token, me);
      clearTimeout(hello);
      send(me, { t: 'welcome', id: me.id, token: me.token, resumed: false });
      return;
    }
    handle(me, m);
  });
  ws.on('close', () => {
    if (!me || me.ws !== ws) return;
    me.ws = null; me.awayAt = now();
    const room = me.room;
    if (room) {
      if (room.rs && room.rs.key.carrier === me) dropKey(room, me);   // the key never leaves with a player
      syncLobby(room);
    }
  });
});

// Simulation + cleanup loop.
let last = now();
setInterval(() => {
  const t = now(), dt = Math.min(0.2, t - last);
  last = t;
  for (const room of rooms.values()) {
    if (room.state !== 'match') continue;
    try { tickRoom(room, dt); } catch (e) { console.error('[room]', room.code, e); endMatch(room, true); }
  }
  for (const p of byToken.values()) {
    if (p.ws || !p.awayAt) continue;
    const away = t - p.awayAt;
    if (p.room && p.room.state === 'lobby' && away > 5) { leaveRoom(p, 'timeout'); }
    if (away > GRACE) { if (p.room) leaveRoom(p, 'timeout'); byToken.delete(p.token); }
  }
}, TICK * 1000);

process.on('uncaughtException', (e) => console.error('[uncaught]', e));   // last-resort safety net
http.listen(PORT, () => {
  console.log(`Dungeon Break server on :${PORT} (round ${ROUND_TIME}s, grace ${GRACE}s, origins: ${ORIGINS.join(', ') || 'any'})`);
});
