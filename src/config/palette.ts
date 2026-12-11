// Art-direction palette (from the design brief). Every procedural material pulls from here.
export const PAL = {
  dark: 0x14141f,
  stone: 0x34334c,
  cyan: 0x45cfe5,
  fire: 0xff782c,
  gold: 0xffd485,
  potato: 0xa97842,
  cream: 0xf4e9d4,
  iron: 0x2b2b33,
  wood: 0x7a5232,
  woodDark: 0x4a3020,
} as const;

// Potato looks. Same mesh and face in every state: only the skin changes.
export type PotatoState = 'raw' | 'peeled' | 'roasted' | 'fried' | 'burnt' | 'magical' | 'poisoned' | 'boiled' | 'sliced' | 'golden';

export const POTATO_LOOK: Record<PotatoState, { color: number; rough: number; emissive: number; emissiveI: number; spots: boolean }> = {
  raw: { color: 0xa97842, rough: 0.9, emissive: 0x000000, emissiveI: 0, spots: true },
  peeled: { color: 0xf0dfae, rough: 0.6, emissive: 0x000000, emissiveI: 0, spots: false },
  roasted: { color: 0xc07a32, rough: 0.55, emissive: 0x401800, emissiveI: 0.25, spots: false },
  fried: { color: 0xffc23d, rough: 0.35, emissive: 0x6a4000, emissiveI: 0.35, spots: false },
  burnt: { color: 0x241811, rough: 1, emissive: 0x200800, emissiveI: 0.4, spots: false },
  magical: { color: 0xc8f4ff, rough: 0.3, emissive: 0x45cfe5, emissiveI: 0.9, spots: false },
  poisoned: { color: 0x7fb43a, rough: 0.7, emissive: 0x204000, emissiveI: 0.3, spots: true },
  boiled: { color: 0xe7e0c8, rough: 0.95, emissive: 0x000000, emissiveI: 0, spots: false },
  sliced: { color: 0xf0dfae, rough: 0.6, emissive: 0x000000, emissiveI: 0, spots: false },
  golden: { color: 0xffd23a, rough: 0.25, emissive: 0xffa000, emissiveI: 0.85, spots: false },
};

export const STATE_LABEL: Record<PotatoState, string> = {
  raw: 'RAW', peeled: 'PEELED', roasted: 'ROASTED', fried: 'FRIED', burnt: 'BURNT',
  magical: 'MAGICAL', poisoned: 'POISONED', boiled: 'BOILED', sliced: 'SLICED', golden: 'GOLDEN',
};
