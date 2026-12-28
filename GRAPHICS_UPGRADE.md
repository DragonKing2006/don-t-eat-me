# Graphics upgrade

What changed, where to see it, how to tune it, and what was measured. Everything here is drawn on the player's own machine: the multiplayer server, the shared rules, the puzzle solutions and the controls are unchanged. No new dependency was added; every texture, noise field and mesh below is generated in code.

## The 12 techniques

| # | Technique | Status | Code | Where you see it in play |
|---|---|---|---|---|
| 1 | Procedural noise displacement | Done | `src/graphics/NoiseDisplacement.ts`, vertex code in `MaterialLibrary.ts` | Every stone and wood floor, wall, pillar and rubble pile; rocks and planks at the foot of walls |
| 2 | Suspension and dynamic grounding | Done | `src/physics/GroundingSystem.ts`, `SpringDamper.ts` | Potato and chef lean, dip and absorb landings in all modes; ornaments sit on the relief; hanging chains swing |
| 3 | GPU particles | Done | `src/systems/Particles.ts`, triggers in `SceneFX.ts` | Embers, dust, drips, steam, sweat, footsteps, dash, doors, catches, portals |
| 4 | PBR materials | Done | `src/graphics/MaterialLibrary.ts` | All models, both characters, metal, ceramic, cloth |
| 5 | Normal / roughness / AO / height detail | Done | `src/graphics/ProceduralTextures.ts` | Same surfaces, triplanar mapped, 14 generated layers |
| 6 | Cloth simulation | Done | `src/physics/ClothSimulation.ts` | Chef's apron and towel, doorway drapes, menu curtains, webs; banners use a cheap vertex sway |
| 7 | GPU instancing | Done | `src/graphics/InstanceManager.ts` | Pebbles, rocks, bricks, bones, planks, mushrooms, grass, candles, chain links, shards and peels along the walls |
| 8 | Planar reflections and water | Done | `src/graphics/Water.ts` | Menu corridor, classic rooms 1, 5 and 6 and corridors, kitchen edges in Catch, online maps, horror chambers |
| 9 | Volumetric fog, smoke, shafts | Done | `src/graphics/PostProcessing.ts` | All modes; strongest in horror and the menu |
| 10 | Fractal lightning | Done | `src/graphics/LightningSystem.ts` | Classic gates and portals, Catch switch and trap, horror boiling room and last door, menu storm |
| 11 | Voronoi fracture | Done | `src/physics/FractureSystem.ts` | Pots, plates and crates break when hit, dashed through or near a catch; thrown plates in horror |
| 12 | Inverse kinematics | Done | `src/animation/IKSolver.ts`, `CharacterIK.ts` | Chef's grab, gaze, feet and hands on doors; potato's limbs, reach and gaze |

`src/graphics/SceneFX.ts` ties these together for one scene. Each mode owns one, and nothing in it can move a character, open a door or touch the collision world.

### Evidence from testing

- **Rules unchanged.** A scripted run with real key presses escaped all six classic rooms using the original solutions. The map checks and the 2–6 player online test (three runs) pass, and no file in `server/` or `src/shared/` changed.
- **Grounding of clues.** All five horror memory marks, the last-door paper and the door panel were checked in screenshots. Water is masked away from clue spots.
- **The grab touches the potato.** At the moment of capture the chef's hand is 0.42 m (classic), 0.37 m (Catch) and 0.32 m (horror) from the potato's centre, which is about its surface.
- **Fracture cleans up.** 14 live fragments after a break, 0 fifteen seconds later.
- **Reduced flashing works.** Peak lightning light drops from 16.4 to 3.8.
- **Adaptive resolution works.** Fed 25 FPS it falls to 55%; fed 60 FPS it returns to 100%.

## The characters

Both characters are drawn and animated live in Three.js on the original models. Nothing is pre-rendered. Collision sizes, speeds, controls, catch distances and network messages are unchanged.

| | Before | After |
|---|---|---|
| Potato | ![](docs/graphics/before-potato.jpg) | ![](docs/graphics/after-potato.jpg) |
| Chef | ![](docs/graphics/before-chef.jpg) | ![](docs/graphics/after-chef.jpg) |

More: [chef poses](docs/graphics/after-chef-poses.jpg), [horror chef](docs/graphics/after-chef-horror.jpg).

- **Potato** (`src/characters/Potato.ts`): smooth pitted skin shaped from the original Pixor body, large shader-drawn eyes with real eyelids, ten expressions including scared, happy, surprised (`shock`) and exhausted, separate walk, run and dash cycles, and squash and stretch that keeps its volume. It tires when it runs and dashes: heavy lids, panting and sweat. That is only a look, it never slows down.
- **Chef** (`src/characters/Chef.ts`, `ChefBuild.ts`): the 20 body parts of the original model are merged into one mesh on the same skeleton, with a new head, pleated hat, moustache, neckerchief, stitched jacket and a cloth apron. His steps follow the ground he really covers, so his feet do not slide. In a chase he claws ahead with one hand and cocks the pan with the other.
- **Horror look** (`chef.setHorror(true)`): ember eyes that glow in the dark, filed teeth in a fixed grin, stained clothes and a rusty cleaver.
- **Shared face** (`src/characters/Face.ts`): an expression is one row of numbers in `LOOKS` (potato) or `FACES` (chef). Edit a row to change a mood.

`/tests/character-studio.html` on the dev server shows every expression and pose side by side: add `?set=faces`, `poses`, `variants`, `chef`, `chefpose` or `chefhorror`, and `&q=low` for another preset.

**Cost:** measured back to back with the previous version on the same machine, the frame time is the same within the run-to-run variation (High: 21.4 / 19.8 / 18.1 ms now, 16.6–22.2 / 20.0–20.5 / 18.9–19.4 ms before, for classic / Catch / horror). Those runs were made while other programs were busy, so compare them with each other and not with the table under Performance. Draw calls fell (Catch 555 to 512, horror 343 to 288) and triangles rose (Catch 267,000 to 343,000). Memory stays flat over repeated rounds of all modes.

## Settings

Settings screen, saved in the browser:

| Setting | What it does |
|---|---|
| Graphics | AUTO, LOW, MEDIUM, HIGH, ULTRA. AUTO picks from the GPU name the browser reports |
| Adaptive resolution | Lowers the render resolution when the frame rate stays under 48, and raises it again when there is room |
| Reduced motion | Calms camera sway, field-of-view changes and shake. Starts on if the system asks for reduced motion |
| Reduced flashing | Lightning becomes a slow, dim fade |
| Show performance | FPS, draw calls, triangles and resolution scale on screen |

| | Low | Medium | High | Ultra |
|---|---|---|---|---|
| Pixel ratio limit | 1 | 1 | 1.25 | 2 |
| MSAA | off | 2× | 4× | 4× |
| Fog | layered mist | 8 steps | 14 steps | 26 steps |
| Ambient occlusion | off | off | 8 samples | 14 samples |
| Shadow map | off | 1024 | 2048 | 4096 |
| Reflections | none (lit water only) | 256 px, every 3rd frame | 512 px, every 2nd | 1024 px, every frame |
| Cloth iterations | none | 3 | 5 | 8 |
| Fragment limit | 24 | 60 | 120 | 220 |

Lighting, fog and sharpness change at once. Scenery density, displacement and cloth change on the next run.

## Performance

**Setup:** Apple M4 (10-core GPU), macOS, in-app Chromium browser (ANGLE Metal), 1280×720 window at device pixel ratio 2, development build, adaptive resolution off. "ms" is the whole-frame cost with frames queued back to back and one GPU sync per batch.

| ms per frame | Menu | Classic | Catch | Horror | Render size |
|---|---|---|---|---|---|
| Original, High | 5.5 | 6.9 | 6.3 | 6.2 | 1920×1080 |
| Low | 2.0 | 2.3 | 1.9 | 1.2 | 1280×720 |
| Medium | 7.0 | 6.6 | 6.6 | 5.9 | 1280×720 |
| **High** (AUTO on this machine) | 11.8 | 13.4 | 14.3 | 12.2 | 1600×900 |
| Ultra | 28.2 | 38.4 | 32.1 | 30.8 | 2560×1440 |

- A 60 FPS frame has 16.7 ms, so High fits on this machine and Ultra does not.
- **Displayed FPS was not measured.** The display was not refreshing the browser during the tests, so these are costs, not observed frame rates. No other computer or phone was tested; the 30 FPS goal for weak machines is unconfirmed. Use *Show performance* to check a real device.
- High draws 222–441 calls and 166,000–338,000 triangles, depending on the mode.
- **Loading:** entering a mode for the first time used to block the page for 10.6 s midway through this work; compiling shaders in the background and removing duplicate variants brought that to 1.3 s, behind the fade. Moving between horror chambers takes about 0.2 s.
- **Memory:** the original leaked about 49 textures each time you went round all the modes (skeletons and shadow maps). Those are now freed: texture, geometry and shader counts are identical after one, two and three rounds of all four offline scenes.

## Tuning each effect

| To change | Edit |
|---|---|
| Any preset number | `PRESETS` in `QualityManager.ts` |
| Fog colour and density, wetness, moss, grain, vignette, colour grading per mode | `MOODS` in `SceneFX.ts` |
| Floor and wall relief | `displace` in the preset; noise octaves in `groundTexture()` in `NoiseDisplacement.ts` |
| Which surface a model gets | `kindOf()` in `MaterialLibrary.ts` |
| How a surface looks (layer, scale, bump, roughness, metal) | `KIND` in `MaterialLibrary.ts` |
| Named materials | `DEF` in `MaterialLibrary.ts`, used with `pbr('name')` |
| Wall clutter | `MIXES` in `InstanceManager.ts` (items per metre) |
| Water | `fx.addWater(rects, avoid, colour, flood, pools)`; put clue positions in `avoid` |
| Cloth | `fx.curtain(x, y, z, turn, width, height, colour, 'cloth' or 'web')` |
| Breakable ornaments | `fx.prop('pot', 'plate' or 'crate', x, z, size)` |
| Lightning | `fx.bolts.strike(a, b, options)` once, `fx.bolts.arc(a, b, every, options, isOn)` repeating |
| Particles | The `FX` recipes in `Particles.ts` |
| Limb limits, reach and blending | `CharacterIK.ts` |

Two rules worth knowing. Do not add, remove or hide a light during play: set its intensity to 0 instead, because a new light count recompiles every material. And clone materials with `cloneMat()`, because `Material.clone()` drops the surface shader.

## Files

**New:** `src/graphics/` (`GraphicsManager`, `QualityManager`, `PostProcessing`, `MaterialLibrary`, `ProceduralTextures`, `NoiseDisplacement`, `InstanceManager`, `Water`, `LightningSystem`, `SceneFX`), `src/physics/` (`SpringDamper`, `GroundingSystem`, `ClothSimulation`, `FractureSystem`), `src/animation/` (`IKSolver`, `CharacterIK`), `src/characters/` (`Face`, `ChefBuild`), `tests/graphics-harness.js`, `tests/snap-server.mjs`, `tests/character-studio.html`, `docs/graphics/`.

**Changed:** `index.html`, `src/characters/` (`Chef`, `Potato`), `src/core/` (`Assets`, `Game`, `Settings`), `src/levels/` (`GridLevel`, `Kit`, `RoomBuilder`), `src/modes/` (all), `src/puzzles/` (`LeverPuzzle`, `SlicePuzzle`, `Puzzle`), `src/systems/` (`CameraController`, `Particles`), `src/ui/` (`MenuScene`, `UI`, `style.css`), `tests/online.check.ts`.

## Before and after

| | Before | After |
|---|---|---|
| Menu | ![](docs/graphics/before-menu.jpg) | ![](docs/graphics/after-menu.jpg) |
| Classic | ![](docs/graphics/before-classic.jpg) | ![](docs/graphics/after-classic.jpg) |
| Catch | ![](docs/graphics/before-catch.jpg) | ![](docs/graphics/after-catch.jpg) |
| Horror | ![](docs/graphics/before-horror.jpg) | ![](docs/graphics/after-horror.jpg) |

More: [capture](docs/graphics/after-capture.jpg), [lightning at the last door](docs/graphics/after-lightning.jpg), [candle-lit passage](docs/graphics/after-horror-candle.jpg), [classic room 5](docs/graphics/after-classic-room5.jpg).

## Known limits

- Fog, occlusion and depth of field need the post-processing pipeline, so Low replaces fog with drifting mist sheets and has neither of the others.
- Only flat water at floor height reflects, and reflections do not show particles or other water.
- Cloth collides with the characters as simple shapes, not with walls or itself.
- Shatter pieces collide with the floor and walls, not with each other.
- The torch flames on the menu keep the original low-poly model.
- The first visit to a mode can still pause for about a second on this machine, longer on slower ones.

## Running, testing, deploying

Play locally:

```bash
npm install
```
```bash
npm run dev
```

Check a change:

```bash
npm run build
```
```bash
npm run check
```

Pushing to `main` builds the game and publishes it to GitHub Pages; the workflow supplies the multiplayer address.

To repeat the measurements, run `npm run dev`, start `node tests/snap-server.mjs` if you want screenshots, then in the browser console:

```js
eval(await (await fetch('/tests/graphics-harness.js')).text());
await GB.go('classic');   // menu, classic, catch or horror
GB.flow();                // ms per frame
await GB.snap('name');    // docs/graphics/name.jpg
```
