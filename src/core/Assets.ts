import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { cloneMat, kindOf, modelMaterial } from '../graphics/MaterialLibrary';
import { denseGeometry } from '../graphics/NoiseDisplacement';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';

// AssetManager: loads the KayKit GLB/GLTF models that ship in public/assets/models.
// Any model that fails to load gets a procedural stand-in of the same size, so a missing file
// never stops the game.

const DUNGEON = [
  'floor_tile_large', 'floor_tile_small_decorated', 'floor_tile_big_grate', 'floor_wood_large', 'wall',
  'wall_arched', 'wall_gated', 'pillar', 'pillar_decorated', 'torch_mounted', 'barrel_large', 'barrel_small', 'box_large',
  'box_small', 'crates_stacked', 'table_long', 'table_medium', 'shelves', 'shelf_small_candles', 'banner_red',
  'banner_patternA_yellow', 'banner_shield_red', 'banner_triple_yellow', 'banner_thin_blue', 'banner_green', 'candle_triple', 'keg', 'plate_stack', 'bottle_A_green', 'bottle_A_brown', 'rubble_large', 'keyring_hanging', 'wall_shelves',
  // Storytelling props added in the asset upgrade.
  'chest', 'chest_gold', 'candle_lit', 'candle_melted', 'wall_cracked',
  'barrel_large_decorated', 'barrel_small_stack', 'box_stacked', 'sword_shield_broken', 'table_long_broken', 'table_long_decorated_A', 'trunk_medium_A', 'floor_tile_large_rocks', 'bed_floor', 'keg_decorated',
  'coin_stack_small', 'bottle_B_green',
];
const KITCHEN = [
  'crate_potatoes', 'crate_carrots', 'crate_onions', 'cuttingboard', 'knife', 'pot_A', 'pot_large', 'pan_A', 'stew_pot',
  'jar_A_large', 'jar_B_medium', 'jar_C_small',
  'food_ingredient_potato_chopped', 'pot_B_stew', 'food_stew', 'bowl', 'crate_tomatoes',
];
// KayKit Halloween Bits (skulls, bones, candles, lanterns, altars) and Furniture Bits (books, shelves, rugs).
const DECOR = ['skull', 'skull_candle', 'bone_A', 'bone_B', 'ribcage', 'lantern_standing', 'shrine_candles'];
const FURNITURE = ['book_set'];
// Characters: Poly Molly prison cook (rigged, 6 clips) and the Pixor potato body.
export const CHARACTERS = { chef: './assets/models/characters/chef/prison-cook_1c517c.glb', potato: './assets/models/characters/potato/pixor-library-potato.glb' };

export const MODEL_LIST = [
  ...DUNGEON.map((n) => ({ name: n, url: `./assets/models/dungeon/${n}.glb` })),
  ...KITCHEN.map((n) => ({ name: n, url: `./assets/models/kitchen/${n}.gltf` })),
  ...DECOR.map((n) => ({ name: n, url: `./assets/models/decorations/${n}.gltf` })),
  ...FURNITURE.map((n) => ({ name: n, url: `./assets/models/furniture/${n}.gltf` })),
  { name: 'chef_model', url: CHARACTERS.chef },
  { name: 'potato_model', url: CHARACTERS.potato },
];

// Bounding sizes measured from the real files: [w, h, d, colour]. Used only for fallbacks.
const SIZE: Record<string, [number, number, number, number]> = {
  wall: [4, 4, 1, 0x4a4860], floor: [4, 0.15, 4, 0x2c2b3a], barrel_large: [1.8, 2, 1.8, 0x7a5232], barrel_small: [1, 1, 1, 0x7a5232],
  box_large: [1.5, 1.5, 1.5, 0x8a6038], box_small: [1, 1, 1, 0x8a6038], crates_stacked: [2, 2.1, 2.2, 0x8a6038], table: [2, 1, 2, 0x6a4628],
  table_long: [2, 1, 4, 0x6a4628], pillar: [1.5, 4, 1.5, 0x55536b], column: [0.7, 1.4, 0.7, 0x55536b], banner: [1.5, 3.2, 0.1, 0x8a2030],
  torch_mounted: [0.3, 0.9, 0.5, 0x4a3020], keg: [1.8, 2, 2, 0x7a5232], shelves: [2, 2, 0.5, 0x6a4628], crate: [2, 0.95, 2, 0x8a6038],
};

function fallbackSize(name: string): [number, number, number, number] {
  if (SIZE[name]) return SIZE[name];
  if (name.startsWith('wall')) return SIZE.wall;
  if (name.startsWith('floor')) return SIZE.floor;
  if (name.startsWith('banner')) return SIZE.banner;
  if (name.startsWith('table')) return SIZE.table;
  if (name.startsWith('crate')) return SIZE.crate;
  return [0.6, 0.6, 0.6, 0x77707a];
}

export class Assets {
  private templates = new Map<string, THREE.Object3D>();
  readonly clips = new Map<string, THREE.AnimationClip[]>();
  loaded: string[] = [];
  failed: string[] = [];

  async loadAll(onProgress: (k: number) => void) {
    const loader = new GLTFLoader();
    let done = 0;
    await Promise.all(MODEL_LIST.map(async ({ name, url }) => {
      try {
        // One retry: a dropped connection should not downgrade a model to its stand-in.
        const g = await loader.loadAsync(url).catch(() => loader.loadAsync(url));
        const root = g.scene;
        if (g.animations.length) this.clips.set(name, g.animations);
        root.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          m.geometry.userData.keep = true;
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((mt) => {
            mt.userData.keep = true;
            const sm = mt as THREE.MeshStandardMaterial;
            if (sm.map) sm.map.userData.keep = true;
            if (sm.metalness !== undefined) { sm.metalness = Math.min(sm.metalness, 0.2); sm.roughness = Math.max(sm.roughness, 0.7); }
          });
          // Dungeon and kitchen pieces get the shared PBR surface; characters bring their own (Potato.ts, Chef.ts).
          if (!name.endsWith('_model')) m.material = Array.isArray(m.material) ? m.material.map((mt) => modelMaterial(mt, name)) : modelMaterial(m.material, name);
        });
        this.templates.set(name, root);
        this.loaded.push(name);
      } catch {
        this.failed.push(name);
      }
      onProgress(++done / MODEL_LIST.length);
    }));
    if (this.failed.length) console.warn('[DungeonBreak] using procedural stand-ins for:', this.failed.join(', '));
  }

  has(name: string) { return this.templates.has(name); }

  private template(name: string): THREE.Object3D {
    let t = this.templates.get(name);
    if (!t) {
      const [w, h, d, c] = fallbackSize(name);
      const geo = new THREE.BoxGeometry(w, h, d);
      geo.translate(0, name.startsWith('floor') ? -h / 2 : h / 2, 0);
      geo.userData.keep = true;
      const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true });
      mat.userData.keep = true;
      t = new THREE.Group();
      t.add(new THREE.Mesh(geo, mat));
      this.templates.set(name, t);
    }
    return t;
  }

  // A copy of a rigged model with its own skeleton (SkeletonUtils), or null if the model did not load.
  skinned(name: string): THREE.Object3D | null {
    const t = this.templates.get(name);
    if (!t) return null;
    const c = skeletonClone(t);
    c.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; } });
    return c;
  }

  // A standalone copy (shares geometry and materials with the template).
  clone(name: string, shadows = true): THREE.Object3D {
    const c = this.template(name).clone(true);
    c.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = shadows; m.receiveShadow = true; } });
    return c;
  }

  // A copy whose materials are private, so it can fade (walls between camera and potato).
  cloneFadeable(name: string): THREE.Object3D {
    const c = this.clone(name, true);
    c.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.material = cloneMat(m.material as THREE.Material); }
    });
    return c;
  }

  meshesOf(name: string): THREE.Mesh[] {
    const t = this.template(name);
    t.updateMatrixWorld(true);
    const out: THREE.Mesh[] = [];
    t.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); });
    return out;
  }
}

// Collects many placements of the same models and emits one InstancedMesh per model part.
export class Batch {
  private items = new Map<string, THREE.Matrix4[]>();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  constructor(private assets: Assets) {}

  add(name: string, x: number, y: number, z: number, rotY = 0, scale: number | THREE.Vector3 = 1) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      this.q.setFromEuler(this.e.set(0, rotY, 0)).clone(),
      typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale,
    );
    if (!this.items.has(name)) this.items.set(name, []);
    this.items.get(name)!.push(m);
  }

  build(): THREE.Group {
    const g = new THREE.Group();
    const tmp = new THREE.Matrix4();
    for (const [name, mats] of this.items) {
      const floor = name.startsWith('floor');
      for (const mesh of this.assets.meshesOf(name)) {
        // Displaced pieces need enough vertices to bend; the dense copy is shared by every instance.
        const bends = ['floor', 'wall'].includes(kindOf(name).move ?? '');
        const geo = bends ? denseGeometry(name, mesh.geometry, new THREE.Vector3().setFromMatrixScale(mats[0])) : mesh.geometry;
        const im = new THREE.InstancedMesh(geo, mesh.material, mats.length);
        mats.forEach((m, i) => im.setMatrixAt(i, tmp.multiplyMatrices(m, mesh.matrixWorld)));
        im.castShadow = !floor;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        g.add(im);
      }
    }
    return g;
  }
}

// Frees GPU memory of everything under root except shared, template-owned resources.
export function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    (o as THREE.SkinnedMesh).skeleton?.dispose();            // bone texture
    if ((o as THREE.Light).isLight) (o as THREE.Light).dispose();   // shadow map
    if (m.geometry && !m.geometry.userData.keep) m.geometry.dispose();
    const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
    mats.forEach((mt) => {
      if (mt.userData.keep) return;
      // Free every texture the material owns (colour, normal, roughness, AO, emissive...), once.
      for (const v of new Set(Object.values(mt))) if ((v as THREE.Texture)?.isTexture && !(v as THREE.Texture).userData.keep) (v as THREE.Texture).dispose();
      mt.dispose();
    });
  });
}
