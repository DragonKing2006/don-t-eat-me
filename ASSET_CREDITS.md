# Asset Credits — DUNGEON BREAK

**Developed by Team Potato:** Yousef Odeh, Yara Abbadi, Shahed Alkaddoumi, Salma Deiranieh.

Everything below ships locally inside the build (`public/assets/` → `dist/assets/`). Nothing is loaded from the internet at runtime. Total asset budget: $0. File-by-file details (actual filenames, paths, purposes, status) are in **ASSET_MANIFEST.md**.

## 3D models

| Pack | Creator | Source | License | Used for |
|---|---|---|---|---|
| KayKit : Dungeon Remastered 1.0 | Kay Lousberg (kaylousberg.com) | https://github.com/KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0 | CC0 1.0 | Walls, floors, pillars, gates, torches, banners, barrels, crates, tables, chests, candles, beds, broken furniture, coins |
| KayKit : Restaurant Bits 1.0 | Kay Lousberg | https://github.com/KayKit-Game-Assets/KayKit-Restaurant-Bits-1.0 | CC0 1.0 | Pots, pans, knives, cutting boards, jars, food crates, chopped potato, stew |
| KayKit : Halloween Bits 1.0 | Kay Lousberg | https://github.com/KayKit-Game-Assets/KayKit-Halloween-Bits-1.0 | CC0 1.0 | Skulls, bones, ribcage, skull candles, standing lanterns, candle altar |
| KayKit : Furniture Bits 1.0 | Kay Lousberg | https://github.com/KayKit-Game-Assets/KayKit-Furniture-Bits-1.0 | CC0 1.0 | Recipe books |
| Prison cook (rigged, 6 animation clips) | Poly Molly / Mercandi Media LLC | https://polymolly.dev/characters/prison-cook, built through Poly Molly's official agent endpoint https://polymolly.dev/mcp | Poly Molly Free License 1.2 (free, commercial use, no credit required; files may ship inside a game but not be redistributed on their own) | The chef |
| Library potato | Pixor | https://pixor.art/library/food/potato/ | CC0 1.0 | The potato's body mesh |

The original license files sit next to the models (`public/assets/models/*/LICENSE.txt`).

## Interface, icons and particles

| Pack | Creator | Source | License | Used for |
|---|---|---|---|---|
| Fantasy UI Borders | Kenney | https://opengameart.org/content/fantasy-ui-borders | CC0 1.0 | Panel and HUD frames (tinted to the game palette) |
| Game Icons | Kenney | https://opengameart.org/content/game-icons | CC0 1.0 | Menu, objective, exit, result and warning icons |
| Particle Pack | Kenney | https://opengameart.org/content/particle-pack-80-sprites | CC0 1.0 | Fire, smoke, spark, star, magic and swirl particles (packed into one atlas) |

## Fonts

- **Cinzel**: Copyright 2020 The Cinzel Project Authors. SIL Open Font License 1.1, via https://github.com/google/fonts (`ofl/cinzel`).
- **MedievalSharp**: Copyright (c) 2011 wmk69. SIL Open Font License 1.1, via https://github.com/google/fonts (`ofl/medievalsharp`).

## Sound and music (OpenGameArt.org)

| Work | Creator | Source | License |
|---|---|---|---|
| Interface Sounds | Kenney | https://opengameart.org/content/interface-sounds | CC0 1.0 |
| 50 RPG sound effects (footsteps, doors, creaks, latches, knives) | Kenney | https://opengameart.org/content/50-rpg-sound-effects | CC0 1.0 |
| 85 Short music jingles | Kenney | https://opengameart.org/content/85-short-music-jingles | CC0 1.0 |
| Loopable Dungeon Ambience | JaggedStone | https://opengameart.org/content/loopable-dungeon-ambience | CC0 1.0 |
| Dark Cavern Ambient | Paul Wortmann | https://opengameart.org/content/dark-cavern-ambient | CC0 1.0 |
| Whispers in the Fog (menu music) | Ruhinre | https://opengameart.org/content/whispers-in-the-fog | CC0 1.0 |
| cut & peel a pumpkin | TinyWorlds | https://opengameart.org/content/cut-peel-a-pumpkin | CC0 1.0 |
| boiling water loops | TinyWorlds | https://opengameart.org/content/boiling-water-loops | CC0 1.0 |
| Fire Crackling | AntumDeluge | https://opengameart.org/content/fire-crackling | CC0 1.0 |
| Bubble Sound Effects | BMacZero | https://opengameart.org/content/bubble-sound-effects | CC0 1.0 |
| 100 CC0 SFX, 100 CC0 metal and wood SFX, 75 CC0 breaking/falling/hit sfx | rubberduck | https://opengameart.org/content/100-cc0-sfx, https://opengameart.org/content/100-cc0-metal-and-wood-sfx, https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx | CC0 1.0 |
| **Kitchen Ambience, SFX** ("fast chops on cutting board", first 2.6 s) | **DavidW** | https://opengameart.org/content/kitchen-ambience-sfx | **CC-BY 3.0, attribution required** (credited here and on the in-game Credits screen) |

All audio was converted to AAC (`.m4a`) with macOS `afconvert` so every target browser can decode it. One clip was trimmed; nothing else was edited.

## Original work by Team Potato

- The potato's skin, face, eyes, eyelids, eyebrows, mouth, arms, legs, expressions, animations and nine cooked states (body shape taken from the Pixor model).
- The chef's head, face, pleated toque, moustache, neckerchief, jacket details, cloth apron, frying pan, cleaver and horror look (built on the Poly Molly body, skeleton and clips), and the procedural poses layered on those clips.
- Puzzle machines: levers, peeling wheel, mallet stump, brazier, roasting hearth and heat seal, liquid tanks and valves, cauldrons, guillotine and magic scale, pedestals, throne, portcullis and doors, portals, the trap.
- Symbol plaques and riddle stones (drawn at runtime).
- Synthesized sounds: potato squeaks, chef grunts and laughs, magic, portal, whoosh and dash, sizzle and frying, the heat riser, the heartbeat, the adaptive in-game score, the brass fallback fanfare and the sad trombone. Each recorded sound also has a synthesized fallback.

## Not used

See "Requested assets that were not downloaded" in ASSET_MANIFEST.md. In short: itch.io-only packs (KayKit RPG Tools / Resource / Character Animations, Quaternius Fantasy Props, Medieval Café, Medieval Tavern Kit, MorphCore, Outta This World) and kenney.nl direct downloads were not obtained. No file was invented or renamed to look like it came from one of those sources.

## Gameplay expansion (Potato Hunt online + The Last Potato)

No new third-party art or audio files were added for the expansion. Everything new is built from the assets above plus original procedural work:

- **Five potato characters** (Raw, Peeled, French Fries, Roasted, Burnt): the Pixor potato body (CC0) with Team Potato's face and limbs; the **French Fries** body is an original procedural bundle of fry sticks in a paper carton, not a recoloured potato; the roasted split + butter pat, burnt ember cracks and smoke are original.
- **The Mini Potato** key: the same Pixor body, scaled down, in a golden material with a halo and sparkles.
- **Three online maps and six horror chambers**: KayKit models (walls, floors, pillars, crates, barrels, tables, torches, candles, skulls, food) placed from grid layouts; cauldrons, furnaces, tombs, crystals, crawlspace arches, hay piles, iron bars, doors, steam walls, valves, pipes, key board and the code pedestal are procedural.
- **Horror sounds**: chef breathing, sniffing, whispers and steam bursts are synthesized in the browser; footsteps, clangs, chains, creaks, fire, bubbling and boiling reuse the recorded CC0 files listed above.
- **Server software**: [`ws`](https://github.com/websockets/ws) WebSocket library, MIT License (server only; not part of the browser build).

Still not used (unchanged from before, see ASSET_MANIFEST.md): Quaternius Fantasy Props MegaKit, Kenney Food Kit (kenney.nl), MorphCore Cooking Sound Library and the other itch.io-only or login-only packs. They could not be downloaded by script; nothing was invented in their place.
