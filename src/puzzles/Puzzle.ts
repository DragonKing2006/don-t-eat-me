import type * as THREE from 'three';
import type { Sym } from '../levels/Kit';
import type { Room } from '../levels/RoomBuilder';
import type { Assets } from '../core/Assets';
import type { CollisionWorld } from '../systems/Collision';
import type { Particles } from '../systems/Particles';
import type { AudioManager } from '../audio/AudioManager';
import type { Potato } from '../characters/Potato';
import type { Chef } from '../characters/Chef';
import type { CameraController } from '../systems/CameraController';
import type { Input } from '../core/Input';
import type { Tweens } from '../utils/tween';
import type { SceneFX } from '../graphics/SceneFX';
import type { UI } from '../ui/UI';

// Something the potato can stand next to. Examining is always free;
// `verb` marks it as a choice that spends the room's ONE irreversible action.
export interface Interactable {
  id: string;
  label: string;
  x: number; z: number; r: number;
  examine: string;
  verb?: string;
  confirm?: string;
  sym?: Sym;
  inside?: (x: number, z: number) => boolean;
}

export type FailKind = 'burn' | 'mash' | 'chop' | 'poison' | 'boil' | 'raw' | 'uneven' | 'chef' | 'timeout';

// What a puzzle may use. Implemented by EscapeMode.
export interface PuzzleEnv {
  room: Room;
  scene: THREE.Scene;
  assets: Assets;
  world: CollisionWorld;
  particles: Particles;
  audio: AudioManager;
  potato: Potato;
  chef: Chef;
  cam: CameraController;
  input: Input;
  tw: Tweens;
  ui: UI;
  readonly fx: SceneFX;      // visual effects only
  wait(sec: number): Promise<void>;
  moveTo(x: number, z: number, speed?: number): Promise<void>;
  focus(x: number, z: number, height?: number): void;
  unfocus(): void;
  succeed(toast: string): Promise<void>;
  fail(kind: FailKind, message: string): void;
  chefCapture(message: string, fromNorth?: boolean): Promise<void>;
  victory(): void;
  slowmo(scale: number, sec: number): void;
}

export interface IPuzzle {
  readonly interactables: Interactable[];
  build(env: PuzzleEnv): void;
  update(dt: number, env: PuzzleEnv): void;
  // Runs the consequences of the one committed choice; ends with env.succeed or env.fail.
  commit(it: Interactable, env: PuzzleEnv): Promise<void>;
  enter?(env: PuzzleEnv): void;
  leave?(): void;
  speedMul?(x: number, z: number): number;
  floorY?(x: number, z: number): number;
}
