# DUNGEON BREAK

**One Potato. One Chance. One Escape.**
A 3D browser game by **Team Potato** (Yousef Odeh, Yara Abbadi, Shahed Alkaddoumi, Salma Deiranieh) for the **ONLY ONE** game jam. Built with Three.js, TypeScript and Vite. No accounts, no CDN: everything ships inside the build. Three modes:

| Mode | Players | In one line |
|---|---|---|
| **CLASSIC ESCAPE** | 1 | Six puzzle rooms, one shared 4:00 timer, one irreversible action per room |
| **POTATO HUNT — ONLINE** | 2–6, real online | One chef vs. up to five potatoes, ONE Mini Potato key, ONE exit, one winner per round, 3 rounds on 3 maps |
| **THE LAST POTATO — HORROR** | 1 | Six dark chambers, one life, one plate, one candle, one disguise, a chef who hunts by sight and sound |

Online play needs the small Node server in `server/` running somewhere. It is **not** hosted by itch.io: see **MULTIPLAYER.md**. Classic Escape and The Last Potato work offline.

**Look and sound:** KayKit dungeon, kitchen, Halloween and furniture models (CC0); a rigged, animated Poly Molly chef; a Pixor potato body with a hand-built face and limbs; Kenney UI frames, icons and particles; recorded CC0/CC-BY sound effects, ambience and jingles, with every sound also backed by a synthesized fallback. Full list in `ASSET_CREDITS.md` and `ASSET_MANIFEST.md`.

## Run it

```bash
npm install
npm run dev        # http://localhost:5199
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/ locally
npm run zip        # build first, then package dist/ as DungeonBreak-Web.zip
npm run server     # Potato Hunt server on :8787 (Node 24+, runs the TypeScript directly)
npm run check      # map checks + full online test with 2-6 real WebSocket clients
```

Node 24+ is required for the server (it runs `.ts` files natively); the browser build works with Node 18+ (tested with the versions in `package-lock.json`: three 0.187, Vite 7.3, TypeScript 5.9).

## How to play

### CLASSIC ESCAPE (single player)
You are the last potato. Six rooms, one shared **4:00** countdown, one life.

| Key | Action |
|---|---|
| WASD / Arrows | Move |
| E | Examine (always free) |
| Enter | Choose, then Enter again to confirm (Esc cancels) |
| Esc | Pause |
| R | Restart (from pause or the results screen) |

**The ONLY ONE rule:** each room allows exactly **one irreversible action**. Walking, looking and examining cost nothing. Read the riddle, find the clue in the room, then commit. A wrong choice ends the run. Regeneration portals between rooms restore the potato to raw. It is always the same potato.

### POTATO HUNT (online, 2–6 players)
Create a room, share the 4-letter code, everyone presses READY, the host starts. The server picks **one chef at random** each round (not the same player twice in a row when possible) and gives every other player a different potato: **Raw, Peeled, French Fries, Roasted, Burnt** (same speed and size, different looks).

| Key | Potato | Chef |
|---|---|---|
| WASD / Arrows | Move | Move |
| Space | ONE dash per round | ONE trap per round |

- **The Mini Potato** (the only key) spawns at one of three secret spots per map. You only see it when you get close; after 45 s nobody has found it, potatoes get clues (the area name and a compass arrow).
- Touch it to carry it. Only its carrier can open the **one exit gate**. A captured (or disconnected) carrier drops it where they stood, for any other potato to grab.
- First escape wins the round for that player alone. The chef wins if time runs out (180 s) or every potato is caught. Caught potatoes become spectators (← → to switch view).
- Hide under tables or in hay (the chef cannot see you from further than 3 m), slip through crawlspaces the chef cannot enter. A glowing ward keeps the chef off the exit, and loitering near it slows him down.
- Three rounds on three maps (The Underground Prison, The Royal Kitchen, The Forgotten Crypt). Most round wins takes the match; a tie goes to the tied player who won the most recent round. Scores belong to players, not roles.

### THE LAST POTATO (horror, single player)
Six chambers: **The Awakening** (pick the right key from three), **The Silent Kitchen** (noise matters; one plate to throw as a distraction), **The Dark Passage** (a maze lit by one candle that burns down), **The Boiling Chamber** (one valve turn), **The Chef's Pantry** (one 6-second disguise), **The Last Door** (enter the marks from chambers 1, 3 and 5, once).

| Key | Action |
|---|---|
| WASD / Arrows | Move (Shift: sneak, slower and much quieter) |
| E / Enter | Examine / use (irreversible choices ask to confirm; Esc cancels) |
| Q / F / C | Throw the ONE plate / snuff or relight the ONE candle / the ONE disguise |

The chef patrols, gets suspicious, investigates noises, chases what he clearly sees, and searches where he last saw you. Walls block his sight; light makes you visible from further away. One life per run; dialogs freeze him; R restarts the whole run.

### Local practice (offline, one keyboard)
| Potato | Chef |
|---|---|
| WASD move | Arrow keys move |
| E pull the switch | Right Shift (or /) place the ONE trap |
| Space ONE dash | |

The potato pulls the magic switch, then escapes through the one exit. The chef catches the potato or survives the 60-second clock. One dash and one trap per round, never refilled. The potato fits under tables and through the mouse hole; the chef does not. Glowing wards keep the chef from camping the switch and the exit. Best of three, with an option to swap roles between rounds.

**Play Against AI:** you are the potato; the computer chef patrols, chases what it can see (no seeing through walls or under tables), hears your dash and the switch, searches your last known position, and has its own single trap.

## Deploying to itch.io
1. `npm run build && npm run zip`
2. Upload `DungeonBreak-Web.zip` as an HTML5 game ("This file will be played in the browser"). `index.html` is at the root of the ZIP.
3. Viewport **1280 × 720**, enable the fullscreen button. Asset paths are relative (`base: './'`).

Click the game once to give it keyboard focus. Arrow keys and Space never scroll the page.

## itch.io description
> One Potato. One Chance. One Escape.
> You are the last potato trapped inside a mysterious dungeon controlled by a hungry chef.
> Solve unique puzzles, make irreversible decisions, survive dangerous cooking chambers, and escape before time runs out.
> Every room gives you only one chance to make the right decision.
> Challenge a friend in the local multiplayer mode, where one player becomes the potato and the other becomes the chef.
> One potato. One dash. One trap. One winner.
> Will you escape, or become dinner?
> Developed by Team Potato for the ONLY ONE Game Jam.

## Assets and audio pipeline
- Models load through `src/core/Assets.ts` (`MODEL_LIST`). Any model that fails is replaced by a same-sized stand-in, so a missing file never stops the game. The chef is cloned with `SkeletonUtils` and animated with an `AnimationMixer` (idle, walk, run, carry, chop, wave). The potato body is fitted from the Pixor mesh at load time.
- Sounds are `.m4a` (AAC) files in `public/assets/audio`, listed in `SAMPLE_FILES` and mapped to game events in `RULES` (`src/audio/AudioManager.ts`). They are fetched during the loading screen, decoded when the player first presses a key (browser autoplay rule) and peak-normalised. Each event can layer a synthesized version, and falls back to it if a file is missing.
- The particle textures are one 4×2 atlas (`public/assets/textures/particles/particle_atlas.png`).

## Testing
`tests/playtest-harness.js` is a dev-only helper for scripted play-tests in the browser (`npm run dev`, then in the console: `eval(await (await fetch('/tests/playtest-harness.js')).text())`). It sends real key events and steps the game loop; `T.startSingle()`, `T.solve[i]()` and `T.toRoom(n)` drive the single-player solutions. It is not part of the production build.

## Settings & saves
Master, music, SFX and ambience volume; graphics quality (Auto, Low, Medium, High, Ultra), adaptive resolution, reduced motion, reduced flashing and a performance readout (see [GRAPHICS_UPGRADE.md](GRAPHICS_UPGRADE.md)); camera shake; fullscreen. Settings, the best escape time and the escape count are saved in `localStorage` (failures are ignored, for sandboxed iframes).

## Project layout
```
server/index.ts                          Potato Hunt authoritative server (Node + ws)
src/shared/                              shared by browser and server: grid maps, rules, message types, horror rooms
src/net/Net.ts                           WebSocket client with reconnect
src/modes/OnlineMode.ts, HorrorMode.ts   the two new modes
src/horror/HorrorChef.ts                 horror chef state machine (vision, hearing, pathfinding)
src/levels/GridLevel.ts                  builds a lit 3D level from a grid map
tests/maps.check.ts, online.check.ts     map/rule checks and the 2-6 player online test (Node)
tests/*-harness.js                       dev-only browser autopilots used for play-testing
public/assets/models/{dungeon,kitchen,decorations,furniture}   KayKit CC0 models
public/assets/models/characters/{chef,potato}             Poly Molly cook (rigged), Pixor potato
public/assets/audio/{ambience,music,cooking,footsteps,interactions,ui,victory,failure}   recorded sounds (.m4a)
public/assets/textures/particles, public/assets/ui        Kenney particle atlas, UI borders and icons
public/assets/fonts                      Cinzel, MedievalSharp (OFL)
src/core        Game (state machine, loop, renderer), Input, Settings, Assets (registry + loader)
src/audio       AudioManager (samples + synth fallback, spatial audio, buses, ambience), Music
src/characters  Potato (Pixor body + face/limbs), Chef (rigged model + AnimationMixer, procedural fallback)
src/abilities   DashAbility, TrapAbility (IAbility)
src/controllers ChefAI (A* grid navigation, line-of-sight)
src/puzzles     IPuzzle + six rooms (Lever, Peel, Roast, Fry, Slice, Final)
src/levels      RoomBuilder, Kit (props, gates, portals, symbols), Dressing (per-room storytelling props)
src/modes       EscapeMode, CatchMode (GameMode)
src/systems     Collision, Particles (Kenney atlas), CameraController
src/ui          UI (menus + HUD), MenuScene, style.css
```
The one-action rule is enforced in one place: `EscapeMode.commit()` is the only code that marks a room's action as used.

See also: `ASSET_CREDITS.md` (licenses), `ASSET_MANIFEST.md` (every file, its source and status) and `TEST_REPORT.md` (what was actually tested, known gaps).
