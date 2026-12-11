// Dev-only play-test harness: paste-free browser testing against `npm run dev` (needs window.__game, which exists only in dev).
// Load in the dev page console with: eval(await (await fetch('/tests/playtest-harness.js')).text())
// It sends real keydown/keyup events and steps the game loop frame by frame. Not part of the production build.
window.T = (() => {
  const g = __game; g.autoPause = () => {};
  const realRender = g.renderer.render.bind(g.renderer); const realComp = g.composer && g.composer.render.bind(g.composer);
  const fast = (on) => { g.renderer.render = on ? () => {} : realRender; if (g.composer) g.composer.render = on ? () => {} : realComp; };
  const key = (code, type) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true }));
  const step = (n, dt = 1 / 60) => { for (let i = 0; i < n; i++) g.tick(dt); };
  const tk = async () => { for (let i = 0; i < 20; i++) await null; };
  const run = async (n) => { for (let i = 0; i < n; i++) { step(1); await tk(); } };
  const press = async (code) => { key(code, 'keydown'); step(1); key(code, 'keyup'); step(1); await tk(); };
  const walkTo = async (x, z, max = 900) => {
    const p = () => g.mode.potato.position; const held = new Set();
    const set = (codes) => { for (const c of [...held]) if (!codes.has(c)) { key(c, 'keyup'); held.delete(c); } for (const c of codes) if (!held.has(c)) { key(c, 'keydown'); held.add(c); } };
    let i = 0;
    for (; i < max; i++) { if (g.state !== 'playing') break; const dx = x - p().x, dz = z - p().z; if (Math.hypot(dx, dz) < 0.3) break;
      const c = new Set(); if (dx > 0.15) c.add('KeyD'); if (dx < -0.15) c.add('KeyA'); if (dz > 0.15) c.add('KeyS'); if (dz < -0.15) c.add('KeyW'); set(c); step(1); await tk(); }
    set(new Set()); await run(10); return { frames: i, x: +p().x.toFixed(2), z: +p().z.toFixed(2) };
  };
  const path = async (...pts) => { let r; for (const [x, z] of pts) r = await walkTo(x, z); return r; };
  const commit = async () => { await press('Enter'); await run(3); await press('Enter'); await run(5); };
  const until = async (f, ms = 20000) => { const t = performance.now(); while (!f() && performance.now() - t < ms) { step(1); await new Promise(r => setTimeout(r, 30)); } return f(); };
  const st = () => { const m = g.mode; return { state: g.state, phase: m?.phase, time: m?.time && +m.time.toFixed(1), room: m?.current, used: m?.rooms?.[m.current]?.actionUsed, pstate: m?.potato?.state, screen: g.ui.screen, pos: m?.potato && [+m.potato.position.x.toFixed(1), +m.potato.position.z.toFixed(1)] }; };
  const gold = async () => { const pz = g.mode.rooms[2].puzzle; for (let n = 0; n < 600; n++) { step(1); await tk(); if (pz.roasting && pz.heat > 0.66) break; } await press('Enter'); };
  const solve = [
    async()=>{ await walkTo(5,-1.4); await commit(); await run(300); await path([0,-7],[0,-14],[0,-17]); await run(60); },
    async()=>{ await walkTo(0,-21.6); await commit(); await run(400); await path([3.2,-21.6],[3.2,-27],[0,-27],[0,-34],[0,-37]); await run(60); },
    async()=>{ await walkTo(0,-41.4); await commit(); await gold(); await run(400); await path([0,-47],[0,-54],[0,-57]); await run(60); },
    async()=>{ await path([3,-57],[4.4,-57.8]); await commit(); await run(500); await path([0.7,-62],[0,-74],[0,-77]); await run(60); },
    async()=>{ await path([1.5,-80],[1.5,-82.5],[0,-82.5]); await commit(); await run(600); await path([1.5,-83.5],[1.5,-86],[0,-87],[0,-94],[0,-97]); await run(60); },
    async()=>{ await walkTo(-2,-101.8); await commit(); await run(900); },
  ];
  const toMenu = async () => { if (g.state === 'splash') { await press('Enter'); await run(3); } if (g.state !== 'menu') { document.querySelector('#s-pause [data-act=menu], #res-btns [data-act=menu]')?.click(); await until(() => g.state === 'menu'); } };
  const startSingle = async () => { await toMenu(); document.querySelector('#s-menu [data-act=single]').click(); await until(() => g.state === 'playing'); await run(3); await press('Enter'); await run(80); };
  const toRoom = async (n) => { await startSingle(); for (let i = 0; i < n; i++) await solve[i](); return st(); };
  const shot = (n = 3) => { fast(false); step(n); };
  return { g, key, step, run, press, walkTo, path, commit, st, tk, until, fast, gold, solve, toRoom, startSingle, toMenu, shot };
})();
