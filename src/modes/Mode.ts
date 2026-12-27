import type * as THREE from 'three';
import type { Assets } from '../core/Assets';
import type { AudioManager } from '../audio/AudioManager';
import type { Input } from '../core/Input';
import type { SettingsManager } from '../core/Settings';
import type { CameraController } from '../systems/CameraController';
import type { UI } from '../ui/UI';
import type { SceneFX } from '../graphics/SceneFX';

export interface Result {
  mode: 'escape' | 'catch' | 'online' | 'horror';
  win: boolean;
  headline: string;
  sub: string;
  stats: [string, string][];
  newRecord?: boolean;
  matchOver?: boolean;
}

// What the Game hands to a mode.
export interface ModeCtx {
  assets: Assets;
  audio: AudioManager;
  input: Input;
  ui: UI;
  settings: SettingsManager;
  slowmo(scale: number, sec: number): void;
  end(r: Result): void;
}

export interface GameMode {
  readonly scene: THREE.Scene;
  readonly cam: CameraController;
  readonly fx?: SceneFX;            // atmosphere, water, cloth, debris; read by the renderer
  update(dt: number): void;
  dispose(): void;
}
