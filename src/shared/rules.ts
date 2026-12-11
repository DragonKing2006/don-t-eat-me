// Gameplay numbers and network messages shared by the browser and the authoritative server.

export const MAX_PLAYERS = 6;
export const ROUNDS = 3;
export const COUNTDOWN = 4;
export const P_SPEED = 5.6;
export const P_RADIUS = 0.42;
export const C_RADIUS = 0.72;
export const CATCH_R = 1.2;
export const KEY_R = 1.15;          // a potato must physically touch the Mini Potato
export const ESCAPE_R = 2.2;        // carrier this close to the door's inner side = escaped
export const DASH_TIME = 0.42;
export const DASH_BOOST = 2.6;
export const TRAP_R = 0.75;
export const STUN = 2;
export const KEY_SEE_R = 11;        // the key only shows up on your screen when you are near it
export const TRAP_SEE_R = 4;        // potatoes spot the trap only up close
export const HIDE_SEE_R = 3;        // hidden potatoes are invisible to the chef beyond this
export const CLUE_AFTER = 45;       // seconds without a find before the first clue
export const CLUE_EVERY = 20;
export const WARD_R = 3;            // the chef can never step inside this ring around the exit
export const CAMP_R = 7;            // ...and loitering inside this one for CAMP_T seconds burns him
export const CAMP_T = 6;
export const CAMP_SLOW = 0.45;
export const SEND_HZ = 15;

// Fewer potatoes = a quicker chef, so a 2-player round on a big map is still a chase.
export const chefSpeed = (players: number) => 5.0 + 0.15 * Math.max(0, 6 - players);

export const VARIANTS = ['raw', 'peeled', 'fries', 'roasted', 'burnt'] as const;
export type Variant = (typeof VARIANTS)[number];
export const VARIANT_NAME: Record<Variant, string> = { raw: 'RAW POTATO', peeled: 'PEELED POTATO', fries: 'FRENCH FRIES', roasted: 'ROASTED POTATO', burnt: 'BURNT POTATO' };
export const SLOT_COLOR = [0xffd485, 0x45cfe5, 0xff6a8a, 0x8bff7a, 0xc78bff, 0xff9a3c];
export type Role = 'chef' | Variant;

// Bits in a snapshot entry.
export const F_DASH = 1, F_STUN = 2, F_KEY = 4, F_AWAY = 8, F_OUT = 16;

export type ClientMsg =
  | { t: 'hello'; token?: string }
  | { t: 'create' }
  | { t: 'join'; code: string }
  | { t: 'leave' }
  | { t: 'ready'; v: boolean }
  | { t: 'start' }
  | { t: 'pos'; x: number; z: number; f: number }
  | { t: 'dash' }
  | { t: 'trap' }
  | { t: 'ping'; ts: number };

export interface LobbyPlayer { id: string; slot: number; ready: boolean; online: boolean; host: boolean }
export type Score = { id: string; slot: number; wins: number };
export type KeyView = { s: 'hidden' | 'ground' | 'carried' | 'unknown'; x?: number; z?: number; mine?: boolean };

export type ServerMsg =
  | { t: 'welcome'; id: string; token: string; resumed: boolean }
  | { t: 'lobby'; code: string; you: string; players: LobbyPlayer[]; state: 'lobby' | 'match'; max: number }
  | { t: 'left' }
  | { t: 'error'; msg: string }
  | { t: 'round'; round: number; total: number; map: string; roles: Record<string, Role>; slots: Record<string, number>; spawns: Record<string, [number, number]>; time: number; countdown: number; scores: Score[]; chefSpeed: number }
  | { t: 'snap'; time: number; ph: 'countdown' | 'play' | 'ended'; alive: number; total: number; p: [string, number, number, number, number][]; key: KeyView; trap: [number, number, number] | null; ward: number }
  | { t: 'correct'; x: number; z: number }
  | { t: 'ev'; e: string; id?: string; by?: string; x?: number; z?: number; text?: string }
  | { t: 'roundEnd'; round: number; winner: string | null; reason: string; scores: Score[]; roundWinners: (string | null)[] }
  | { t: 'matchEnd'; winner: string | null; scores: Score[]; roundWinners: (string | null)[]; tieBreak: boolean; early: boolean }
  | { t: 'pong'; ts: number };

// One winner per match: most round wins; a tie goes to whichever tied player won the most recent round.
export function matchWinner(scores: Score[], roundWinners: (string | null)[]) {
  const best = Math.max(0, ...scores.map((s) => s.wins));
  if (best === 0) return { winner: null as string | null, tieBreak: false };
  const tied = scores.filter((s) => s.wins === best).map((s) => s.id);
  if (tied.length === 1) return { winner: tied[0], tieBreak: false };
  for (let i = roundWinners.length - 1; i >= 0; i--) if (roundWinners[i] && tied.includes(roundWinners[i]!)) return { winner: roundWinners[i], tieBreak: true };
  return { winner: tied[0], tieBreak: true };
}
