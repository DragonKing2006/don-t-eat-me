import * as THREE from 'three';
import type { GameMode, ModeCtx } from './Mode';
import { CameraController } from '../systems/CameraController';
import { Particles, FX } from '../systems/Particles';
import { Tweens, damp } from '../utils/tween';
import { Potato } from '../characters/Potato';
import { Chef } from '../characters/Chef';
import { disposeTree } from '../core/Assets';
import { GridLevel } from '../levels/GridLevel';
import { glow, mesh } from '../levels/Kit';
import { TrapAbility } from '../abilities/Abilities';
import { Grid } from '../shared/grid.ts';
import { ONLINE_MAPS } from '../shared/maps.ts';
import * as R from '../shared/rules.ts';
import type { ServerMsg, Role } from '../shared/rules.ts';
import type { Net } from '../net/Net';

// POTATO HUNT — real online play. The server decides everything that matters (roles, the key,
// captures, escapes, scores); this mode predicts the local player's movement with the same collision
// code, interpolates everyone else, and turns server events into animation, sound and HUD.

type RoundMsg = Extract<ServerMsg, { t: 'round' }>;
type SnapMsg = Extract<ServerMsg, { t: 'snap' }>;
interface Sample { t: number; x: number; z: number; f: number; fl: number }
interface Avatar {
  id: string; slot: number; role: Role; root: THREE.Object3D; potato: Potato | null; chef: Chef | null;
  ring: THREE.Mesh; label: THREE.Sprite; buf: Sample[]; fl: number; gone: boolean; px: number; pz: number; smokeT: number;
}

const THEME: Record<string, string> = { prison: 'prison', kitchen: 'kitchen', crypt: 'crypt' };
const AMBIENCE: Record<string, 'dungeon' | 'kitchen' | 'final'> = { prison: 'dungeon', kitchen: 'kitchen', crypt: 'final' };
const OUT_LINES = ['WAS MASHED!', 'GOT FRIED!', 'IS NOW SOUP!', 'WAS BAKED TO PERFECTION!', 'WAS SERVED WITH GRAVY!', 'WENT INTO THE STEW!'];
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

function nameTag(text: string, color: number) {
  const c = document.createElement('canvas'); c.width = 160; c.height = 64;
  const g = c.getContext('2d')!;
  g.font = '700 34px Cinzel, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(10,10,18,.9)'; g.strokeText(text, 80, 34);
  g.fillStyle = hex(color); g.fillText(text, 80, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
  s.scale.set(1.5, 0.6, 1); s.renderOrder = 10;
  return s;
}

export class OnlineMode implements GameMode {
  readonly scene = new THREE.Scene();
  readonly cam: CameraController;
  private particles = new Particles();
  private tw = new Tweens();
  private level: GridLevel | null = null;
  private grid: Grid | null = null;
  private avatars = new Map<string, Avatar>();
  private key: Potato;
  private keyGlow: THREE.Mesh;
  private trap: TrapAbility | null = null;
  private wardRing: THREE.Mesh | null = null;
  private round!: RoundMsg;
  private snap: SnapMsg | null = null;
  private me: string;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private facing = 0;
  private sendT = 0;
  private dashLocal = 0;
  private stepAcc = 0;
  private alive = true;
  private ended = false;
  private spectate = 0;
  private compass: { x: number; z: number; until: number } | null = null;
  private heartT = 0;
  private startAt = 0;
  private lastSec = -1;
  private t = 0;
  get fx() { return this.level?.fx; }
  slots: Record<string, number> = {};

  constructor(private ctx: ModeCtx, private net: Net, first: RoundMsg) {
    this.me = net.id;
    this.cam = new CameraController(innerWidth / innerHeight);
    this.cam.shakeEnabled = ctx.settings.data.shake;
    this.cam.height = 11; this.cam.back = 8.5; this.cam.rate = 7;
    this.scene.add(this.particles.group);
    // The one Mini Potato: a tiny golden potato with a face, a halo and sparkles.
    this.key = new Potato('raw');
    this.key.setState('golden', 0); this.key.setExpression('happy');
    this.key.root.scale.setScalar(0.5);
    this.keyGlow = mesh(new THREE.SphereGeometry(0.9, 16, 12), glow(0xffd485, 0.18), false);
    this.key.root.add(this.keyGlow);
    this.key.root.visible = false;
    this.scene.add(this.key.root);
    ctx.ui.showHud('online');
    this.startRound(first);
  }

  // ---------- rounds ----------
  private startRound(m: RoundMsg) {
    this.round = m; this.slots = m.slots; this.snap = null; this.ended = false; this.endToken++;
    this.alive = true; this.compass = null; this.spectate = 0; this.dashLocal = 0; this.lastSec = -1; this.dashUsed = false;
    for (const a of this.avatars.values()) this.scene.remove(a.root);
    this.avatars.clear();
    this.level?.dispose();
    if (this.trap?.trap) this.scene.remove(this.trap.trap.group);
    this.trap = new TrapAbility();
    this.particles.clear();
    const def = ONLINE_MAPS.find((d) => d.id === m.map)!;
    this.grid = new Grid(def.rows);
    this.level = new GridLevel(this.scene, this.grid, THEME[m.map], this.ctx.assets, this.particles, this.ctx.audio, true);
    const ex = this.level.exit;
    this.level.world.circle(ex.ix, ex.iz, R.WARD_R, { potato: false, chef: true });   // same ward as the server
    this.wardRing = mesh(new THREE.RingGeometry(R.WARD_R - 0.12, R.WARD_R, 48), glow(0x45cfe5, 0.6), false);
    this.wardRing.rotation.x = -Math.PI / 2; this.wardRing.position.set(ex.ix, 0.08, ex.iz);
    this.level.group.add(this.wardRing);
    const camp = mesh(new THREE.RingGeometry(R.CAMP_R - 0.06, R.CAMP_R, 64), glow(0x45cfe5, 0.14), false);
    camp.rotation.x = -Math.PI / 2; camp.position.set(ex.ix, 0.075, ex.iz);
    this.level.group.add(camp);
    const grid = this.grid, fx = this.level.fx;
    fx.hiddenAt = (x, z) => grid.hidden(x, z);
    // The ward crackles across the gate while it burns the chef.
    fx.bolts.arc(new THREE.Vector3(ex.ix - 1.6, 0.3, ex.iz), new THREE.Vector3(ex.ix + 1.6, 0.4, ex.iz), 0.5, { color: 0xff8a4a, width: 0.03, light: 6 }, () => !!this.snap?.ward);
    for (const [id, role] of Object.entries(m.roles)) this.addAvatar(id, role, m.slots[id], m.spawns[id]);
    const [x, z] = m.spawns[this.me] ?? [0, 0];
    this.pos.set(x, 0, z); this.vel.set(0, 0, 0);
    this.cam.target.set(x, 0.5, z); this.cam.snap();
    this.startAt = this.t + m.countdown;
    this.ctx.ui.show(null);
    this.ctx.audio.startAmbience(AMBIENCE[m.map]);
    this.ctx.audio.music?.start('game');
    if (this.ctx.audio.music) this.ctx.audio.music.intensity = 0.2;
    const role = m.roles[this.me];
    this.ctx.ui.olRound(m.round, m.total, def.name, m.time);
    this.ctx.ui.olRole(role === 'chef' ? 'THE CHEF' : R.VARIANT_NAME[role], role, `P${(m.slots[this.me] ?? 0) + 1}`, R.SLOT_COLOR[m.slots[this.me] ?? 0]);
    this.ctx.ui.olAbility(role === 'chef' ? 'TRAP' : 'DASH', 1);
    this.ctx.ui.olKey(role === 'chef' ? 'MINI POTATO: SOMEWHERE OUT THERE' : 'MINI POTATO: NOT FOUND', 'none');
    this.ctx.ui.olExit(false);
    this.ctx.ui.olScores(m.scores, this.me);
    this.ctx.ui.olSpectate(null);
    this.ctx.ui.banner(`ROUND ${m.round} · ${def.name}`, 'sub');
    this.ctx.ui.toast(role === 'chef' ? 'YOU ARE THE CHEF. CATCH EVERY POTATO. SPACE: ONE TRAP.' : 'FIND THE MINI POTATO. ONE OF YOU ESCAPES. SPACE: ONE DASH.', 'hint');
  }

  private addAvatar(id: string, role: Role, slot: number, at: [number, number]) {
    const root = new THREE.Group();
    let potato: Potato | null = null, chef: Chef | null = null;
    if (role === 'chef') { chef = new Chef(); root.add(chef.root); chef.onStep = () => this.ctx.audio.play('chefStep', { pos: { x: root.position.x, y: 0.5, z: root.position.z }, vol: id === this.me ? 0.5 : 1 }); }
    else { potato = new Potato(role); potato.setExpression('determined'); root.add(potato.root); }
    const color = R.SLOT_COLOR[slot] ?? 0xffffff;
    const ring = mesh(new THREE.RingGeometry(role === 'chef' ? 0.95 : 0.55, role === 'chef' ? 1.1 : 0.66, 32), glow(color, 0.75), false);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.08;
    const label = nameTag(id === this.me ? 'YOU' : `P${slot + 1}`, color);
    label.position.y = role === 'chef' ? 3.6 : 2.45;
    root.add(ring, label);
    root.position.set(at[0], 0, at[1]);
    this.scene.add(root);
    this.level!.fx.track(potato ?? chef!, chef ? 'chef' : 'potato');
    this.avatars.set(id, { id, slot, role, root, potato, chef, ring, label, buf: [], fl: 0, gone: false, px: at[0], pz: at[1], smokeT: 0 });
  }

  // ---------- network ----------
  onMsg(m: ServerMsg) {
    const ui = this.ctx.ui, a = this.ctx.audio;
    switch (m.t) {
      case 'round': return this.startRound(m);
      case 'correct': this.pos.set(m.x, 0, m.z); this.vel.set(0, 0, 0); return;
      case 'snap': {
        this.snap = m;
        const now = this.t;
        for (const [id, x, z, f, fl] of m.p) {
          const av = this.avatars.get(id);
          if (!av) continue;
          av.fl = fl;
          if (id !== this.me) { av.buf.push({ t: now, x, z, f, fl }); if (av.buf.length > 30) av.buf.shift(); }
        }
        // Potatoes not in this snapshot are hidden from us (chef view) or out of the round.
        const seen = new Set(m.p.map((e) => e[0]));
        for (const av of this.avatars.values()) if (av.id !== this.me && !av.gone) av.root.visible = seen.has(av.id);
        return;
      }
      case 'ev': return this.onEvent(m);
      case 'roundEnd': {
        this.ended = true;
        const w = m.winner ? this.avatars.get(m.winner) : null;
        const youWon = m.winner === this.me;
        if (w?.potato) { w.potato.pose = 'celebrate'; w.potato.setExpression('happy'); this.level?.exitGate?.open(); }
        for (const av of this.avatars.values()) {
          if (av.chef) av.chef.pose = w?.chef ? 'victory' : 'angry';
          if (av.potato && av !== w) av.potato.setExpression('sad');
        }
        if (w?.chef) a.music?.defeat(); else a.music?.roundEnd(true);
        a.play(youWon ? 'squeakHappy' : 'squeakSad');
        ui.olScores(m.scores, this.me);
        const head = !m.winner ? 'ROUND CANCELLED' : w?.chef ? 'DINNER IS SERVED!' : 'NOT ON THE MENU!';
        const who = m.winner ? `${m.winner === this.me ? 'YOU' : `P${(this.slots[m.winner] ?? 0) + 1}`} ${w?.chef ? '(THE CHEF)' : `(${R.VARIANT_NAME[w?.role as R.Variant] ?? 'POTATO'})`}` : '';
        const token = ++this.endToken;
        this.tw.wait(1.6).then(() => {
          if (token !== this.endToken) return;   // a newer round or the final scoreboard came first
          this.ctx.end({
            mode: 'online', win: youWon, headline: head,
            sub: `${m.reason}. ${who ? `ROUND ${m.round} GOES TO ${who}.` : ''} ${m.round < R.ROUNDS ? 'NEXT MAP IN A MOMENT...' : 'FINAL SCORES COMING UP...'}`,
            stats: this.scoreRows(m.scores, m.roundWinners),
          });
        });
        return;
      }
      case 'matchEnd': {
        this.ended = true;
        this.endToken++;
        const youWon = m.winner === this.me;
        const name = m.winner ? (m.winner === this.me ? 'YOU WIN' : `P${(this.slots[m.winner] ?? 0) + 1} WINS`) : 'NO WINNER';
        if (youWon) a.music?.victory();
        this.ctx.end({
          mode: 'online', win: youWon, matchOver: true,
          headline: `${name} THE MATCH!`.replace('NO WINNER THE MATCH!', 'MATCH ABANDONED'),
          sub: (m.early ? 'Players left, so the match ended early. ' : '') + (m.tieBreak ? 'TIED ON ROUND WINS: the tied player who won the most recent round takes it.' : 'Most round wins takes the match. One potato. One winner.'),
          stats: this.scoreRows(m.scores, m.roundWinners, m.winner),
        });
        return;
      }
    }
  }

  private scoreRows(scores: R.Score[], winners: (string | null)[], champ?: string | null): [string, string][] {
    const rows: [string, string][] = [...scores].sort((p, q) => q.wins - p.wins).map((s) => [
      `${s.id === champ ? '★ ' : ''}P${s.slot + 1}${s.id === this.me ? ' (YOU)' : ''}`, `${s.wins} ROUND${s.wins === 1 ? '' : 'S'}`,
    ]);
    rows.push(['ROUND WINNERS', winners.map((w, i) => `R${i + 1}: ${w ? `P${(this.slots[w] ?? 0) + 1}` : '—'}`).join('  ')]);
    return rows;
  }

  private onEvent(m: Extract<ServerMsg, { t: 'ev' }>) {
    const ui = this.ctx.ui, a = this.ctx.audio;
    const av = m.id ? this.avatars.get(m.id) : undefined;
    const who = (id?: string) => (id === this.me ? 'YOU' : `P${(this.slots[id ?? ''] ?? 0) + 1}`);
    const potatoMe = this.round.roles[this.me] !== 'chef';
    switch (m.e) {
      case 'go': ui.banner('RUN!'); a.play('gong'); break;
      case 'dash': if (av) { a.play('dash', { pos: { x: av.root.position.x, y: 1, z: av.root.position.z } }); if (av.potato) av.potato.impulse(0.4); } break;
      case 'key_taken': {
        const mine = m.by === this.me;
        { const k = this.key.root.position; if (this.key.root.visible) this.fx?.zap(new THREE.Vector3(k.x, 3.2, k.z), new THREE.Vector3(k.x, 0.4, k.z), 0xffd485, 12); }
        a.play('magic'); a.play('success');
        ui.olKey(mine ? 'MINI POTATO: YOU HAVE THE KEY!' : 'MINI POTATO: COLLECTED', mine ? 'mine' : 'taken');
        ui.olExit(mine);
        ui.banner(mine ? 'YOU HAVE THE MINI POTATO!' : 'THE MINI POTATO WAS FOUND!', 'sub');
        if (mine) ui.toast('RUN FOR THE EXIT GATE. EVERYONE WANTS IT NOW.', 'magic');
        this.compass = null;
        if (this.ctx.audio.music) this.ctx.audio.music.start('chase');
        break;
      }
      case 'key_dropped':
        a.play('pop', { pos: { x: m.x!, y: 0.5, z: m.z! } }); a.play('magic', { pos: { x: m.x!, y: 0.5, z: m.z! } });
        ui.olKey('MINI POTATO: DROPPED', 'dropped'); ui.olExit(false);
        if (potatoMe) { ui.toast('THE MINI POTATO IS LOOSE! GRAB IT!', 'magic'); this.compass = { x: m.x!, z: m.z!, until: this.t + 30 }; }
        break;
      case 'captured': case 'gone': {
        if (av?.potato) {
          const p = av.root.position;
          if (m.e === 'captured') {
            a.play('capture', { pos: { x: p.x, y: 1, z: p.z } }); a.play('clang', { pos: { x: p.x, y: 1, z: p.z } });
            a.play('chefLaugh', { pos: { x: p.x, y: 2, z: p.z } });
            av.potato.pose = 'held'; av.potato.setExpression('dead');
            this.particles.emit({ x: p.x, y: 0.8, z: p.z, count: 30, color: [0xffd485, 0xffffff, 0xf1d9a0], size: [0.2, 0.45], life: [0.4, 0.9], speed: [2, 4], spread: 1, gravity: 4, additive: true, tex: 'star', spin: 4 });
            for (const c of this.avatars.values()) if (c.chef) c.chef.pose = 'grab';
            this.cam.shake(0.25); this.fx?.impact(p.x, 0.6, p.z, 16); this.fx?.burst(p.x, p.z, 2.2);
          }
          this.tw.wait(0.9).then(() => { av.gone = true; av.root.visible = false; for (const c of this.avatars.values()) if (c.chef && !this.ended) c.chef.pose = 'idle'; });
          const line = OUT_LINES[Math.floor(Math.random() * OUT_LINES.length)];
          ui.toast(m.e === 'captured' ? `${who(m.id)} ${line}` : `${who(m.id)} ${m.text?.toUpperCase()}`, 'bad');
          if (m.id === this.me) {
            this.alive = false;
            ui.banner(m.e === 'captured' ? `YOU ${line}` : 'OUT OF THE ROUND', 'sub');
            a.music?.defeat();
            this.spectate = 0;
          }
        }
        break;
      }
      case 'trap_set': if (this.trap && !this.trap.trap) this.trap.place(m.x!, m.z!, this.scene, a); ui.olAbility('TRAP', 0, true); if (this.chefAv()?.chef) this.chefAv()!.chef!.pose = 'place'; break;
      case 'trap_refused': a.play('error'); ui.banner(m.text ?? 'NO', 'small'); break;
      case 'trapped': {
        if (this.trap && !this.trap.trap) this.trap.place(m.x!, m.z!, this.scene, a);
        this.trap?.check(m.x!, m.z!, a, this.particles);
        ui.toast(`${who(m.id)} STEPPED IN THE TRAP!`, 'bad');
        if (m.id === this.me) { ui.banner('STUCK!', 'sub'); this.cam.shake(0.3); a.play('squeakScared'); }
        break;
      }
      case 'clue':
        if (!potatoMe) break;
        ui.toast(`A GOLDEN GLOW FLICKERS NEAR THE ${m.text}...`, 'magic');
        a.play('magic');
        this.compass = { x: m.x!, z: m.z!, until: this.t + 14 };
        break;
      case 'ward_on':
        a.play('flameBurst', { pos: { x: this.level!.exit.ix, y: 1, z: this.level!.exit.iz } });
        if (!potatoMe) ui.banner('THE EXIT WARD BURNS YOUR TOES!', 'small'); else ui.toast('THE WARD IS SCORCHING THE CHEF!', 'good');
        (this.wardRing!.material as THREE.MeshBasicMaterial).color.setHex(0xff5a1f);
        break;
      case 'ward_off': (this.wardRing!.material as THREE.MeshBasicMaterial).color.setHex(0x45cfe5); break;
    }
  }

  private chefAv() { for (const a of this.avatars.values()) if (a.chef) return a; return null; }

  // ---------- frame ----------
  inputEnabled = true;

  update(dt: number) {
    this.t += dt;
    this.dtLast = dt;
    this.tw.update(dt);
    const ctx = this.ctx, input = ctx.input, ui = ctx.ui, a = ctx.audio;
    const role = this.round.roles[this.me];
    const meAv = this.avatars.get(this.me);
    const playing = this.snap?.ph === 'play' && !this.ended;
    const myFl = meAv?.fl ?? 0;

    // Countdown banner.
    const left = Math.ceil(this.startAt - this.t);
    if (!playing && !this.ended && left > 0 && left !== this.lastSec && left <= 3) { this.lastSec = left; ui.banner(String(left)); a.play('tick'); }

    // Local movement (prediction with the same collision world as the server).
    if (meAv && this.alive) {
      let tx = 0, tz = 0;
      if (playing && this.inputEnabled && !(myFl & R.F_STUN)) {
        const ax = input.axis('KeyW', 'KeyS', 'KeyA', 'KeyD'), ar = input.axis('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight');
        let mx = ax.x + ar.x, mz = ax.z + ar.z;
        const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
        const sp = role === 'chef' ? this.round.chefSpeed * (this.snap?.ward ? R.CAMP_SLOW : 1) : R.P_SPEED * (this.dashLocal > 0 ? R.DASH_BOOST : 1);
        if (this.dashLocal > 0 && l < 0.1) { mx = Math.sin(this.facing); mz = Math.cos(this.facing); }
        tx = mx * sp; tz = mz * sp;
        if (input.hit('Space')) {
          if (role === 'chef') this.net.send({ t: 'trap' });
          else if ((meAv.potato && !this.dashUsed)) { this.dashUsed = true; this.dashLocal = R.DASH_TIME; this.net.send({ t: 'dash' }); ui.olAbility('DASH', 0, true); }
          else { a.play('error'); ui.olAbility('DASH', 0, true); }
        }
      }
      this.dashLocal = Math.max(0, this.dashLocal - dt);
      this.vel.x = damp(this.vel.x, tx, 14, dt); this.vel.z = damp(this.vel.z, tz, 14, dt);
      const np = { x: this.pos.x + this.vel.x * dt, z: this.pos.z + this.vel.z * dt };
      this.level!.world.resolve(np, role === 'chef' ? R.C_RADIUS : R.P_RADIUS, role === 'chef' ? 'chef' : 'potato');
      const moved = Math.hypot(np.x - this.pos.x, np.z - this.pos.z);
      this.pos.x = np.x; this.pos.z = np.z;
      const spd = Math.hypot(this.vel.x, this.vel.z);
      if (spd > 0.3) this.facing = Math.atan2(this.vel.x, this.vel.z);
      meAv.root.position.set(this.pos.x, 0, this.pos.z);
      this.animate(meAv, spd, this.facing, myFl);
      this.stepAcc += moved;
      if (role !== 'chef' && this.stepAcc > 0.7) { this.stepAcc = 0; a.play('step', { pos: { x: this.pos.x, y: 0.2, z: this.pos.z } }); this.particles.emit(FX.dust(this.pos.x, 0.1, this.pos.z, 2)); }
      this.sendT -= dt;
      if (playing && this.sendT <= 0) { this.sendT = 1 / R.SEND_HZ; this.net.send({ t: 'pos', x: this.pos.x, z: this.pos.z, f: this.facing }); }
      if (this.dashLocal > 0) this.particles.emit({ x: this.pos.x, y: 0.6, z: this.pos.z, count: 3, color: [0xffd485, 0x45cfe5, 0xffffff], size: [0.25, 0.5], life: [0.2, 0.45], speed: [0.1, 0.5], spread: 1, additive: true, tex: 'spark', spin: 4 });
    }

    // Everyone else: render 120 ms in the past, between two snapshots.
    const rt = this.t - 0.12;
    for (const av of this.avatars.values()) {
      if (av.id === this.me || av.gone || !av.buf.length) continue;
      let s0 = av.buf[0], s1 = av.buf[av.buf.length - 1];
      for (let i = av.buf.length - 1; i > 0; i--) if (av.buf[i - 1].t <= rt) { s0 = av.buf[i - 1]; s1 = av.buf[i]; break; }
      const k = s1.t > s0.t ? Math.min(1, Math.max(0, (rt - s0.t) / (s1.t - s0.t))) : 1;
      const x = s0.x + (s1.x - s0.x) * k, z = s0.z + (s1.z - s0.z) * k;
      const spd = Math.hypot(x - av.px, z - av.pz) / Math.max(dt, 1e-3);
      av.px = x; av.pz = z;
      av.root.position.set(x, 0, z);
      this.animate(av, spd, s1.f, av.fl);
      if (av.fl & R.F_DASH) this.particles.emit({ x, y: 0.6, z, count: 2, color: [0xffd485, 0x45cfe5], size: [0.25, 0.5], life: [0.2, 0.4], speed: [0.1, 0.5], spread: 1, additive: true, tex: 'spark', spin: 4 });
    }

    // The Mini Potato.
    const kv = this.snap?.key;
    let keyHolder: Avatar | null = null;
    for (const av of this.avatars.values()) if (!av.gone && av.root.visible && av.fl & R.F_KEY) keyHolder = av;
    if (kv?.mine && meAv) keyHolder = meAv;
    if (keyHolder) {
      this.key.root.visible = true;
      const h = keyHolder.role === 'chef' ? 3.2 : 1.55;
      this.key.root.position.set(keyHolder.root.position.x, h + Math.sin(this.t * 6) * 0.05, keyHolder.root.position.z);
    } else if (kv && kv.x !== undefined && kv.s !== 'carried') {
      this.key.root.visible = true;
      this.key.root.position.set(kv.x, 0.35 + Math.sin(this.t * 2.4) * 0.12, kv.z!);
      if (Math.random() < dt * 8) this.particles.emit(FX.sparkle(kv.x, 0.8, kv.z!, [0xffd485, 0xffffff], 2));
    } else this.key.root.visible = false;
    this.key.root.rotation.y += dt * 1.6;
    this.key.update(dt);
    (this.keyGlow.material as THREE.MeshBasicMaterial).opacity = 0.14 + Math.sin(this.t * 4) * 0.06;

    // Camera: follow yourself, or a living player while spectating.
    let focus = this.pos;
    if (!this.alive) {
      const living = [...this.avatars.values()].filter((v) => !v.gone && v.root.visible && v.id !== this.me);
      if (input.hitAny('ArrowRight', 'KeyD', 'Tab', 'KeyE')) this.spectate++;
      if (input.hitAny('ArrowLeft', 'KeyA', 'KeyQ')) this.spectate--;
      const tgt = living.length ? living[((this.spectate % living.length) + living.length) % living.length] : null;
      if (tgt) { focus = tgt.root.position; ui.olSpectate(`SPECTATING ${tgt.role === 'chef' ? 'THE CHEF' : `P${tgt.slot + 1}`} · ← → TO SWITCH`); }
    }
    this.cam.target.set(focus.x, 0.5, focus.z + 0.5);
    this.cam.update(dt);
    this.level?.update(dt, focus);
    this.particles.update(dt);
    a.setListener({ x: focus.x, y: 0, z: focus.z });

    // HUD.
    if (this.snap) {
      ui.olTime(this.snap.time);
      ui.olAlive(this.snap.alive, this.snap.total);
      if (this.snap.trap && this.trap && !this.trap.trap) this.trap.place(this.snap.trap[0], this.snap.trap[1], this.scene, a);
      if (!this.snap.trap && this.trap?.trap) this.trap.trap.group.visible = false;
      else if (this.trap?.trap) this.trap.trap.group.visible = true;
    }
    ui.olNet(this.net.status, this.net.rtt);
    ui.olHidden(!!this.grid && role !== 'chef' && this.alive && this.grid.hidden(this.pos.x, this.pos.z));
    if (this.compass && this.t < this.compass.until && role !== 'chef') ui.olCompass(Math.atan2(this.compass.x - focus.x, -(this.compass.z - focus.z)));
    else { ui.olCompass(null); this.compass = null; }

    // Danger: heartbeat and a scared face when the chef is near (potatoes only).
    const chef = this.chefAv();
    this.cam.chase = 0;
    if (chef && role !== 'chef' && this.alive && playing && chef.root.visible) {
      const d = chef.root.position.distanceTo(this.pos);
      this.cam.chase = Math.max(0, 1 - d / 8);
      if (meAv?.potato) meAv.potato.setExpression(d < 5 ? 'scared' : 'determined');
      this.heartT -= dt;
      if (d < 7 && this.heartT <= 0) { this.heartT = 0.3 + d / 7 * 0.6; a.play('heartbeat', { vol: 1.3 - d / 7 }); }
      if (a.music) a.music.intensity = damp(a.music.intensity, d < 8 ? 1 : 0.3, 2, dt);
    }
  }
  private dashUsed = false;
  private endToken = 0;

  private animate(av: Avatar, speed: number, facing: number, fl: number) {
    if (av.chef) {
      av.chef.facing = facing;
      if (!this.ended && !['grab', 'place'].includes(av.chef.pose)) { av.chef.speed01 = Math.min(1, speed / 5); av.chef.pose = speed > 0.4 ? 'walk' : 'idle'; }
      else if (av.chef.pose === 'place' && speed > 0.6) av.chef.pose = 'walk';
      av.chef.update(this.dtLast);
      return;
    }
    const p = av.potato!;
    p.facing = facing;
    p.speed01 = Math.min(1, speed / R.P_SPEED);
    if (!this.ended && p.pose !== 'held') {
      if (fl & R.F_STUN) p.pose = 'stuck';
      else if (fl & R.F_DASH) p.pose = 'dash';
      else if (fl & R.F_KEY || (av.id === this.me && this.snap?.key.mine)) p.pose = 'carry';
      else if (['stuck', 'dash', 'carry'].includes(p.pose)) p.pose = 'idle';
    }
    p.update(this.dtLast);
    av.ring.visible = !(fl & R.F_AWAY);
    if (av.role === 'burnt') { av.smokeT -= this.dtLast; if (av.smokeT <= 0) { av.smokeT = 0.35; this.particles.emit(FX.smoke(av.root.position.x, 1.3, av.root.position.z, 0x2a2a30)); } }
  }
  private dtLast = 1 / 60;

  dispose() {
    this.tw.clear();
    this.particles.clear();
    this.ctx.audio.startAmbience(null);
    this.ctx.ui.showHud(null);
    this.level?.dispose();
    disposeTree(this.scene);
  }
}
