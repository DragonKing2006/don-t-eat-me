import * as THREE from 'three';
import type { GameMode, ModeCtx } from './Mode';
import { CameraController } from '../systems/CameraController';
import { Particles, FX } from '../systems/Particles';
import { Tweens, damp } from '../utils/tween';
import { Potato } from '../characters/Potato';
import { Chef } from '../characters/Chef';
import { disposeTree } from '../core/Assets';
import { GridLevel } from '../levels/GridLevel';
import { mat, box, cyl, mesh, glow, symbolPlaque, type Sym } from '../levels/Kit';
import { lever } from '../puzzles/common';
import { HorrorChef, type HState } from '../horror/HorrorChef';
import { Grid } from '../shared/grid.ts';
import { HORROR_ROOMS } from '../shared/horrorRooms.ts';
import type { LoopHandle } from '../audio/AudioManager';

// THE LAST POTATO — single-player horror. Six rooms, one life, one plate, one candle, one disguise,
// one try at every irreversible choice, and a chef who hunts by sight and sound.

type Phase = 'play' | 'confirm' | 'code' | 'codeConfirm' | 'cutscene' | 'over';
interface It { id: string; label: string; x: number; z: number; r: number; examine: string; sym?: Sym; verb?: string; confirm?: string; act?: () => void; used?: boolean }

const THEMES = ['h_cell', 'h_kitchen', 'h_dark', 'h_boil', 'h_pantry', 'h_final'];
const AMB: ('dungeon' | 'kitchen' | 'final')[] = ['dungeon', 'kitchen', 'final', 'kitchen', 'dungeon', 'final'];
const ALL_SYMS: Sym[] = ['sprout', 'flame', 'cleaver', 'mallet', 'peeler', 'wave', 'olive', 'berry', 'scale', 'drop', 'skull', 'rune'];
const SYM_NAME: Record<Sym, string> = { sprout: 'SPROUT', flame: 'FLAME', cleaver: 'CLEAVER', mallet: 'MALLET', peeler: 'PEELER', wave: 'WAVE', olive: 'OLIVE', berry: 'BERRY', scale: 'SCALE', drop: 'DROP', skull: 'SKULL', rune: 'RUNE' };
const WALK = 5.2, SNEAK = 2.4, CATCH = 1.0, CANDLE_SEC = 80, CAMO_SEC = 6;
const SHEET_TEXT = 'Three marks open me. The mark of the FIRST chamber, then the THIRD, then the FIFTH. Speak them once.';
// Torn paper drawn on a canvas: a cream sheet with dark ink, wrapped to fit.
function paperTexture(text: string) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 640;
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9dcb8'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#8a7a52'; g.lineWidth = 6; g.strokeRect(24, 24, c.width - 48, c.height - 48);
  g.fillStyle = '#3b2a1a'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '44px MedievalSharp, Georgia, serif';
  const lines: string[] = []; let cur = '';
  for (const word of text.split(' ')) {
    const t = cur ? cur + ' ' + word : word;
    if (g.measureText(t).width > c.width - 110) { lines.push(cur); cur = word; } else cur = t;
  }
  lines.push(cur);
  lines.forEach((l, i) => g.fillText(l, c.width / 2, c.height / 2 + (i - (lines.length - 1) / 2) * 60));
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const shuffle = <T>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function tag(text: string, color: string) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '900 54px Cinzel, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 7; g.strokeStyle = '#0a0a12'; g.strokeText(text, 32, 36); g.fillStyle = color; g.fillText(text, 32, 36);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
  s.scale.set(0.9, 0.9, 1); s.renderOrder = 12;
  return s;
}

export class HorrorMode implements GameMode {
  readonly scene = new THREE.Scene();
  readonly cam: CameraController;
  private particles = new Particles();
  private tw = new Tweens();
  private potato = new Potato('raw');
  private chef = new Chef();
  private ai!: HorrorChef;
  private level: GridLevel | null = null;
  private grid!: Grid;
  private room = 0;
  private phase: Phase = 'play';
  private its: It[] = [];
  private near: It | null = null;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private facing = Math.PI;
  private stepAcc = 0;
  private exitPt = { x: 0, z: 0 };
  private marks: Sym[];                       // one memory mark per room 1-5, random every run
  private seen = [false, false, false, false, false];
  private markSpot: { x: number; z: number } | null = null;
  private markDraw: THREE.Material[] = [];
  // The ONLY-ONE items.
  private plate = { have: false, used: false };
  private candle = { energy: CANDLE_SEC, lit: false, out: false };
  private camo = { have: false, used: false, t: 0 };
  private candleLight = new THREE.PointLight(0xffa050, 0, 10, 1.4);
  private glowLight = new THREE.PointLight(0x9fb4ff, 4, 8, 1.6);   // just enough to see your own feet
  private camoObj: THREE.Object3D;
  private alert: THREE.Sprite; private ask: THREE.Sprite;
  private loops: LoopHandle[] = [];
  private candleLoop: LoopHandle | null = null;
  private code: Sym[] = [];
  private codeOptions: Sym[] = [];
  private t = 0; private runT = 0; private heartT = 0; private breathT = 0; private whisperT = 5;
  private gateT = -1;
  private graceT = 0;
  private spotted = 0;
  get fx() { return this.level?.fx; }

  constructor(private ctx: ModeCtx) {
    this.cam = new CameraController(innerWidth / innerHeight);
    this.cam.shakeEnabled = ctx.settings.data.shake;
    this.cam.height = 9.5; this.cam.back = 7.5; this.cam.rate = 5;
    this.scene.add(this.particles.group, this.potato.root, this.chef.root, this.candleLight, this.glowLight);
    this.chef.setHorror(true);
    this.camoObj = ctx.assets.clone('crate_potatoes');
    this.camoObj.scale.setScalar(1.3); this.camoObj.visible = false;
    this.scene.add(this.camoObj);
    this.alert = tag('!', '#ff5a3c'); this.ask = tag('?', '#ffd485');
    this.chef.root.add(this.alert, this.ask);
    this.alert.position.y = this.ask.position.y = 4.2;
    this.chef.onStep = () => ctx.audio.play('chefStep', { pos: { x: this.ai.x, y: 0.5, z: this.ai.z } });
    this.marks = shuffle([...ALL_SYMS]).slice(0, 5);
    ctx.ui.showHud('horror');
    ctx.audio.music?.stop();
    this.loadRoom(0);
  }

  // ---------- rooms ----------
  private loadRoom(i: number) {
    const ctx = this.ctx, def = HORROR_ROOMS[i];
    this.room = i;
    this.loops.forEach((l) => l.stop(0.5)); this.loops = [];
    this.level?.dispose();
    this.particles.clear();
    this.its = []; this.near = null; this.markSpot = null; this.markDraw = []; this.gateT = -1;
    this.grid = new Grid(def.rows);
    this.level = new GridLevel(this.scene, this.grid, THEMES[i], ctx.assets, this.particles, ctx.audio);
    const open = new Grid(def.rows.map((r) => r.replace(/[DS]/g, '.'))).exit();
    this.exitPt = { x: open.ix, z: open.iz };
    const s = this.grid.find('p')[0], c = this.grid.find('c')[0];
    this.pos.set(s.x, 0, s.z); this.vel.set(0, 0, 0);
    this.potato.root.position.copy(this.pos); this.potato.setExpression('scared'); this.potato.pose = 'idle';
    const patrol = def.patrol.map(([pc, pr]) => ({ x: this.grid.x(pc), z: this.grid.z(pr) }));
    this.ai = new HorrorChef(this.level.world, this.grid.bounds, { x: c.x, z: c.z }, patrol, def.speed, def.vision);
    this.ai.onState = (st, prev) => this.onChefState(st, prev);
    this.chef.root.position.set(c.x, 0, c.z); this.chef.pose = 'idle'; this.chef.setAngry(0); this.chef.root.visible = true;
    this.cam.target.set(s.x, 0.5, s.z + 0.5); this.cam.snap();
    this.build(i);
    const fx = this.level.fx, grid = this.grid;
    fx.track(this.potato, 'potato'); fx.track(this.chef, 'chef'); fx.hang(this.level.group);
    fx.hiddenAt = (x, z) => this.camo.t > 0 || grid.hidden(x, z);
    fx.light(this.candleLight.position, 0xffa050, 14, () => this.candleLight.intensity > 0);
    if (def.id === 'lastdoor') {
      // The rune door hums with stray current until it is opened; a storm shows through the broken roof.
      const d = this.spot('D')[0], P = this.spot('P')[0];
      if (d && P) fx.bolts.arc(new THREE.Vector3(P.x, 1.3, P.z - 0.3), new THREE.Vector3(d.x, 1.4, d.z), 5, { color: 0xb080ff, width: 0.03, light: 8 }, () => this.phase === 'play' && this.its.some((k) => k.id === 'panel'));
      fx.stormFrom(() => new THREE.Vector3(this.pos.x + (Math.random() - 0.5) * 14, 6.5, this.pos.z - 9));
    }
    if (def.id === 'boiling') { const s = this.spot('1')[0]; fx.bolts.arc(new THREE.Vector3(s.x - 1.4, 2.0, s.z - 0.9), new THREE.Vector3(s.x - 0.2, 1.6, s.z - 0.9), 4.5, { color: 0x9fd8ff, width: 0.025, light: 6 }, () => true); }
    ctx.audio.startAmbience(AMB[i]);
    ctx.audio.music?.stop();
    ctx.ui.riddleCard(i + 1, def.title, def.place, def.objective);
    ctx.ui.hrRoom(i + 1, def.title);
    ctx.ui.setObjective(def.objective);
    this.syncItems();
    this.phase = 'play';
    this.graceT = 3;   // a safe moment to read the room before he can spot you
  }

  private spot(ch: string) { return this.grid.find(ch); }
  private add(o: THREE.Object3D) { this.level!.group.add(o); return o; }

  private build(i: number) {
    const ui = this.ctx.ui, a = this.ctx.audio;
    // Memory mark for this chamber (rooms 1-5): remember it for the last door.
    const gs = this.spot('G')[0];
    if (gs && i < 5) {
      const stand = box(0.7, 1.1, 0.5, mat(0x4b4960)); stand.position.set(gs.x, 0.55, gs.z);
      // Single-sided planes vanish when seen from behind or edge-on, so the mark is drawn double-sided.
      const plaque = symbolPlaque(this.marks[i], 0.9); plaque.position.set(gs.x, 1.25, gs.z + 0.26);
      (plaque.material as THREE.Material).side = THREE.DoubleSide;
      const halo = mesh(new THREE.CircleGeometry(0.6, 24), glow(0xffd485, 0.18), false); halo.position.set(gs.x, 1.25, gs.z + 0.25);
      (halo.material as THREE.Material).side = THREE.DoubleSide;
      this.add(stand); this.add(plaque); this.add(halo); plaque.renderOrder = 31; halo.renderOrder = 30; this.markDraw = [plaque.material as THREE.Material, halo.material as THREE.Material];
      this.markSpot = { x: gs.x, z: gs.z };
      this.its.push({ id: 'mark', label: 'A GLOWING MARK', x: gs.x, z: gs.z, r: 2, examine: `A ${SYM_NAME[this.marks[i]]} mark burns on the stone. Something tells you to remember it.`, sym: this.marks[i] });
    }
    // Chalk arrows (dark passage).
    for (const ar of this.grid.find('<>^v')) {
      const rot = { '>': -Math.PI / 2, '<': Math.PI / 2, '^': 0, v: Math.PI }[ar.ch as '<'] ?? 0;
      const sh = new THREE.Shape(); sh.moveTo(0, 0.55); sh.lineTo(0.38, 0.05); sh.lineTo(0.13, 0.05); sh.lineTo(0.13, -0.5); sh.lineTo(-0.13, -0.5); sh.lineTo(-0.13, 0.05); sh.lineTo(-0.38, 0.05);
      const m = mesh(new THREE.ShapeGeometry(sh), new THREE.MeshStandardMaterial({ color: 0xf4e9d4, emissive: 0xf4e9d4, emissiveIntensity: 0.12, roughness: 1 }), false);
      m.rotation.set(-Math.PI / 2, 0, rot); m.position.set(ar.x, 0.06, ar.z);
      this.add(m);
    }
    const def = HORROR_ROOMS[i];
    switch (def.id) {
      case 'awakening': {
        const keys = shuffle(['skull', 'drop', 'rune', 'sprout', 'flame'] as Sym[]).slice(0, 3), right = Math.floor(Math.random() * 3);
        const board = box(3.4, 0.9, 0.12, mat(0x5a3a22)); const k1 = this.spot('1')[0];
        board.position.set(k1.x + 2, 1.5, k1.z - 0.92); this.add(board);
        ['1', '2', '3'].forEach((ch, n) => {
          const sp = this.spot(ch)[0], sym = keys[n];
          const pl = symbolPlaque(sym, 0.55); pl.position.set(sp.x, 1.55, sp.z - 0.84); this.add(pl);
          const key = new THREE.Group(); key.add(mesh(new THREE.TorusGeometry(0.1, 0.03, 6, 12), mat(0xc9a24a, { metal: 0.7, rough: 0.35 })), box(0.05, 0.32, 0.05, mat(0xc9a24a, { metal: 0.7, rough: 0.35 })));
          (key.children[1] as THREE.Mesh).position.y = -0.2; key.position.set(sp.x, 1.12, sp.z - 0.8); this.add(key);
          this.its.push({
            id: `key${n}`, label: `${SYM_NAME[sym]} KEY`, x: sp.x, z: sp.z + 0.3, r: 1.1, sym, verb: 'Try this key',
            examine: `An old iron key with a ${SYM_NAME[sym]} on its bow.`, confirm: `Try the ${SYM_NAME[sym]} key in the lock?`,
            act: () => {
              if (n === right) { a.play('lever'); this.openAll('D'); ui.toast('CLICK. THE CELL DOOR CREAKS OPEN.', 'good'); a.play('success'); this.noise(this.pos.x, this.pos.z, 6); this.potato.setExpression('determined'); }
              else this.lose('THE KEY SNAPPED IN THE LOCK.', 'CLANG! The wrong key broke off, and the chef heard it.', true);
            },
          });
        });
        const q = this.spot('q')[0];
        this.its.push({ id: 'lock', label: 'THE LOCK', x: q.x, z: q.z, r: 1.3, examine: `Scratched around the keyhole: a ${SYM_NAME[keys[right]]}. Only one key will fit.`, sym: keys[right] });
        const u = this.spot('u')[0], wrong = keys[(right + 1) % 3];
        const note = mesh(new THREE.PlaneGeometry(0.5, 0.36), mat(0xe8dcc0), false); note.rotation.set(-Math.PI / 2, 0, 0.3); note.position.set(u.x, 0.06, u.z); this.add(note);
        this.its.push({ id: 'note', label: 'A SCRAWLED NOTE', x: u.x, z: u.z, r: 1.2, examine: `"Not the ${SYM_NAME[wrong]} key. I tried it. The chef heard everything." The rest is smudged.` });
        break;
      }
      case 'kitchen': {
        this.plate.have = true;
        ui.toast('YOU PICKED UP ONE CHIPPED PLATE. Q THROWS IT (ONCE).', 'magic');
        this.leverAt('L', 'Pull the old lever', () => { this.openAll('D'); this.noise(this.pos.x, this.pos.z, 9); ui.toast('SOMEWHERE A DOOR GRINDS OPEN... LOUDLY.', 'hint'); });
        for (const o of this.centres('O')) this.loops.push(...[a.loop('boil', { x: o.x, y: 1, z: o.z }, 0.6)].filter((l): l is LoopHandle => !!l));
        break;
      }
      case 'dark': {
        this.candle = { energy: CANDLE_SEC, lit: true, out: false };
        ui.toast('YOU HAVE ONE CANDLE. IT WILL NOT LAST. F SNUFFS OR RELIGHTS IT.', 'magic');
        this.candleLoop = a.loop('fire', { x: this.pos.x, y: 1, z: this.pos.z }, 0.25);
        break;
      }
      case 'boiling': {
        const colors = shuffle([[0xc8302a, 'RED'], [0x2a6ac8, 'BLUE'], [0x2a9a4a, 'GREEN']] as [number, string][]), right = Math.floor(Math.random() * 3);
        const S = this.spot('S'), sx = S[0].x, sTop = Math.min(...S.map((p) => p.z));
        const pipeMat = mat(0x6a6a74, { metal: 0.6, rough: 0.5 });
        ['1', '2', '3'].forEach((ch, n) => {
          const sp = this.spot(ch)[0], [col, name] = colors[n];
          const wheel = mesh(new THREE.TorusGeometry(0.32, 0.06, 6, 14), mat(0x3a3a44, { metal: 0.7, rough: 0.4 })); wheel.position.set(sp.x, 1.3, sp.z - 0.88); this.add(wheel);
          const band = cyl(0.13, 0.13, 0.25, mat(col, { emissive: col, ei: 0.3 })); band.rotation.x = Math.PI / 2; band.position.set(sp.x, 1.3, sp.z - 0.95); this.add(band);
          // Each valve's pipe runs up the wall; only the right one turns along the ceiling line to the steam wall.
          const up = cyl(0.09, 0.09, 0.9, pipeMat); up.position.set(sp.x, 1.95, sp.z - 0.95); this.add(up);
          const bandUp = cyl(0.1, 0.1, 0.18, mat(col, { emissive: col, ei: 0.3 })); bandUp.position.set(sp.x, 2.15, sp.z - 0.95); this.add(bandUp);
          if (n === right) {
            const len = Math.abs(sx - sp.x);
            const run = cyl(0.09, 0.09, len, pipeMat); run.rotation.z = Math.PI / 2; run.position.set((sx + sp.x) / 2, 2.35, sp.z - 0.95); this.add(run);
            const drop = Math.abs(sTop - (sp.z - 0.95));
            const down = cyl(0.09, 0.09, drop, pipeMat); down.rotation.x = Math.PI / 2; down.position.set(sx, 2.35, (sTop + sp.z - 0.95) / 2); this.add(down);
            for (let k = 0; k < 4; k++) { const b = cyl(0.11, 0.11, 0.12, mat(col, { emissive: col, ei: 0.3 })); b.rotation.z = Math.PI / 2; b.position.set(sp.x + (sx - sp.x) * (k + 0.5) / 4, 2.35, sp.z - 0.95); this.add(b); }
          } else {
            const stub = cyl(0.09, 0.09, 1.2, pipeMat); stub.rotation.x = Math.PI / 2; stub.position.set(sp.x, 2.35, sp.z - 0.4); this.add(stub);
          }
          this.its.push({
            id: `valve${n}`, label: `${name}-BANDED VALVE`, x: sp.x, z: sp.z + 0.2, r: 1.2, verb: 'Turn this valve',
            examine: `A rusty valve wheel with a ${name} band. ${n === right ? 'Its pipe climbs the wall and runs off toward the steam.' : 'Its pipe disappears into the wall above.'}`,
            confirm: `Turn the ${name} valve? There is only ONE turn.`,
            act: () => {
              if (n === right) { a.play('valve'); a.play('steam', { pos: { x: sx, y: 1, z: sTop + 2 } }); this.openAll('S'); this.loops.forEach((l) => l.stop(1)); ui.toast('THE STEAM DIES WITH A LONG HISS.', 'good'); a.play('success'); this.noise(sx, sTop + 2, 6); }
              else this.lose('STEAM BURST!', `Wrong valve. The whole chamber hissed, and so did the chef.`, true, 'steam');
            },
          });
        });
        const q = this.spot('q')[0];
        const log = mesh(new THREE.PlaneGeometry(0.5, 0.36), mat(0xe8dcc0), false); log.rotation.set(-Math.PI / 2, 0, -0.2); log.position.set(q.x, 0.06, q.z); this.add(log);
        this.its.push({ id: 'log', label: 'MAINTENANCE LOG', x: q.x, z: q.z, r: 1.2, examine: `"The steam wall drinks from the ${colors[right][1]}-banded pipe. Follow the pipe if you forget. Touch NOTHING else."` });
        for (const sp of S) this.loops.push(...[a.loop('sizzle', { x: sp.x, y: 1, z: sp.z }, 0.35)].filter((l): l is LoopHandle => !!l));
        for (const o of this.centres('O')) this.loops.push(...[a.loop('bubble', { x: o.x, y: 1, z: o.z }, 0.6)].filter((l): l is LoopHandle => !!l));
        break;
      }
      case 'pantry': {
        this.camo.have = true;
        ui.toast('C: DISGUISE YOURSELF AS A CRATE OF POTATOES. ONCE. 6 SECONDS.', 'magic');
        this.leverAt('L', 'Pull the pantry lever', () => { this.openAll('D'); this.noise(this.pos.x, this.pos.z, 8); });
        break;
      }
      case 'lastdoor': {
        this.ai.state = 'waiting'; this.gateT = 16;
        const p = this.spot('P')[0];
        const ped = box(1, 1.1, 0.8, mat(0x4b4960)); ped.position.set(p.x, 0.55, p.z - 0.4); this.add(ped);
        const rune = mesh(new THREE.PlaneGeometry(0.7, 0.4), glow(0xffd485, 0.6), false); rune.rotation.x = -Math.PI / 2.6; rune.position.set(p.x, 1.15, p.z - 0.25); this.add(rune);
        const q = this.spot('q')[0];
        // The hint is a torn paper on the floor by the door (read it with E).
        const sheet = mesh(new THREE.PlaneGeometry(0.62, 0.78), ((map) => new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffe8c0, emissiveIntensity: 0.35, roughness: 0.9 }))(paperTexture(SHEET_TEXT)), false);
        sheet.rotation.set(-Math.PI / 2, 0, 0.2); sheet.position.set(q.x, 0.08, q.z); this.add(sheet);
        this.its.push({ id: 'inscription', label: 'A TORN PAPER', x: q.x, z: q.z, r: 1.6, examine: `Written in a shaky hand: "${SHEET_TEXT}"` });
        this.codeOptions = shuffle([this.marks[0], this.marks[1], this.marks[2], this.marks[3], this.marks[4], ...shuffle(ALL_SYMS.filter((x) => !this.marks.includes(x))).slice(0, 3)]);
        this.its.push({ id: 'panel', label: 'THE DOOR PANEL', x: p.x, z: p.z, r: 1.4, verb: 'Enter the code', examine: 'Three empty slots and eight carved marks. One attempt.', act: () => this.openCode() });
        break;
      }
    }
  }

  private centres(ch: string) {
    const out: { x: number; z: number }[] = [], done = new Set<string>();
    for (const s of this.grid.find(ch)) {
      if (done.has(`${s.c},${s.r}`)) continue;
      const grp = this.grid.find(ch).filter((o) => Math.abs(o.c - s.c) <= 1 && Math.abs(o.r - s.r) <= 1);
      grp.forEach((o) => done.add(`${o.c},${o.r}`));
      out.push({ x: grp.reduce((v, o) => v + o.x, 0) / grp.length, z: grp.reduce((v, o) => v + o.z, 0) / grp.length });
    }
    return out;
  }

  private leverAt(ch: string, verb: string, then: () => void) {
    const sp = this.spot(ch)[0];
    const lv = lever('rune'); lv.group.position.set(sp.x, 0, sp.z); this.add(lv.group);
    const it: It = { id: 'lever', label: 'A LEVER', x: sp.x, z: sp.z, r: 1.4, verb, examine: 'A heavy iron lever. It will not be quiet.', act: () => {
      this.ctx.audio.play('lever', { pos: { x: sp.x, y: 1, z: sp.z } });
      this.potato.reach = new THREE.Vector3(sp.x, 1.2, sp.z);
      void this.tw.to(0.4, (k) => (lv.pivot.rotation.x = -0.65 + 1.3 * k)).then(() => { this.potato.reach = null; });
      it.used = true; then();
    } };
    this.its.push(it);
  }

  private openAll(kind: 'D' | 'S') {
    for (const t of this.level!.toggles.keys()) if (t.startsWith(kind)) this.level!.open(t, this.outerWall(t));
    this.ai.rebuild();
    if (kind === 'D' && this.room === 5) for (const d of this.spot('D')) this.fx!.zap(new THREE.Vector3(d.x, 2.6, d.z), new THREE.Vector3(d.x, 0.1, d.z), 0xb080ff, 18);
    if (kind === 'D') this.ctx.audio.play('gateOpen', { pos: { x: this.pos.x, y: 1, z: this.pos.z } });
  }

  // Doors set in the map's outer wall open for show only: beyond them is the void.
  private outerWall(tag: string) {
    const [c, r] = tag.slice(2).split(',').map(Number);
    return c === 0 || r === 0 || c === this.grid.w - 1 || r === this.grid.h - 1;
  }

  private noise(x: number, z: number, r: number) { if (this.ai.hear(x, z, r)) this.ctx.audio.play('grunt', { pos: { x: this.ai.x, y: 2, z: this.ai.z }, vol: 0.6 }); }

  // ---------- chef feedback ----------
  private onChefState(s: HState, prev: HState) {
    const a = this.ctx.audio, ui = this.ctx.ui;
    if (s === 'chase') { this.spotted++; a.play('chefAngry', { pos: { x: this.ai.x, y: 2, z: this.ai.z } }); a.music?.start('chase'); if (a.music) a.music.intensity = 1; this.potato.setExpression('scared'); a.play('squeakScared'); this.cam.shake(0.2); }
    if (s === 'search') { a.play('sniff', { pos: { x: this.ai.x, y: 2, z: this.ai.z } }); a.play('grunt', { pos: { x: this.ai.x, y: 2, z: this.ai.z }, vol: 0.7 }); }
    if (s === 'suspicious') a.play('grunt', { pos: { x: this.ai.x, y: 2, z: this.ai.z }, vol: 0.5 });
    if ((s === 'return' || s === 'patrol') && (prev === 'search' || prev === 'investigate')) { a.music?.stop(); this.potato.setExpression('determined'); ui.toast('HE LOST YOUR TRAIL... BREATHE.', 'good'); }
  }

  // ---------- code panel (last door) ----------
  private openCode() {
    this.phase = 'code'; this.code = [];
    this.ctx.ui.codePanel(this.codeOptions, this.code);
  }

  private submitCode() {
    if (this.phase !== 'codeConfirm') return;
    const right = this.code[0] === this.marks[0] && this.code[1] === this.marks[2] && this.code[2] === this.marks[4];
    this.ctx.ui.hideCode(); this.ctx.ui.hideConfirm();
    const a = this.ctx.audio, ui = this.ctx.ui;
    if (!right) { this.lose('THE DOOR STAYED SHUT.', 'Wrong marks. The panel cracked, and the chef was already behind you.', true); return; }
    this.phase = 'play';
    a.play('magic'); a.play('success'); this.openAll('D');
    this.its = this.its.filter((i) => i.id !== 'panel');
    ui.banner('THE LAST DOOR OPENS!', 'sub');
    ui.setObjective('RUN! Through the door, NOW!');
    // He arrives... a little too late, if you run.
    const c = this.grid.find('c')[0];
    this.ai.x = c.x; this.ai.z = c.z; this.chef.root.position.set(c.x, 0, c.z);
    this.ai.alert(this.pos.x, this.pos.z);
    a.play('chefAngry', { pos: { x: c.x, y: 2, z: c.z } });
  }

  // ---------- endings ----------
  private lose(head: string, sub: string, cinematic = false, how: 'grab' | 'steam' = 'grab') {
    if (this.phase === 'over') return;
    this.phase = 'over';
    const a = this.ctx.audio, ui = this.ctx.ui;
    ui.prompt(null); ui.hideConfirm(); ui.hideCode();
    a.music?.stop();
    this.potato.setExpression('scared'); this.potato.pose = 'fear'; a.play('squeakScared');
    if (how === 'steam') {
      a.play('steam', { pos: { x: this.pos.x, y: 1, z: this.pos.z } });
      for (let k = 0; k < 6; k++) this.particles.emit({ ...FX.steam(this.pos.x, 0.5, this.pos.z), count: 12, jitter: 2 });
      this.potato.setState('boiled', 1.2);
    }
    if (cinematic) {
      // The chef rushes in from just out of sight.
      const ang = Math.random() * Math.PI * 2;
      const fx = this.pos.x + Math.cos(ang) * 3, fz = this.pos.z + Math.sin(ang) * 3;
      const ok = !this.level!.world.overlaps(fx, fz, 0.7, 'chef');
      this.ai.x = ok ? fx : this.pos.x + 1.2; this.ai.z = ok ? fz : this.pos.z;
      a.play('chefLaugh', { pos: { x: this.ai.x, y: 2, z: this.ai.z } });
    }
    this.ai.state = 'capture'; this.fx!.chefWatches = true; this.fx!.dofTarget = this.pos;
    this.chef.root.position.set(this.ai.x, 0, this.ai.z);
    this.chef.faceTowards(this.pos.x, this.pos.z);
    this.chef.pose = 'grab';
    // He lunges the last step, so the hand that closes is really on the potato.
    const sx = this.ai.x, sz = this.ai.z, dx = this.pos.x - sx, dz = this.pos.z - sz, far = Math.hypot(dx, dz), go = far > 1.2 ? 1 - 1.2 / far : 0;
    void this.tw.to(0.45, (k) => { this.ai.x = sx + dx * go * k; this.ai.z = sz + dz * go * k; this.chef.root.position.set(this.ai.x, 0, this.ai.z); }).then(() => {
      this.chef.grip(this.potato.root); this.potato.pose = 'held';
      this.fx!.impact(this.pos.x, 0.6, this.pos.z, 12); this.fx!.burst(this.pos.x, this.pos.z, 2.4);
      this.chef.pose = 'lift';
      a.play('capture'); a.play('clang');
      this.cam.shake(0.35);
      a.music?.defeat();
      return this.tw.wait(1.4);
    }).then(() => this.ctx.end({ mode: 'horror', win: false, headline: head, sub: `${sub} DINNER IS SERVED.`, stats: this.stats() }));
  }

  private won = false;
  private win() {
    this.phase = 'over'; this.won = true;
    const a = this.ctx.audio;
    this.potato.pose = 'celebrate'; this.potato.setExpression('happy'); a.play('squeakHappy');
    this.chef.pose = 'angry'; this.chef.setAngry(1); a.play('chefAngry', { pos: { x: this.ai.x, y: 2, z: this.ai.z } });
    this.ai.state = 'capture';
    a.play('stoneDoor'); a.music?.victory();
    for (let k = 0; k < 5; k++) this.particles.emit(FX.sparkle(this.pos.x, 1, this.pos.z, [0xffd485, 0xffffff, 0x45cfe5], 30));
    this.ctx.ui.banner('YOU SURVIVED.');
    void this.tw.wait(2.6).then(() => this.ctx.end({ mode: 'horror', win: true, headline: 'YOU SURVIVED.', sub: 'NOT ON THE MENU. The chef arrived one second too late.', stats: this.stats() }));
  }

  private stats(): [string, string][] {
    const t = Math.floor(this.runT);
    return [
      ['CHAMBERS CLEARED', `${this.won ? 6 : this.room} / 6`],
      ['TIME IN THE DARK', `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`],
      ['TIMES HE SPOTTED YOU', String(this.spotted)],
      ['MARKS REMEMBERED', `${this.seen.filter(Boolean).length} / 5`],
      ['PLATE · CANDLE · DISGUISE', `${this.plate.used ? 'THROWN' : this.plate.have ? 'KEPT' : '—'} · ${this.candle.out ? 'BURNT OUT' : this.room >= 2 ? 'SAVED' : '—'} · ${this.camo.used ? 'USED' : this.camo.have ? 'KEPT' : '—'}`],
    ];
  }

  private syncItems() {
    this.ctx.ui.hrItems({
      plate: this.plate.have ? (this.plate.used ? 0 : 1) : null,
      candle: this.room === 2 ? this.candle.energy / CANDLE_SEC : null, lit: this.candle.lit,
      camo: this.camo.have ? (this.camo.used ? 0 : 1) : null,
      marks: this.marks.map((sym, k) => ({ sym, room: k + 1 })).filter((m) => this.seen[m.room - 1]),
    });
  }

  // ---------- frame ----------
  update(dt: number) {
    this.t += dt;
    this.tw.update(dt);
    const ctx = this.ctx, input = ctx.input, ui = ctx.ui, a = ctx.audio;
    if (this.phase !== 'over' && this.phase !== 'cutscene') this.runT += dt;

    // Dialogs: the chef freezes while you read or choose, so no capture can happen mid-menu.
    // Read Escape before consuming it (consuming stops it from also opening the pause menu).
    const esc = input.hit('Escape');
    if (this.phase === 'confirm' || this.phase === 'code' || this.phase === 'codeConfirm') input.consume('Escape');
    if (this.phase === 'confirm') {
      if (input.hit('Enter')) this.confirmYes();
      else if (esc || input.hitAny('KeyE', 'Backspace')) this.confirmNo();
    } else if (this.phase === 'code') {
      for (let k = 1; k <= 8; k++) if (input.hit(`Digit${k}`) && this.code.length < 3) { this.code.push(this.codeOptions[k - 1]); a.play('tick'); }
      if (input.hit('Backspace')) { this.code.pop(); a.play('back'); }
      const clicked = ui.codeClicked();
      if (clicked === -1) { this.code.pop(); a.play('back'); }
      else if (clicked !== null && this.code.length < 3) { this.code.push(this.codeOptions[clicked]); a.play('tick'); }
      ui.codePanel(this.codeOptions, this.code);
      if (esc || ui.codeCancelled()) { this.phase = 'play'; ui.hideCode(); }
      else if ((input.hit('Enter') || ui.codeSubmitted()) && this.code.length === 3) {
        this.phase = 'codeConfirm';
        ui.confirm(`Speak ${this.code.map((c) => SYM_NAME[c]).join(' · ')}? ONE attempt.`, () => this.submitCode(), () => { ui.hideConfirm(); this.phase = 'code'; });
      }
    } else if (this.phase === 'codeConfirm') {
      if (input.hit('Enter')) this.submitCode();
      else if (esc || input.hit('Backspace')) { ui.hideConfirm(); this.phase = 'code'; }
    }

    const playing = this.phase === 'play';
    // Movement (SHIFT sneaks: slower and much quieter).
    if (playing && this.camo.t <= 0) {
      const ax = input.axis('KeyW', 'KeyS', 'KeyA', 'KeyD'), ar = input.axis('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight');
      let mx = ax.x + ar.x, mz = ax.z + ar.z; const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
      const sneak = input.down('ShiftLeft') || input.down('ShiftRight');
      const sp = sneak ? SNEAK : WALK;
      this.vel.x = damp(this.vel.x, mx * sp, 14, dt); this.vel.z = damp(this.vel.z, mz * sp, 14, dt);
      const np = { x: this.pos.x + this.vel.x * dt, z: this.pos.z + this.vel.z * dt };
      this.level!.world.resolve(np, this.potato.radius, 'potato');
      const moved = Math.hypot(np.x - this.pos.x, np.z - this.pos.z);
      this.pos.x = np.x; this.pos.z = np.z;
      if (Math.hypot(this.vel.x, this.vel.z) > 0.3) this.facing = Math.atan2(this.vel.x, this.vel.z);
      this.stepAcc += moved;
      if (this.stepAcc > (sneak ? 0.9 : 0.65)) {
        this.stepAcc = 0;
        const noisy = this.grid.at(this.pos.x, this.pos.z) === 'n';
        a.play(noisy ? 'clang' : 'step', { pos: { x: this.pos.x, y: 0.2, z: this.pos.z }, vol: noisy ? (sneak ? 0.35 : 1) : sneak ? 0.4 : 1 });
        const r = noisy ? (sneak ? 4 : 11) : sneak ? 0 : 2.5;
        if (r) this.noise(this.pos.x, this.pos.z, r);
      }
      // The ONE plate.
      if (input.hit('KeyQ')) { if (this.plate.have && !this.plate.used) this.throwPlate(); else a.play('error'); }
      // The ONE candle (dark passage).
      if (input.hit('KeyF') && this.room === 2) {
        if (this.candle.out) { a.play('error'); ui.toast('THE CANDLE IS GONE. ONLY THE DARK IS LEFT.', 'bad'); }
        else { this.candle.lit = !this.candle.lit; a.play(this.candle.lit ? 'flameBurst' : 'poof', { pos: { x: this.pos.x, y: 1, z: this.pos.z }, vol: 0.4 }); }
      }
      // The ONE disguise.
      if (input.hit('KeyC')) {
        if (this.camo.have && !this.camo.used) { this.camo.used = true; this.camo.t = CAMO_SEC; a.play('poof'); this.particles.emit({ ...FX.dust(this.pos.x, 0.5, this.pos.z, 14) }); ui.toast('YOU ARE JUST A CRATE OF POTATOES. DO NOT MOVE.', 'magic'); }
        else a.play('error');
      }
      // Interactions.
      this.near = null;
      let best = Infinity;
      for (const it of this.its) { const d = Math.hypot(it.x - this.pos.x, it.z - this.pos.z); if (d < it.r && d < best) { best = d; this.near = it; } }
      const n = this.near;
      ui.prompt(n ? { label: n.label, verb: n.verb ?? null, used: !!n.used } : null);
      if (n && input.hit('KeyE')) { if (ui.examineOpen) ui.hideExamine(); else { ui.examine(n.label, n.examine, n.sym); a.play('tick'); } }
      if (!n && ui.examineOpen) ui.hideExamine();
      if (n && input.hit('Enter') && n.verb && !n.used && n.act) {
        if (n.confirm) { this.phase = 'confirm'; this.pending = n; ui.confirm(n.confirm, () => this.confirmYes(), () => this.confirmNo()); }
        else { n.used = n.id !== 'panel'; n.act(); }
      }
    } else if (this.camo.t > 0) {
      this.vel.set(0, 0, 0);
      this.camo.t -= dt;
      if (this.camo.t <= 0) { a.play('poof'); ui.toast('THE DISGUISE IS GONE!', 'bad'); }
    }

    // Candle.
    if (this.room === 2 && this.candle.lit && playing) {
      this.candle.energy -= dt;
      if (this.candle.energy <= 0) { this.candle.energy = 0; this.candle.lit = false; this.candle.out = true; a.play('poof'); ui.toast('YOUR ONE CANDLE BURNT OUT.', 'bad'); }
    }
    const lit = this.room === 2 && this.candle.lit;
    this.candleLight.intensity = lit ? 16 * (0.85 + Math.random() * 0.15) : 0;
    this.candleLight.position.set(this.pos.x, 1.4, this.pos.z);
    this.glowLight.position.set(this.pos.x, 2.2, this.pos.z + 0.5);
    this.glowLight.intensity = this.room === 2 ? 0.7 : 4;
    this.candleLoop?.setVol(lit ? 0.25 : 0.0001);
    this.candleLoop?.setPos({ x: this.pos.x, y: 1, z: this.pos.z });
    if (lit && Math.random() < dt * 6) this.particles.emit({ ...FX.flame(this.pos.x + 0.35, 1.25, this.pos.z, 0.25) });

    // Potato visuals.
    const hidden = this.grid.hidden(this.pos.x, this.pos.z);
    this.potato.root.visible = this.phase === 'over' || this.camo.t <= 0;
    this.camoObj.visible = this.camo.t > 0;
    this.camoObj.position.set(this.pos.x, 0, this.pos.z);
    if (this.phase !== 'over') {
      this.potato.root.position.set(this.pos.x, 0, this.pos.z);
      this.potato.facing = this.facing;
      this.potato.speed01 = Math.hypot(this.vel.x, this.vel.z) / WALK;
    }
    this.potato.update(dt);

    // The chef.
    if (this.gateT > 0 && playing) {
      this.gateT -= dt;
      if (this.gateT <= 0) { this.level!.open('D:19,7', true); this.ai.rebuild(); this.ai.state = 'patrol'; a.play('stoneDoor', { pos: { x: this.ai.x, y: 1, z: this.ai.z } }); a.play('chefLaugh', { pos: { x: this.ai.x, y: 2, z: this.ai.z } }); ui.toast('A SIDE DOOR GRINDS OPEN. HE IS HERE.', 'bad'); }
    }
    if (playing || this.phase === 'cutscene') {
      this.graceT -= dt;
      const mv = this.ai.update(playing ? dt : 0, { x: this.pos.x, z: this.pos.z, lit, hidden, camo: this.camo.t > 0 || this.graceT > 0 });
      const np = { x: this.ai.x + mv.x * dt, z: this.ai.z + mv.z * dt };
      this.level!.world.resolve(np, this.chef.radius * 0.9, 'chef');
      this.ai.x = np.x; this.ai.z = np.z;
      if (playing && this.ai.state === 'chase' && Math.hypot(this.ai.x - this.pos.x, this.ai.z - this.pos.z) < CATCH) this.lose('CAUGHT.', 'The chef got you.');
      if (playing && this.camo.t <= 0 && Math.hypot(this.ai.x - this.pos.x, this.ai.z - this.pos.z) < CATCH * 0.8) this.lose('CAUGHT.', 'You walked right into him.');
    }
    if (this.phase !== 'over') {
      this.chef.root.position.set(this.ai.x, 0, this.ai.z);
      this.chef.facing = this.ai.facing;
      this.chef.speed01 = Math.min(1, this.ai.speed / 4.6);
      const st = this.ai.state;
      this.chef.pose = st === 'suspicious' ? 'lurk' : this.ai.speed > 0.1 ? 'walk' : 'idle';
      this.chef.setAngry(st === 'chase' ? 0.6 : 0);
    }
    this.chef.update(dt);
    const st = this.ai.state;
    // His head only follows the potato once he actually knows about it. Fog, lens and colour tighten with the danger.
    const gap = Math.hypot(this.ai.x - this.pos.x, this.ai.z - this.pos.z), fx = this.fx!;
    if (this.phase !== 'over') fx.chefWatches = st === 'chase' || st === 'suspicious';
    fx.threat = st === 'chase' ? 1 : st === 'waiting' ? 0.15 : Math.max(0, 1 - gap / 12) * 0.6;
    this.cam.chase = st === 'chase' ? 1 : 0; this.chef.chase = this.cam.chase;
    this.alert.visible = st === 'chase';
    this.ask.visible = st === 'suspicious' || st === 'investigate' || st === 'search';
    ui.hrAware(st === 'chase' ? 'HUNTING YOU' : st === 'search' ? 'SEARCHING' : st === 'suspicious' || st === 'investigate' ? 'SUSPICIOUS' : st === 'waiting' ? 'BEHIND THE DOOR...' : 'UNSEEN', st);

    // Memory marks: once you have seen it up close (or walk out past it) it is yours.
    // Close enough to be remembered: the mark also shows over wall tops and lintels that would hide it from the camera.
    if (this.markSpot) { const far = Math.hypot(this.markSpot.x - this.pos.x, this.markSpot.z - this.pos.z) >= 4.5; this.markDraw.forEach((m) => { m.depthTest = far; }); }
    if (this.markSpot && this.room < 5 && !this.seen[this.room] && Math.hypot(this.markSpot.x - this.pos.x, this.markSpot.z - this.pos.z) < 4.5) this.recordMark();

    // Exit.
    if (playing && Math.hypot(this.exitPt.x - this.pos.x, this.exitPt.z - this.pos.z) < 1.4) {
      if (this.room === 5) this.win();
      else {
        if (this.room < 5 && !this.seen[this.room]) this.recordMark();
        this.phase = 'cutscene';
        a.play('success'); a.music?.stop();
        ui.prompt(null); ui.hideExamine();
        ui.fade(true);
        void this.tw.wait(0.6).then(() => { this.loadRoom(this.room + 1); ui.fade(false); });
      }
    }

    // Sound of danger: heartbeat, breathing, whispers in the dark.
    const dch = Math.hypot(this.ai.x - this.pos.x, this.ai.z - this.pos.z);
    if (this.phase === 'play' || this.phase === 'confirm' || this.phase === 'code') {
      this.heartT -= dt;
      if (dch < 10 && this.heartT <= 0) { this.heartT = 0.28 + (dch / 10) * 0.8; a.play('heartbeat', { vol: 1.3 - dch / 10 }); }
      this.breathT -= dt;
      if (dch < 11 && this.breathT <= 0 && st !== 'waiting') { this.breathT = 2.2 + Math.random(); a.play('chefBreath', { pos: { x: this.ai.x, y: 2.6, z: this.ai.z } }); }
      this.whisperT -= dt;
      if (this.whisperT <= 0) { this.whisperT = 7 + Math.random() * 8; if (this.room === 2 || this.room === 5) a.play('whisper', { pos: { x: this.pos.x + (Math.random() - 0.5) * 12, y: 2, z: this.pos.z + (Math.random() - 0.5) * 12 } }); }
      if (a.music && st === 'chase') a.music.intensity = damp(a.music.intensity, 1, 3, dt);
    }

    this.syncItems();
    this.cam.target.set(this.pos.x, 0.5, this.pos.z + 0.5);
    this.cam.update(dt);
    this.level!.update(dt, this.pos);
    this.particles.update(dt);
    a.setListener({ x: this.pos.x, y: 0, z: this.pos.z });
  }

  private pending: It | null = null;
  private confirmYes() {
    const it = this.pending; this.pending = null;
    this.ctx.ui.hideConfirm(); this.phase = 'play';
    if (it?.act && !it.used) { it.used = true; it.act(); }
  }
  private confirmNo() { this.pending = null; this.ctx.ui.hideConfirm(); this.phase = 'play'; }

  private recordMark() {
    this.seen[this.room] = true;
    this.ctx.audio.play('magic');
    this.ctx.ui.toast(`MARK REMEMBERED: ${SYM_NAME[this.marks[this.room]]} (CHAMBER ${this.room + 1})`, 'magic');
  }

  private throwPlate() {
    const a = this.ctx.audio, ui = this.ctx.ui;
    this.plate.used = true;
    // Fly up to 8 m along the facing, stopping at the first wall.
    const dx = Math.sin(this.facing), dz = Math.cos(this.facing);
    let land = { x: this.pos.x, z: this.pos.z };
    for (let s = 0.5; s <= 8; s += 0.25) {
      const x = this.pos.x + dx * s, z = this.pos.z + dz * s;
      if (this.level!.world.overlaps(x, z, 0.15, 'potato')) break;
      land = { x, z };
    }
    const plate = mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.04, 14), mat(0xe8e2d0, { rough: 0.4 }));
    this.scene.add(plate);
    const from = { x: this.pos.x, z: this.pos.z };
    a.play('whoosh', { pos: { x: from.x, y: 1, z: from.z } });
    void this.tw.to(0.55, (k) => { plate.position.set(from.x + (land.x - from.x) * k, 0.9 + Math.sin(k * Math.PI) * 1.6, from.z + (land.z - from.z) * k); plate.rotation.z = k * 12; })
      .then(() => {
        this.scene.remove(plate); plate.geometry.dispose();
        this.fx!.shards.shatter('plate', land.x, 0.12, land.z, { x: dx * 1.6, y: 1.4, z: dz * 1.6 }, 1, 0); this.fx!.burst(land.x, land.z, 0.9);
        a.play('clang', { pos: { x: land.x, y: 0.3, z: land.z } }); a.play('bonk', { pos: { x: land.x, y: 0.3, z: land.z } });
        this.particles.emit({ x: land.x, y: 0.3, z: land.z, count: 14, color: 0xe8e2d0, size: [0.08, 0.16], life: [0.4, 0.8], speed: [1.5, 3], spread: 1, gravity: 7 });
        this.noise(land.x, land.z, 28);
        ui.toast('CRASH! THAT SHOULD GET HIS ATTENTION...', 'hint');
      });
  }

  dispose() {
    this.tw.clear();
    this.loops.forEach((l) => l.stop(0.2));
    this.candleLoop?.stop(0.2);
    this.particles.clear();
    this.ctx.audio.startAmbience(null);
    this.ctx.audio.music?.stop();
    this.ctx.ui.showHud(null);
    this.ctx.ui.hideCode();
    this.level?.dispose();
    disposeTree(this.scene);
  }
}

