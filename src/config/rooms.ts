// Room text and lighting themes. Geometry lives in levels/RoomBuilder.ts, puzzle logic in puzzles/.
export interface RoomTheme {
  ambient: number; ambientI: number;
  sky: number; ground: number; hemiI: number;
  key: number; keyI: number;
  torch: number; torchI: number;
  fog: number;
  accent: number;
  floor: string; wall: string; banner: string;
}

export interface RoomDef {
  title: string;
  place: string;
  riddle: string;
  objective: string;
  theme: RoomTheme;
}

export const START_TIME = 240;
export const ROOM_SPACING = 20;
export const roomZ = (i: number) => -i * ROOM_SPACING;

export const ROOMS: RoomDef[] = [
  {
    title: 'THE CHOSEN LEVER', place: 'The Prison Cell',
    riddle: 'Only the symbol that feeds the earth shall grant your freedom.',
    objective: 'Examine the three levers. Pull only ONE.',
    theme: { ambient: 0x2a3858, ambientI: 0.9, sky: 0x6f8fd8, ground: 0x141824, hemiI: 0.55, key: 0x9db8ff, keyI: 0.7, torch: 0xffa45c, torchI: 26, fog: 0x0e1220, accent: 0x9fd8ff, floor: 'floor_tile_large', wall: 'wall_gated', banner: 'banner_thin_blue' },
  },
  {
    title: 'SKIN DEEP', place: 'The Preparation Room',
    riddle: 'Remove my coat, but leave my heart untouched.',
    objective: 'Choose ONE station to transform yourself.',
    theme: { ambient: 0x4a3624, ambientI: 0.85, sky: 0xffd9a8, ground: 0x2a1c12, hemiI: 0.5, key: 0xffdcae, keyI: 0.75, torch: 0xffb060, torchI: 26, fog: 0x1a120c, accent: 0xffe2b0, floor: 'floor_wood_large', wall: 'wall_shelves', banner: 'banner_patternA_yellow' },
  },
  {
    title: 'TRIAL BY FIRE', place: 'The Furnace Chamber',
    riddle: 'Heat me true: not raw, not ash. Stop the fire when I glow golden.',
    objective: 'Step onto the roasting hearth. Stop the heat ONCE, in the golden zone.',
    theme: { ambient: 0x4a1c14, ambientI: 0.9, sky: 0xff8a50, ground: 0x200806, hemiI: 0.5, key: 0xff9a60, keyI: 0.8, torch: 0xff6a2c, torchI: 30, fog: 0x1c0806, accent: 0xff782c, floor: 'floor_tile_large', wall: 'wall', banner: 'banner_red' },
  },
  {
    title: 'THE GOLDEN BATH', place: 'The Alchemy Kitchen',
    riddle: 'A golden bath awaits, but water shall not grant your fate.',
    objective: 'Read the recipe. Open ONE valve to fill the cauldron.',
    theme: { ambient: 0x4a4020, ambientI: 0.85, sky: 0xffe08a, ground: 0x201a08, hemiI: 0.55, key: 0xffe7a0, keyI: 0.8, torch: 0xffc060, torchI: 26, fog: 0x18140a, accent: 0xffd485, floor: 'floor_tile_large', wall: 'wall_shelves', banner: 'banner_triple_yellow' },
  },
  {
    title: 'ONE SLICE', place: 'The Cutting Chamber',
    riddle: 'One cut, two equal halves. Stand where the scale stands still.',
    objective: 'Stand on the slab under the blade, then drop it ONCE.',
    theme: { ambient: 0x1e3a2c, ambientI: 0.9, sky: 0x8fffc0, ground: 0x0a1a12, hemiI: 0.5, key: 0xb0ffd0, keyI: 0.7, torch: 0xffa45c, torchI: 24, fog: 0x08140e, accent: 0x6dffa8, floor: 'floor_tile_large', wall: 'wall', banner: 'banner_green' },
  },
  {
    title: 'THE FINAL ESCAPE', place: 'The Throne Room',
    riddle: 'I began where the first lever pointed. Offer the one form of me that no fire, blade or oil has touched.',
    objective: 'Activate ONE pedestal to open the great doors.',
    theme: { ambient: 0x3a2450, ambientI: 0.95, sky: 0xc890ff, ground: 0x140a20, hemiI: 0.55, key: 0xffd485, keyI: 0.8, torch: 0xffb060, torchI: 26, fog: 0x120a1c, accent: 0xb070ff, floor: 'floor_tile_large', wall: 'wall', banner: 'banner_shield_red' },
  },
];

export const OPENING_LINES = ['You are the last potato.', 'The chef is hungry.', 'You have one chance.', 'RUN.'];
