import * as THREE from 'three';
import type { IPuzzle, Interactable, PuzzleEnv } from './Puzzle';
import { prop, riddleStone, floatingSymbol, bobSprites, burnUp } from './common';
import { mat, box, cyl, mesh, symbolPlaque, glow } from '../levels/Kit';
import { FX, type Emitter } from '../systems/Particles';
import { ease } from '../utils/tween';
import type { LoopHandle } from '../audio/AudioManager';

// Room 3 — Trial by Fire. Step onto the hearth, watch the heat gauge, and stop the fire ONCE.
// Too early = still raw, too late = burnt, in the golden zone = perfectly roasted (melts the heat seal).

export const ROAST = { duration: 3.3, zoneA: 0.62, zoneB: 0.77 };

export class RoastPuzzle implements IPuzzle {
  interactables: Interactable[] = [];
  private sprites: THREE.Object3D[] = [];
  private seal!: THREE.Mesh;
  private sealGlow!: THREE.Mesh;
  private hearthFire!: Emitter;
  private emitters: Emitter[] = [];
  private loops: LoopHandle[] = [];
  private riser: LoopHandle | null = null;
  private t = 0;
  private roasting = false;
  private heat = 0;
  private stopResolve: ((v: number) => void) | null = null;

  build(env: PuzzleEnv) {
    const cz = env.room.cz, g = env.room.group;
    const stone = mat(0x4b4960), dark = mat(0x2a2938), iron = mat(0x2b2b33, { metal: 0.6, rough: 0.4 });
    this.interactables.push(riddleStone(env));

    // Roasting hearth in the middle with a hood above.
    const hearth = box(2.4, 0.4, 2.4, stone); hearth.position.set(0, 0.2, cz - 3); g.add(hearth);
    const coals = mesh(new THREE.BoxGeometry(2, 0.05, 2), mat(0xff5a1f, { emissive: 0xff3a0a, ei: 1.2 })); coals.position.set(0, 0.42, cz - 3); g.add(coals);
    for (let i = -4; i <= 4; i++) { const b = box(2.2, 0.04, 0.05, iron); b.position.set(0, 0.47, cz - 3 + i * 0.24); g.add(b); }
    const hood = mesh(new THREE.ConeGeometry(1.5, 1.4, 4), dark); hood.rotation.y = Math.PI / 4; hood.position.set(0, 4.2, cz - 3.2); g.add(hood);
    const flue = box(0.7, 2, 0.7, dark); flue.position.set(0, 5.6, cz - 3.2); g.add(flue);
    this.hearthFire = env.particles.emitter(0, 0.5, cz - 3, 10, (e) => ({ ...FX.flame(e.x, e.y, e.z, 0.7), jitter: 0.9 }));
    this.emitters.push(this.hearthFire);
    this.sprites.push(floatingSymbol(env, 'flame', -1.9, 2.6, cz - 3));

    // Heat seal on the exit portcullis (rises with the bars when the gate opens).
    const bars = env.room.exit.bars;
    this.seal = symbolPlaque('flame', 1.3);
    this.seal.position.set(0, 2, 0.15);
    (this.seal.material as THREE.MeshStandardMaterial).color.setHex(0x8fb4ff);
    this.sealGlow = new THREE.Mesh(new THREE.CircleGeometry(0.75, 20), glow(0x5aa0ff, 0.25));
    this.sealGlow.position.set(0, 2, 0.12);
    bars.add(this.sealGlow, this.seal);

    // Side ovens, firewood, embers.
    for (const s of [-1, 1]) {
      const x = s * 7.6;
      const dome = mesh(new THREE.SphereGeometry(1.6, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), stone); dome.position.set(x, 0, cz - 4.6); g.add(dome);
      const mouth = mesh(new THREE.CircleGeometry(0.7, 12, 0, Math.PI), mat(0xff6a1f, { emissive: 0xff4a0a, ei: 1.5 }));
      mouth.position.set(x - s * 0.1, 0.02, cz - 3.05); g.add(mouth);
      env.world.circle(x, cz - 4.6, 1.6);
      this.emitters.push(env.particles.emitter(x, 0.4, cz - 3.3, 8, (e) => ({ ...FX.flame(e.x, e.y, e.z, 0.6), jitter: 0.5 })));
      this.emitters.push(env.particles.emitter(x, 2, cz - 4.6, 1.5, (e) => FX.smoke(e.x, e.y, e.z)));
      for (let k = 0; k < 5; k++) {
        const log = cyl(0.16, 0.16, 1.4, mat(0x5a3a22), 7); log.rotation.z = Math.PI / 2; log.rotation.y = s * 0.2;
        log.position.set(x - s * 0.2, 0.16 + Math.floor(k / 3) * 0.3, cz + 3.5 + (k % 3) * 0.34 - (k > 2 ? 0.17 : 0)); g.add(log);
      }
      env.world.rect(x - s * 0.2, cz + 3.9, 1.5, 1.2);
    }
    this.emitters.push(env.particles.emitter(0, 0.3, cz, 4, (e) => FX.ember(e.x + (Math.random() - 0.5) * 16, e.y, e.z + (Math.random() - 0.5) * 12)));
    prop(env, 'barrel_large', 8.3, 6.3);
    prop(env, 'box_large', -8.5, 6.2);

    this.interactables.push(
      { id: 'hearth', label: 'ROASTING HEARTH', x: 0, z: cz - 1.4, r: 1.5, sym: 'flame', verb: 'START ROASTING', confirm: 'Begin roasting? You can stop the heat only ONCE.', examine: 'A roasting hearth. Step on and the heat rises. Press ENTER once when the needle is in the GOLDEN zone. Too early: raw. Too late: ash.' },
      { id: 'seal', label: 'HEAT SEAL', x: 0, z: cz - 6.6, r: 1.4, sym: 'flame', examine: 'A frosty heat rune seals the gate. It will only melt at the touch of a perfectly roasted potato.' },
    );
    env.room.accent = { x: 0, y: 2.5, z: cz - 3, color: 0xff6a2c, i: 16 };
  }

  enter(env: PuzzleEnv) {
    const cz = env.room.cz;
    this.loops = [env.audio.loop('fire', { x: 0, y: 0.5, z: cz - 3 }, 0.7), env.audio.loop('fire', { x: -7.6, y: 0.5, z: cz - 4 }, 0.5), env.audio.loop('fire', { x: 7.6, y: 0.5, z: cz - 4 }, 0.5)]
      .filter((l): l is LoopHandle => !!l);
  }

  leave() {
    this.loops.forEach((l) => l.stop(1));
    this.riser?.stop();
    this.emitters.forEach((e) => (e.rate *= 0.3));
  }

  update(dt: number, env: PuzzleEnv) {
    this.t += dt;
    bobSprites(this.sprites, this.t);
    this.sealGlow.scale.setScalar(1 + Math.sin(this.t * 3) * 0.06);
    if (!this.roasting) return;
    this.heat = Math.min(1, this.heat + dt / ROAST.duration);
    const h = this.heat;
    env.potato.setRoast(h);
    env.ui.setGauge(h);
    this.hearthFire.rate = 10 + h * 70;
    this.riser?.setRate(h);
    env.potato.setExpression(h > ROAST.zoneB ? 'scared' : h > ROAST.zoneA ? 'happy' : 'determined');
    if (h > 0.5 && Math.random() < dt * 8) env.particles.emit(FX.smoke(env.potato.position.x, 1.3, env.potato.position.z, h > ROAST.zoneB ? 0x222026 : 0x6a6070));
    if (env.input.hitAny('Enter', 'Space', 'KeyE') || h >= 1) {
      env.input.consume('Enter'); env.input.consume('Space'); env.input.consume('KeyE');
      this.roasting = false;
      this.stopResolve?.(h);
    }
  }

  async commit(_it: Interactable, env: PuzzleEnv) {
    const cz = env.room.cz;
    const p = env.potato;
    await env.moveTo(0, cz - 1.8);
    await env.tw.to(0.35, (k) => { p.position.z = cz - 1.8 - k * 1.2; p.hop = Math.sin(k * Math.PI) * 0.7 + k * 0.45; });
    p.faceTowards(0, cz + 3, true);
    env.focus(0, cz - 3, 7.5);
    p.setExpression('determined');
    env.ui.showGauge(ROAST.zoneA, ROAST.zoneB);
    env.ui.toast('PRESS ENTER IN THE GOLDEN ZONE!', 'hint');
    this.riser = env.audio.loop('riser', { x: 0, y: 1, z: cz - 3 }, 0.6);
    await env.wait(0.5);
    this.heat = 0;
    this.roasting = true;
    const h = await new Promise<number>((res) => (this.stopResolve = res));
    this.riser?.stop(0.3);
    this.hearthFire.rate = 10;
    env.ui.gaugeResult(h >= ROAST.zoneA && h <= ROAST.zoneB);
    await env.wait(0.5);
    env.ui.hideGauge();

    if (h >= ROAST.zoneA && h <= ROAST.zoneB) {
      p.setState('roasted', 0.2);
      env.audio.play('sizzle', { pos: { x: 0, y: 1, z: cz - 3 } });
      env.audio.play('magic', { pos: { x: 0, y: 1, z: cz - 3 } });
      env.particles.emit(FX.sparkle(0, 1.2, cz - 3, [0xffd485, 0xff9a3c, 0xffffff], 50));
      p.setExpression('happy');
      await env.wait(0.5);
      // The heat seal melts.
      env.focus(0, cz - 6, 9);
      env.audio.play('sizzle', { pos: { x: 0, y: 2, z: cz - 8 } });
      env.particles.emit({ x: 0, y: 2, z: cz - 7.8, count: 40, color: [0x8fb4ff, 0xffffff], size: [0.15, 0.3], life: [0.5, 1.1], speed: [1, 3], spread: 1, gravity: 3, additive: true });
      await env.tw.to(0.6, (k) => { this.seal.scale.setScalar(1 - k); this.sealGlow.scale.setScalar(1 - k); }, ease.in);
      this.seal.visible = this.sealGlow.visible = false;
      await env.tw.to(0.3, (k) => (p.hop = 0.45 * (1 - k)));
      await env.succeed('PERFECTLY ROASTED!');
      return;
    }
    if (h < ROAST.zoneA) {
      env.audio.play('wrong');
      p.setExpression('sad');
      p.pose = 'fear';
      env.particles.emit({ x: 0, y: 2, z: cz - 7.8, count: 20, color: 0x8fb4ff, size: [0.2, 0.3], life: [0.6, 1], speed: [1, 2], spread: 1, additive: true });
      env.ui.toast('THE SEAL STAYS FROZEN...', 'bad');
      await env.wait(1);
      env.fail('raw', 'STILL RAW. ONE ROAST, ONE CHANCE.');
      return;
    }
    await burnUp(env, 'BURNT TO A CRISP.');
  }
}
