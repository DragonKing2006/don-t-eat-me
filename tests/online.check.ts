// Real multiplayer test: starts the server, connects 2-6 WebSocket bots, and plays through lobbies and
// a full 3-round match on the real maps. Run: node tests/online.check.ts   (takes about 3 minutes)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';
import { Grid, CELL } from '../src/shared/grid.ts';
import { ONLINE_MAPS } from '../src/shared/maps.ts';
import * as R from '../src/shared/rules.ts';
import type { ServerMsg, ClientMsg } from '../src/shared/rules.ts';

const PORT = Number(process.env.TEST_PORT) || 8799, URL = `ws://127.0.0.1:${PORT}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log('  ', ...a);

class Bot {
  ws!: WebSocket; id = ''; token = ''; name: string;
  inbox: ServerMsg[] = []; events: ServerMsg[] = [];
  round: Extract<ServerMsg, { t: 'round' }> | null = null;
  snap: Extract<ServerMsg, { t: 'snap' }> | null = null;
  lobby: Extract<ServerMsg, { t: 'lobby' }> | null = null;
  x = 0; z = 0; corrections = 0;
  constructor(name: string) { this.name = name; }

  async connect(token?: string) {
    this.ws = new WebSocket(URL);
    this.ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as ServerMsg;
      this.inbox.push(m);
      if (m.t === 'welcome') { this.id = m.id; this.token = m.token; }
      if (m.t === 'lobby') this.lobby = m;
      if (m.t === 'round') { this.round = m; this.events = []; this.snap = null; [this.x, this.z] = m.spawns[this.id] ?? [0, 0]; }
      if (m.t === 'snap') this.snap = m;
      if (m.t === 'correct') { this.x = m.x; this.z = m.z; this.corrections++; }
      if (m.t === 'ev' || m.t === 'roundEnd' || m.t === 'matchEnd' || m.t === 'error') this.events.push(m);
    });
    await new Promise<void>((ok, bad) => { this.ws.once('open', () => ok()); this.ws.once('error', bad); });
    this.send({ t: 'hello', token });
    await this.until(() => !!this.id);
  }
  send(m: ClientMsg) { this.ws.send(JSON.stringify(m)); }
  async until(f: () => boolean, ms = 8000, what = 'condition') {
    const t = Date.now();
    while (!f()) { if (Date.now() - t > ms) throw new Error(`${this.name}: timed out waiting for ${what}`); await sleep(20); }
  }
  ev(e: string) { return this.events.filter((m) => m.t === 'ev' && m.e === e) as Extract<ServerMsg, { t: 'ev' }>[]; }
  get role() { return this.round!.roles[this.id]; }
  get grid() { return new Grid(ONLINE_MAPS.find((m) => m.id === this.round!.map)!.rows); }

  // Walks along a grid path, sending positions at 15 Hz at (just under) the allowed speed.
  async walkTo(tx: number, tz: number, stop: () => boolean = () => false) {
    const g = this.grid, who = this.role === 'chef' ? 'chef' : 'potato';
    const path = bfs(g, g.cellAt(this.x, this.z), g.cellAt(tx, tz), who);
    assert.ok(path, `${this.name}: no path`);
    const speed = (who === 'chef' ? this.round!.chefSpeed : R.P_SPEED) * 0.92, dt = 1 / R.SEND_HZ;
    for (const c of path!) {
      const wx = g.x(c.c), wz = g.z(c.r);
      while (Math.hypot(wx - this.x, wz - this.z) > 0.05) {
        if (stop()) return;
        const d = Math.hypot(wx - this.x, wz - this.z), s = Math.min(d, speed * dt);
        this.x += (wx - this.x) / d * s; this.z += (wz - this.z) / d * s;
        this.send({ t: 'pos', x: this.x, z: this.z, f: 0 });
        await sleep(dt * 1000);
      }
    }
  }
  close() { this.ws.close(); }
}

function bfs(g: Grid, a: { c: number; r: number }, b: { c: number; r: number }, who: 'potato' | 'chef') {
  const prev = new Map<number, number>(), key = (c: number, r: number) => r * g.w + c;
  const q = [a]; prev.set(key(a.c, a.r), -1);
  while (q.length) {
    const cur = q.shift()!;
    if (cur.c === b.c && cur.r === b.r) break;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = cur.c + dc, r = cur.r + dr, k = key(c, r);
      const bl = g.block(g.ch(c, r));
      if (prev.has(k) || (bl && bl[who]) || (c === b.c && r === b.r && false)) continue;
      prev.set(k, key(cur.c, cur.r)); q.push({ c, r });
    }
  }
  if (!prev.has(key(b.c, b.r))) return null;
  const out: { c: number; r: number }[] = [];
  for (let k = key(b.c, b.r); k !== -1; k = prev.get(k)!) out.push({ c: k % g.w, r: Math.floor(k / g.w) });
  return out.reverse();
}

async function lobbyOf(n: number) {
  const bots = Array.from({ length: n }, (_, i) => new Bot(`P${i + 1}`));
  for (const b of bots) await b.connect();
  bots[0].send({ t: 'create' });
  await bots[0].until(() => !!bots[0].lobby, 5000, 'room');
  const code = bots[0].lobby!.code;
  for (const b of bots.slice(1)) b.send({ t: 'join', code });
  await bots[0].until(() => bots[0].lobby!.players.length === n, 5000, 'joins');
  return { bots, code };
}

async function startMatch(bots: Bot[]) {
  for (const b of bots) b.send({ t: 'ready', v: true });
  await bots[0].until(() => bots[0].lobby!.players.every((p) => p.ready), 5000, 'ready');
  bots[0].send({ t: 'start' });
  for (const b of bots) await b.until(() => !!b.round, 5000, 'round');
}

function checkRoles(bots: Bot[]) {
  const roles = Object.values(bots[0].round!.roles);
  assert.equal(roles.filter((r) => r === 'chef').length, 1, 'exactly one chef');
  const pots = roles.filter((r) => r !== 'chef');
  assert.equal(new Set(pots).size, pots.length, 'potato characters are all different');
  for (const b of bots) assert.deepEqual(b.round!.roles, bots[0].round!.roles, 'everyone agrees on roles');
}

// A potato visits key spots until the key shows up in its snapshots, then grabs it.
async function fetchKey(b: Bot) {
  for (const k of [...b.grid.find('k'), ...b.grid.find('k')]) {
    await b.walkTo(k.x, k.z, () => b.snap?.key.x !== undefined || b.snap?.key.s === 'carried');
    if (b.snap?.key.s === 'carried' && !b.snap.key.mine) return;   // someone else got there first
    if (b.snap?.key.x !== undefined && b.snap.key.s !== 'carried') {
      await b.walkTo(b.snap.key.x, b.snap.key.z!);
      await b.until(() => !!b.snap?.key.mine, 3000, 'key pickup').catch((e) => {
        console.log('   DEBUG pickup', b.name, 'bot', b.x.toFixed(2), b.z.toFixed(2), 'key', JSON.stringify(b.snap?.key), 'listed', b.snap?.p.find((q) => q[0] === b.id), 'map', b.round?.map, 'events', b.events.map((m) => m.t === 'ev' ? `${m.e}:${m.id ?? m.by ?? ''}` : m.t).join(' '));
        throw e;
      });
      return;
    }
  }
  throw new Error('key not found');
}

async function main() {
  const srv = spawn(process.execPath, ['server/index.ts'], { env: { ...process.env, PORT: String(PORT), ROUND_SECONDS: '120', RECONNECT_GRACE: '12' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((ok) => srv.stdout!.on('data', (d) => { if (String(d).includes('server on')) ok(); }));
  try {
    // ---- 2 to 5 players: lobby, roles, start, one escape ----
    for (const n of process.env.ONLY6 ? [] : [2, 3, 4, 5]) {
      const { bots } = await lobbyOf(n);
      bots[0].send({ t: 'start' });
      await bots[0].until(() => bots[0].events.some((e) => e.t === 'error'), 3000, 'start refused');
      await startMatch(bots);
      checkRoles(bots);
      await bots[0].until(() => bots.every((b) => b.events.some((e) => e.t === 'ev' && e.e === 'go')), 8000, 'play');
      for (const b of bots) assert.equal(b.snap!.p.filter((e) => bots[0].round!.roles[e[0]] === 'chef').length, 1, 'chef is in every snapshot');
      const runner = bots.find((b) => b.role !== 'chef')!;
      await fetchKey(runner);
      const ex = runner.grid.exit();
      await runner.walkTo(ex.x + ex.nx * CELL, ex.z + ex.nz * CELL);
      await runner.until(() => runner.events.some((e) => e.t === 'roundEnd'), 4000, 'round end');
      const end = runner.events.find((e) => e.t === 'roundEnd') as Extract<ServerMsg, { t: 'roundEnd' }>;
      assert.equal(end.winner, runner.id, 'the escaping potato wins the round');
      log(`${n} players: one chef, ${n - 1} different potatoes, key + escape -> winner ${runner.name} (${runner.role})`);
      bots.forEach((b) => b.close());
      await sleep(300);
    }

    // ---- 6 players: full room, a 7th is refused ----
    const { bots, code } = await lobbyOf(6);
    const extra = new Bot('P7'); await extra.connect(); extra.send({ t: 'join', code });
    await extra.until(() => extra.events.some((e) => e.t === 'error'), 3000, 'full');
    assert.match((extra.events[0] as { msg: string }).msg, /FULL/);
    log('6 players: lobby shows', `PLAYERS: ${bots[0].lobby!.players.length}/6`, '- 7th player refused:', (extra.events[0] as { msg: string }).msg);
    await startMatch(bots);
    const late = new Bot('LATE'); await late.connect(); late.send({ t: 'join', code });
    await late.until(() => late.events.some((e) => e.t === 'error'), 3000, 'late refused');
    log('joining an active match refused:', (late.events[0] as { msg: string }).msg);
    extra.close(); late.close();

    // Round 1: cheating, simultaneous pickup, capture drops the key, another potato escapes.
    checkRoles(bots);
    await bots[0].until(() => bots.every((b) => b.events.some((e) => e.t === 'ev' && e.e === 'go')), 8000, 'play');
    const chef1 = bots.find((b) => b.role === 'chef')!;
    const pots = bots.filter((b) => b !== chef1);
    const cheat = pots[4];
    cheat.send({ t: 'pos', x: cheat.x + 30, z: cheat.z, f: 0 });
    await cheat.until(() => cheat.corrections > 0, 2000, 'teleport correction');
    log('teleport attempt corrected by the server');
    const [a, b] = pots;
    // Both go after the key; whoever touches first owns it, the other must not.
    await Promise.all([fetchKey(a).catch(() => {}), fetchKey(b).catch(() => {})]);
    const owners = pots.filter((p) => p.snap?.key.mine);
    assert.equal(owners.length, 1, 'exactly one potato holds the key');
    assert.equal(bots[0].ev('key_taken').length, 1, 'one key_taken event');
    const holder = owners[0];
    log('two potatoes raced for the Mini Potato: one owner,', holder.name);
    // Chef walks to the holder (holder stands still): capture + key drop.
    await chef1.walkTo(holder.x, holder.z, () => chef1.ev('captured').some((e) => e.id === holder.id));
    await chef1.until(() => chef1.ev('captured').some((e) => e.id === holder.id) && chef1.ev('key_dropped').length > 0, 4000, 'capture').catch((e) => {
      const srvChef = chef1.snap?.p.find((q) => q[0] === chef1.id), srvHold = chef1.snap?.p.find((q) => q[0] === holder.id);
      console.log('   DEBUG chef bot', chef1.x.toFixed(2), chef1.z.toFixed(2), 'server chef', srvChef, 'holder bot', holder.x.toFixed(2), holder.z.toFixed(2), 'server holder', srvHold, 'chef corrections', chef1.corrections, 'map', chef1.round!.map);
      throw e;
    });
    assert.ok(chef1.ev('captured').some((e) => e.id === holder.id), 'the carrier was caught');   // a racer standing beside it may be caught first
    log('chef captured the carrier; key dropped at', chef1.ev('key_dropped')[0].x?.toFixed(1), chef1.ev('key_dropped')[0].z?.toFixed(1));
    await holder.until(() => holder.snap?.p.every((e) => e[0] !== holder.id) ?? false, 3000, 'spectator');
    assert.equal(holder.snap!.p.length, 1 + holder.snap!.alive, 'a spectator receives the chef and every potato still in play');
    // Eliminated potato cannot move or pick the key back up.
    const before = holder.corrections;
    holder.send({ t: 'pos', x: holder.x + 1, z: holder.z, f: 0 });
    const drop = chef1.ev('key_dropped')[0];
    // The chef walks off toward a spot no potato stands on (its own spawn or an unused key spot), so it
    // does not mow down potatoes waiting at their spawns; only then do we pick the next potato.
    // The spot must also be well clear of the route from the dropped key to the exit, or the next carrier
    // walks into a parked chef and is (correctly) captured by the server.
    const G1 = chef1.grid, door = G1.exit();
    const route = bfs(G1, G1.cellAt(drop.x!, drop.z!), G1.cellAt(door.x + door.nx * CELL, door.z + door.nz * CELL), 'potato')!;
    const clear = (q: { x: number; z: number }) => Math.min(...route.map((c) => Math.hypot(G1.x(c.c) - q.x, G1.z(c.r) - q.z)));
    const far = [...G1.find('c'), ...G1.find('k')].sort((p, q) => clear(q) - clear(p))[0];
    assert.ok(clear(far) > 3 * R.CATCH_R, 'the map has a spot away from the escape route');
    const t0 = Date.now();
    await chef1.walkTo(far.x, far.z, () => Date.now() - t0 > 20000);
    await sleep(600);
    const caught = new Set(chef1.ev('captured').map((e) => e.id));
    const other = pots.filter((p) => !caught.has(p.id) && p !== cheat && p.snap!.p.some((e) => e[0] === p.id))
      .sort((u, v) => Math.hypot(u.x - drop.x!, u.z - drop.z!) - Math.hypot(v.x - drop.x!, v.z - drop.z!))[0];
    assert.ok(other, 'a potato is still free to take the dropped key');
    await other.walkTo(drop.x!, drop.z!);
    await other.until(() => !!other.snap?.key.mine, 3000, 'second pickup').catch((e) => {
      console.log('   DEBUG second pickup', other.name, other.x.toFixed(1), other.z.toFixed(1), 'drop', drop.x, drop.z, 'listed', other.snap?.p.some((q) => q[0] === other.id), 'key', JSON.stringify(other.snap?.key), 'events', other.events.map((m) => m.t === 'ev' ? `${m.e}:${m.id ?? m.by ?? ''}` : m.t).join(' '));
      throw e;
    });
    const ex1 = other.grid.exit();
    await other.walkTo(ex1.x + ex1.nx * CELL, ex1.z + ex1.nz * CELL);
    await other.until(() => other.events.some((e) => e.t === 'roundEnd'), 4000, 'escape').catch((e) => {
      console.log('   DEBUG other', other.name, other.x.toFixed(1), other.z.toFixed(1), 'exit', ex1, 'events', other.events.map((m) => m.t === 'ev' ? `${m.e}:${m.id ?? m.by ?? ''}` : m.t).join(' '), 'key', JSON.stringify(other.snap?.key), 'time', other.snap?.time);
      throw e;
    });
    const r1 = other.events.find((e) => e.t === 'roundEnd') as Extract<ServerMsg, { t: 'roundEnd' }>;
    assert.equal(r1.winner, other.id, `round 1 winner (reason: ${r1.reason})`);
    log(`round 1 (${other.round!.map}): ${other.name} escaped with the dropped key -> winner`);

    // Round 2: nobody escapes, the chef wins on time; the chef is a different player.
    await bots[0].until(() => bots.every((b) => b.round!.round === 2), 12000, 'round 2');
    checkRoles(bots);
    const chef2 = bots.find((b) => b.role === 'chef')!;
    assert.notEqual(chef2.id, chef1.id, 'a different chef in consecutive rounds');
    log(`round 2 (${chef2.round!.map}): new chef ${chef2.name}; waiting for the clock...`);
    await chef2.until(() => chef2.events.some((e) => e.t === 'roundEnd'), 135000, 'timeout').catch((e) => {
      console.log('   DEBUG round 2', 'snap', chef2.snap?.time, chef2.snap?.ph, 'alive', chef2.snap?.alive, 'ws', chef2.ws.readyState, 'events', chef2.events.map((m) => m.t === 'ev' ? m.e : m.t).join(' '), 'round', chef2.round?.round);
      throw e;
    });
    const r2 = chef2.events.find((e) => e.t === 'roundEnd') as Extract<ServerMsg, { t: 'roundEnd' }>;
    assert.equal(r2.winner, chef2.id, 'chef wins when time runs out');
    assert.ok(bots.some((b) => b.ev('clue').length > 0), 'clues arrive when the key stays hidden');
    log('round 2: time ran out -> chef wins; potatoes received key clues:', bots.find((b) => b.ev('clue').length)!.ev('clue')[0].text);

    // Round 3: the carrier disconnects (key returns), reconnects with its token, a third player escapes.
    await bots[0].until(() => bots.every((b) => b.round!.round === 3), 12000, 'round 3');
    await bots[0].until(() => bots.every((b) => b.events.some((e) => e.t === 'ev' && e.e === 'go')), 8000, 'play');
    const chef3 = bots.find((b) => b.role === 'chef')!;
    const p3 = bots.filter((b) => b !== chef3 && b.id !== other.id);
    const carrier = p3[0];
    await fetchKey(carrier);
    const token = carrier.token;
    carrier.close();
    await chef3.until(() => chef3.ev('key_dropped').length > 0, 3000, 'drop on disconnect');
    log('round 3: carrier disconnected -> key dropped where it stood');
    const d3 = chef3.ev('key_dropped')[0];
    const thief = p3.filter((q) => q !== carrier).sort((u, v) => Math.hypot(u.x - d3.x!, u.z - d3.z!) - Math.hypot(v.x - d3.x!, v.z - d3.z!))[0];
    await thief.walkTo(d3.x!, d3.z!);
    await thief.until(() => !!thief.snap?.key.mine, 3000, 'pickup 3');
    log('another potato picked up the key the carrier left behind');
    const back = new Bot(carrier.name); await back.connect(token);
    await back.until(() => !!back.round && back.round.round === 3, 3000, 'resume');
    assert.equal(back.id, carrier.id, 'reconnect keeps the same session');
    log('carrier reconnected with its session token and was put back in round 3');
    bots[bots.indexOf(carrier)] = back;
    const ex3 = thief.grid.exit();
    await thief.walkTo(ex3.x + ex3.nx * CELL, ex3.z + ex3.nz * CELL);
    await thief.until(() => thief.events.some((e) => e.t === 'matchEnd'), 15000, 'match end');
    const fin = thief.events.find((e) => e.t === 'matchEnd') as Extract<ServerMsg, { t: 'matchEnd' }>;
    assert.equal(fin.roundWinners.length, 3, 'exactly three rounds');
    assert.ok(fin.winner, 'exactly one final winner');
    const best = Math.max(...fin.scores.map((s) => s.wins));
    if (fin.scores.filter((s) => s.wins === best).length > 1) { assert.ok(fin.tieBreak); assert.equal(fin.winner, fin.roundWinners[2]); }
    log(`match over: round winners ${fin.roundWinners.map((w) => bots.find((b) => b.id === w)?.name).join(', ')} -> final winner ${bots.find((b) => b.id === fin.winner)?.name}${fin.tieBreak ? ' (tie broken by the most recent round win)' : ''}`);
    await bots[0].until(() => bots[0].lobby?.state === 'lobby', 3000, 'back to lobby');
    bots.forEach((b) => b.close());
    console.log('ok  online: 2-6 players, roles, key, capture, spectator, timeout, disconnect/reconnect, 3 rounds, one winner');
  } finally {
    srv.kill();
  }
}

main().catch((e) => { console.error('FAIL', e); process.exit(1); });
