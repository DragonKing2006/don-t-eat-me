// Dev-only browser autopilot for Potato Hunt: steers the local player with real keyboard events.
// Load in a dev tab: eval(await (await fetch('/tests/online-harness.js')).text())
window.OT = (() => {
  const g = () => window.__game, m = () => g().mode;
  const key = (code, type) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code }));
  const held = new Set();
  const hold = (codes) => { for (const c of [...held]) if (!codes.has(c)) { key(c, 'keyup'); held.delete(c); } for (const c of codes) if (!held.has(c)) { key(c, 'keydown'); held.add(c); } };
  // Steps the real game loop at real-time pace (throttled panes get ~2 fps from requestAnimationFrame).
  // MessageChannel yields are not throttled, and they let WebSocket messages through between frames.
  const ch = new MessageChannel(); let wake = null; ch.port1.onmessage = () => wake && wake();
  const macro = () => new Promise((r) => { wake = r; ch.port2.postMessage(0); });
  let last = performance.now(), waiters = [], running = false;
  g().frame = () => {};             // stop the throttled rAF loop; the loop below drives frames
  // One real-time loop per tab (start once); commands just wait for its frames.
  async function start() {
    if (running) return; running = true;
    while (running) {
      await macro();
      if (performance.now() - last < 16) continue;
      const now = performance.now(); g().tick(Math.min(0.05, (now - last) / 1000)); last = now;
      const w = waiters; waiters = []; w.forEach((f) => f());
    }
  }
  const frame = () => new Promise((r) => waiters.push(r));
  const R0 = g().renderer.render.bind(g().renderer), C0 = g().composer?.render.bind(g().composer);
  const fast = (on) => { g().renderer.render = on ? () => {} : R0; if (g().composer) g().composer.render = on ? () => {} : C0; };
  const run = async (sec) => { const t = performance.now(); while (performance.now() - t < sec * 1000) await frame(); };
  // Doors and steam walls block only while their collider is still enabled.
  const blocked = (gr, c, r, who) => {
    const ch = gr.ch(c, r), bl = gr.block(ch);
    if (!bl || !bl[who]) return false;
    if ('DS'.includes(ch)) return m().level.world.list.some((x) => x.tag === `${ch}:${c},${r}` && x.enabled);
    return true;
  };
  function path(tx, tz) {
    const gr = m().grid, who = m().round?.roles[m().me] === 'chef' ? 'chef' : 'potato';
    const a = gr.cellAt(m().pos.x, m().pos.z), b = gr.cellAt(tx, tz), k = (c, r) => r * gr.w + c;
    const prev = new Map([[k(a.c, a.r), -1]]), q = [a];
    while (q.length) {
      const cur = q.shift(); if (cur.c === b.c && cur.r === b.r) break;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = cur.c + dc, r = cur.r + dr;
        if (prev.has(k(c, r)) || blocked(gr, c, r, who)) continue;
        prev.set(k(c, r), k(cur.c, cur.r)); q.push({ c, r });
      }
    }
    const out = [];
    for (let i = k(b.c, b.r); i !== -1 && i !== undefined; i = prev.get(i)) out.push({ x: gr.x(i % gr.w), z: gr.z(Math.floor(i / gr.w)) });
    return out.reverse();
  }
  async function goTo(tx, tz, stop = () => false, maxMs = 30000) {
    await frame();   // always yield, so a caller looping on goTo can never freeze the page
    const pts = path(tx, tz), t0 = performance.now();
    for (const p of pts) {
      while (Math.hypot(p.x - m().pos.x, p.z - m().pos.z) > 0.35) {
        if (stop() || performance.now() - t0 > maxMs || m()?.alive === false || m()?.phase === 'over') { hold(new Set()); return false; }
        const dx = p.x - m().pos.x, dz = p.z - m().pos.z, s = new Set();
        if (dx > 0.2) s.add('ArrowRight'); if (dx < -0.2) s.add('ArrowLeft'); if (dz > 0.2) s.add('ArrowDown'); if (dz < -0.2) s.add('ArrowUp');
        hold(s); await frame();
      }
    }
    hold(new Set()); return true;
  }
  async function findKey() {
    for (const k of m().grid.find('k')) {
      await goTo(k.x, k.z, () => m().snap?.key.x !== undefined || m().snap?.key.s === 'carried');
      const kv = m().snap?.key;
      if (kv?.s === 'carried') return !!kv.mine;
      if (kv?.x !== undefined) { await goTo(kv.x, kv.z); for (let i = 0; i < 60 && !m().snap?.key.mine; i++) await frame(); return !!m().snap?.key.mine; }
    }
    return false;
  }
  const press = async (code) => { key(code, 'keydown'); await frame(); await frame(); key(code, 'keyup'); await frame(); };
  // Horror helpers: start a run, walk to an interactable, use it (with the confirm step if asked).
  async function horror() {
    if (g().state === 'splash') { await press('Enter'); await run(0.4); }
    document.querySelector('#s-menu [data-act=horror]').click(); await run(0.4);
    document.querySelector('#s-horror [data-act=horrorgo]').click(); await run(1.5);
  }
  const it = (id) => m().its.find((i) => i.id === id);
  async function use(id, confirm = true) {
    const i = it(id); await sneakTo(i.x, i.z); await run(0.2);
    await press('Enter'); await run(0.2);
    if (confirm && m().phase === 'confirm') { await press('Enter'); await run(0.2); }
  }
  // A careful horror player: sneaks (SHIFT) and freezes while the chef could see it.
  const danger = () => {
    const h = m(), ai = h.ai; if (!ai) return false;
    const d = Math.hypot(ai.x - h.pos.x, ai.z - h.pos.z);
    if (ai.state === 'chase') return false;                 // too late to hide: keep going
    if (d > 11 || h.level.world.sightBlocked(ai.x, ai.z, h.pos.x, h.pos.z)) return false;
    let diff = Math.abs(Math.atan2(h.pos.x - ai.x, h.pos.z - ai.z) - ai.facing); if (diff > Math.PI) diff = Math.PI * 2 - diff;
    return diff < 1.3 || d < 5.5;
  };
  async function sneakTo(tx, tz, stop = () => false, maxMs = 90000) {
    const t0 = performance.now();
    for (const p of path(tx, tz)) {
      while (Math.hypot(p.x - m().pos.x, p.z - m().pos.z) > 0.35) {
        if (stop() || performance.now() - t0 > maxMs || m().phase === 'over') { hold(new Set()); return false; }
        if (danger() && m().ai.state !== 'chase') { hold(new Set()); await frame(); continue; }
        const dx = p.x - m().pos.x, dz = p.z - m().pos.z, s = new Set();
        if (m().ai.state !== 'chase') s.add('ShiftLeft');
        if (dx > 0.2) s.add('ArrowRight'); if (dx < -0.2) s.add('ArrowLeft'); if (dz > 0.2) s.add('ArrowDown'); if (dz < -0.2) s.add('ArrowUp');
        hold(s); await frame();
      }
    }
    hold(new Set()); return true;
  }
  const exitIn = () => { const e = m().level.exit; return { x: e.x + e.nx * 2, z: e.z + e.nz * 2 }; };
  const st = () => ({ state: g().state, role: m()?.round?.roles[m().me], map: m()?.round?.map, round: m()?.round?.round, ph: m()?.snap?.ph, pos: m() && [+m().pos.x.toFixed(1), +m().pos.z.toFixed(1)], key: m()?.snap?.key, alive: m()?.alive, screen: g().ui.screen });
  return { goTo, findKey, exitIn, st, path, hold, run, frame, fast, start, press, horror, it, use, sneakTo, danger, stop: () => { running = false; } };
})();
