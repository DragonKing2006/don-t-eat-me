import type { PuzzleEnv } from '../puzzles/Puzzle';
import { prop } from '../puzzles/common';

// Environmental storytelling for each room, using KayKit Dungeon, Halloween Bits, Furniture Bits and
// Restaurant Bits models. Everything sits along the walls or in the north half of the room so it never
// blocks a puzzle, a gate or the camera's view. [model, x, local z, rotY, y, scale, solid]
type D = [string, number, number, number?, number?, number?, boolean?];

const ROOM_DRESSING: D[][] = [
  // 1. Prison cell: other prisoners' beds, bones of potatoes past, a broken sword, candles.
  [
    ['bed_floor', 4.6, 5.0, Math.PI / 2], ['skull', -7.6, -1.4, 0.6, 0, 0.35, false], ['bone_A', -7.0, -0.7, 1.2, 0, 0.6, false],
    ['bone_A', -8.2, -0.6, -0.4, 0, 0.6, false], ['ribcage', -6.3, 0.6, 0.3, 0, 0.55, false], ['sword_shield_broken', 9.3, 3.2, -Math.PI / 2, 0.9],
    ['candle_melted', -8.4, 6.2, 0, 1.0, 1, false], ['trunk_medium_A', -8.9, 1.8, Math.PI / 2], ['barrel_small_stack', 8.8, -1.4, -Math.PI / 2],
  ],
  // 2. Preparation room: a decorated work table, chopped "relatives", supplies.
  [
    ['table_long_decorated_A', 8.9, -1.5, 0, 0, 0.9], ['food_ingredient_potato_chopped', -8.2, 2.3, 0.4, 1.02, 0.7, false], ['bowl', -8.3, 3.9, 0, 1.02, 1, false],
    ['barrel_small_stack', -8.9, -2.2, Math.PI / 2], ['crate_tomatoes', 6.9, 6.6, 0.2], ['lantern_standing', 4.2, -6.6, 0, 0, 1.1, false],
  ],
  // 3. Furnace: soot-black bones, a skull candle, a stacked store of crates and kegs.
  [
    ['keg_decorated', -8.4, -1.6, Math.PI / 2, 0, 0.85], ['box_stacked', 8.6, -4.4, 0, 0, 0.7], ['skull_candle', 8.6, 2.6, -1.2, 0, 0.55, false],
    ['bone_B', 5.6, 3.4, 0.7, 0, 0.6, false], ['bone_A', -5.8, 3.8, -0.5, 0, 0.6, false], ['candle_lit', -8.8, 3.4, 0, 0, 1, false],
  ],
  // 4. Alchemy kitchen: a chest of ingredients, books of recipes, lanterns and bottles.
  [
    ['chest', 6.4, 6.4, Math.PI], ['book_set', -8.4, -5.5, 0.3, 1.0, 1, false], ['lantern_standing', 8.8, 6.3, 0, 0, 1.1, false],
    ['bottle_B_green', -8.9, 2.3, 0, 0, 1, false], ['bottle_A_green', -8.6, 3.0, 0, 0, 1, false], ['barrel_large_decorated', -8.6, 3.9, 0, 0, 0.75],
  ],
  // 5. Cutting chamber: broken furniture, a trunk, a dusty skull.
  [
    ['table_long_broken', 8.7, 2.4, 0, 0, 0.9], ['trunk_medium_A', -8.8, 2.6, Math.PI / 2], ['sword_shield_broken', -9.3, -2.8, Math.PI / 2, 0.9],
    ['skull', 7.4, -1.2, -0.8, 0, 0.32, false], ['candle_melted', 9.0, 0.4, 0, 0, 1, false], ['coin_stack_small', -6.6, 6.6, 0, 0, 1, false],
  ],
  // 6. Throne room: the chef's hoard, an altar, standing lanterns.
  [
    ['chest_gold', 7.8, 5.8, Math.PI], ['coin_stack_small', 6.4, 6.6, 0.4, 0, 1, false], ['coin_stack_small', 8.6, 3.8, 1, 0, 1, false],
    ['shrine_candles', -8.4, 3.4, Math.PI / 2], ['lantern_standing', -5.2, -6.9, 0, 0, 1.1, false], ['lantern_standing', 5.2, -6.9, 0, 0, 1.1, false],
    ['skull_candle', 8.7, -2.6, -1.4, 0, 0.5, false],
  ],
];

export function dressRoom(env: PuzzleEnv, index: number) {
  for (const [name, x, z, rot, y, scale, solid] of ROOM_DRESSING[index] ?? []) {
    prop(env, name, x, z, { rot: rot ?? 0, y: y ?? 0, scale: scale ?? undefined, solid: solid ?? true });
  }
}

// Same props for the multiplayer kitchen arena (world coordinates, no room offset).
export const ARENA_DRESSING: D[] = [
  ['pot_B_stew', 6.2, -4.95, 0, 1.12, 1, false], ['food_stew', -9.2, 4.95, 0, 1.12, 1, false], ['book_set', -6.0, -4.95, 0.2, 1.12, 1, false],
  ['crate_tomatoes', 6.6, 4.95, 0.1, 1.12, 0.8, false], ['skull_candle', -10.6, -4.95, 0.6, 1.12, 0.4, false], ['bowl', 7.4, 4.95, 0, 1.12, 1, false],
  ['barrel_small_stack', 12.6, -5.2, -Math.PI / 2, 0, 1, true], ['box_stacked', -12.4, -8.0, 0.2, 0, 0.6, true], ['lantern_standing', 2.0, -8.9, 0, 0, 1.1, false],
  ['food_ingredient_potato_chopped', -2.0, -4.95, 0.5, 1.5, 0.7, false],
];

