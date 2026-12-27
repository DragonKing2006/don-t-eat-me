// Dev-only graphics benchmark. Load in the dev page: eval(await (await fetch('/tests/graphics-harness.js')).text())
// GB.go('classic'|'catch'|'horror'|'menu') enters a mode; GB.bench(n) times whole frames (update + render) and forces
// the GPU to finish each one with a 1-pixel read, so the numbers hold even when the pane throttles requestAnimationFrame.
window.GB = (() => {
  const g = window.__game; g.autoPause = () => {}; g.frame = () => {};
  const macro = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
  // `dry` steps run the game logic without drawing, which makes long waits cheap.
  const dry = async (n, dt = 1 / 60) => { const v = g.gfx ?? {}, r = v.render; v.render = () => {}; try { for (let i = 0; i < n; i++) { g.tick(dt); if (i % 20 === 0) await macro(); } } finally { v.render = r; } };
  const step = async (n, dt = 1 / 60) => { for (let i = 0; i < n; i++) { g.tick(dt); await macro(); } };
  const key = (code) => { window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true })); g.tick(1 / 60); window.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true })); g.tick(1 / 60); };
  const click = (q) => document.querySelector(q)?.click();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function until(f, ms = 25000) { const t = performance.now(); while ((!f() || g.loading) && performance.now() - t < ms) { await dry(2); await wait(5); } return !!f(); }
  async function go(mode) {
    if (g.state === 'splash') { key('Enter'); await step(5); }
    if (g.state !== 'menu') { g.toMenu ? g.toMenu() : click('#s-pause [data-act=menu]'); await until(() => g.state === 'menu'); }
    if (mode === 'menu') { await dry(120); await step(4); return g.state; }
    if (mode === 'classic') { click('#s-menu [data-act=single]'); await until(() => g.state === 'playing'); await dry(5); key('Enter'); await dry(150); await step(4); }
    if (mode === 'catch') { g.action('ai'); await until(() => g.state === 'playing'); await dry(300); await step(4); }
    if (mode === 'horror') { click('#s-menu [data-act=horror]'); await step(10); click('#s-horror [data-act=horrorgo]'); await until(() => g.state === 'playing'); await dry(200); await step(4); }
    return g.state;
  }
  function bench(n = 90) {
    const gl = g.renderer.getContext(), px = new Uint8Array(4), ms = [];
    const info = g.renderer.info; info.autoReset = false; let calls = 0, tris = 0;
    for (let i = 0; i < n; i++) {
      info.reset(); const t = performance.now(); g.tick(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      ms.push(performance.now() - t); calls = info.render.calls; tris = info.render.triangles;
    }
    info.autoReset = true; ms.sort((a, b) => a - b);
        return { median: +ms[n >> 1].toFixed(2), p95: +ms[Math.floor(n * 0.95)].toFixed(2), calls, tris, geo: info.memory.geometries, tex: info.memory.textures, prog: info.programs?.length, res: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}` };
  }
  // Throughput: many frames queued, one GPU sync at the end, so CPU and GPU overlap as they do in real play.
  function flow(n = 60, rounds = 4) {
    const gl = g.renderer.getContext(), px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px), out = [];
    for (let i = 0; i < 20; i++) g.tick(1 / 60); sync();
    for (let r = 0; r < rounds; r++) { const t = performance.now(); for (let i = 0; i < n; i++) g.tick(1 / 60); sync(); out.push((performance.now() - t) / n); }
    out.sort((a, b) => a - b); return +((out[(rounds - 1) >> 1] + out[rounds >> 1]) / 2).toFixed(1);
  }
  // Jumps to a room of the classic escape or a chamber of the horror mode and lets it settle (visual checks only).
  async function room(i) {
    const m = g.mode; g.ui.show(null);
    if (m.rooms) { const r = m.rooms[i]; m.phase = 'play'; m.potato.root.position.set(0, 0, r.cz + 4.6); if (m.current !== i) { m.current = i - 1; m.enterRoom(r); } m.potato.root.position.set(0, 0, r.cz + 4.6); }
    else m.loadRoom(i);
    await dry(140); key('Enter'); await dry(20); await step(4);
  }
  const gpu = () => { const gl = g.renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; };
  // Posts the current frame to a local receiver (see GRAPHICS_UPGRADE.md) that writes it to docs/graphics/<name>.jpg.
  const snap = async (name) => { g.tick(1 / 60); const b = await new Promise((r) => g.renderer.domElement.toBlob(r, 'image/jpeg', 0.86)); return (await fetch(`http://localhost:5198/${name}.jpg`, { method: 'POST', body: b })).status; };
  return { g, room, flow, snap, dry, step, key, go, bench, gpu, until, wait };
})();
