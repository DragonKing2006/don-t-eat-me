# Test Report — DUNGEON BREAK

## Part 2: gameplay expansion (Potato Hunt online + The Last Potato horror)

Tested on 2026-12-11, macOS (Apple M4), Node 24.13, in the Chromium-based browser built into the Claude desktop app. Not tested: Firefox / Safari / Edge, a public server deployment, an itch.io upload, how the new sounds actually sound.

### How
- **`node tests/maps.check.ts`**: every online map and horror room is parsed with the same code the game and server use. Checks: equal row lengths, exactly one exit, one chef spawn, 3 key spots and 5 potato spawns per online map, every key and the exit reachable from every potato spawn, the chef able to reach every spawn, a solid border (nobody can leave the map), no spawn inside a wall, horror exits reachable once their door or steam wall opens, and the match-winner / tie-break rule. **PASS.**
- **`node tests/online.check.ts`**: starts the real server and connects real WebSocket clients ("bots") that walk the real maps along grid paths at legal speed.
- **Browser tests**: two browser tabs as two real players against the real server, steered by `tests/online-harness.js` (real keyboard events, real game loop) plus screenshots. Horror mode played through by the same autopilot playing "carefully" (sneaks, freezes when the chef could see it).

### Potato Hunt (online)
| Check | Result | Evidence |
|---|---|---|
| 2, 3, 4, 5 players | PASS (repeated in 5 runs) | Room created, others join by code, start refused until everyone is ready, exactly one chef, all potatoes different characters, everyone agrees on roles, chef present in every snapshot, a potato finds the key and escapes → that player wins the round |
| 6 players, room full | PASS | Lobby shows `PLAYERS: 6/6`; a 7th player gets "THAT ROOM IS FULL (6/6)" |
| Joining a running match | PASS | "THAT MATCH HAS ALREADY STARTED" |
| Movement validation | PASS | A 30 m teleport attempt is corrected by the server; in browser play the potato reached the key with 0 corrections |
| Simultaneous pickup | PASS | Two potatoes race to the same key: one owner, one `key_taken` event |
| Capture drops the key | PASS | Chef reaches the carrier → `captured` + `key_dropped` at the carrier's spot |
| Spectator mode | PASS | Caught potato leaves the snapshot list but keeps receiving the chef and every potato still in play |
| Second potato picks up the dropped key and escapes | PASS (6-player runs) | Round winner = that potato |
| Time runs out → chef wins | PASS | Round 2 of the 6-player run; potatoes received key clues ("BEHIND THE COOKING STATION") |
| Different chef in consecutive rounds | PASS | Checked in every 6-player run and in the browser match |
| Disconnect while carrying → key returns to the map; reconnect with session token | PASS (browser and automated) | Browser: both tabs reloaded mid-round and rejoined the same round with the same roles and positions. Server: the key drop on disconnect is the same code path as capture. The scripted round 3 failed twice in a row because of test timing (rounds ran out of time while the bots walked); see below |
| Three rounds, three maps, one final winner | PASS (browser) | Two-tab match: prison → kitchen → crypt, round winners P1, P2, P1 → "P1 WINS THE MATCH!" with ★, BACK TO LOBBY / MAIN MENU |
| Tie-break rule | PASS (unit check) | `matchWinner`: three different winners → round-3 winner; 1-1-0 → most recent of the tied |
| One trap per round, one dash per potato | PASS | Browser: second Space refused, HUD 0/1 |
| Seat lost after 20 s away | PASS | A tab reloaded after the grace period got a fresh session; the game now says "YOUR SEAT WAS GIVEN UP" |
| Production build has no localhost endpoint | PASS | No `ws://` / `localhost:8787` in `dist/`; the server address comes only from `VITE_MULTIPLAYER_URL` or `?server=` |

Your own test: you reported that the server works when you tested it. I did not deploy it publicly, so I have not verified remote connectivity myself.

**Full automated run: PASS** after the security fixes. 2-5 players, then the 6-player match: round 1 (prison) carrier caught, another potato escapes with the dropped key; round 2 (kitchen) time runs out, chef wins, clues received; round 3 carrier disconnects, key drops, another potato takes it, the carrier reconnects into the same round; final winner declared. Earlier failures were all test-script problems (round timing, the bot chef walking through waiting potatoes, a stale snapshot letting bots move during the countdown), found by two Sonnet debugging agents and fixed in the test.

### Security review of the server (separate Sonnet agent, then fixed and re-verified)
| Finding | Severity | Fix | Re-test |
|---|---|---|---|
| One oversized, unmasked or invalid WebSocket frame crashed the whole server (no socket `error` listener) | CRITICAL | `error` listeners on every socket and the server, plus a last-resort handler | `big` / `unmasked` / `badopcode` frames now just close that socket (1009 / 1002); server stays up |
| Every player dropping during the 7 s result pause crashed the next round start | CRITICAL | A round never starts with fewer than 2 players online (the match ends early); each room tick is wrapped so one room can never take the server down | Scenario re-run: no crash, room cleaned up |
| Potatoes could walk through walls with one `pos` jump (the step loop restarted from the old position) | HIGH | Each step continues from the last resolved spot; positions clamped inside the map | Jump of 2.86 m into a wall is corrected, potato stays inside |
| No rate limit: one socket could flood and stall every room | MEDIUM | ~40 messages/s with bursts of 60 per socket, then disconnect | 5,000 pings at once → socket cut off, server healthy |
| Unlimited rooms and sockets; sockets that never say hello stayed open | MEDIUM | Caps (`MAX_ROOMS` 500, `MAX_SOCKETS` 2000), 5 s hello timeout | Silent socket closed after 5.0 s |
| Room codes could be guessed by brute force | MEDIUM | Disconnect after 5 wrong codes | 6th wrong code → disconnected |
| Movement tolerance 30% over speed | LOW | Reduced to 15% | Online test re-run (below) |
| A carrier who disconnects and reconnects instantly retook the key it had dropped (found by the test-debugging agent) | Rule gap | The player who dropped the key cannot pick it up again for 5 s | Covered by the server code; the round-3 test now lets another potato take it first |

Checked and fine by the reviewer: malformed JSON of every kind, messages before hello, the 2 KB payload limit, 144-bit session tokens (no hijack), one dash / one trap enforcement, countdown and eliminated-player rules, host-only start, full-room / running-match refusals, room isolation, server-side key/escape decisions, memory cleanup, the origin check logic. Note: the origin check stops other websites, not scripts; `ALLOWED_ORIGINS` must be set when deployed.

### The Last Potato (horror)
| Check | Result | Evidence |
|---|---|---|
| Full run, chambers 1-6 | PASS (first attempt after the final tuning) | "YOU SURVIVED." 6/6 chambers, 2:46, spotted 2×, 5/5 marks, plate thrown, candle saved, disguise kept |
| Every challenge solvable | PASS | Correct key from the lock carving; plate lure + lever; candle maze by chalk arrows; valve named by the log (and pipe); pantry lever; code from marks 1, 3, 5 |
| Wrong choices end the run | PASS | Wrong key → "THE KEY SNAPPED IN THE LOCK."; wrong valve → "STEAM BURST!"; wrong code → "THE DOOR STAYED SHUT." |
| Capture ends the run | PASS | Several "CAUGHT." results during balancing |
| Vision respects walls | PASS | `sees()` true in the open, false through a stone wall |
| Hearing | PASS | Quiet sound 16 m away ignored; loud sound 8 m away → investigate at that exact spot; the thrown plate pulled him to the crash |
| Plate / candle / disguise only once | PASS | Second Q refused; the candle burns out and F cannot relight it; second and third C do nothing; disguise hides you at 3 m and ends after 6 s |
| Dialogs freeze the chef | PASS | Chef position unchanged with the code panel open |
| Esc cancels dialogs | PASS (after a fix) | Esc closes the confirm dialog without using the key and without pausing; Esc leaves the code panel |
| Restart resets the whole run | PASS | R → chamber 1, no items, no marks, 0 sightings |

Balancing done from these tests: counters now hide a potato; suspicion needs 30% awareness; 3 s grace at the start of every chamber; the kitchen chef is slower; the boiling chamber got cover and a sweep patrol away from the exit route; the last-door chef enters at 16 s and circles the statues.

### Regression
- Classic Escape full run still passes ("NOT TODAY, CHEF!").
- Local practice and practice-vs-AI still launch from the POTATO HUNT screen.
- `npm run build` (client + server type-check) passes; `DungeonBreak-Web.zip` 6.3 MB, `index.html` at the root, no server or test files inside.

### Bugs found and fixed in this part
1. A round result shown on a timer could overwrite the final scoreboard in a throttled tab → now scheduled on the game clock and cancelled by newer events.
2. Horror dialogs consumed Esc before checking it → Esc never cancelled.
3. The code confirm stayed on screen after a keyboard confirm.
4. Defeat stats said "6/6 chambers".
5. Reloading mid-match left you on the title screen → now rejoins after the first key press.

---

# Part 1: asset integration and visual upgrade

Tested on 2026-12-11 on macOS (Apple M4) in the Chromium-based browser built into the Claude desktop app, mostly at a 1280 × 720 viewport. Firefox, Safari, Edge and a real itch.io upload were **not** tested.

## How it was tested
- **Scripted play-tests** with `tests/playtest-harness.js` in the dev build. It sends real `keydown`/`keyup` events (the same listeners players trigger) and steps the real game loop. For speed, rendering was switched off during logic runs, then switched back on for screenshots.
- **Screenshots** of the menu, characters, rooms, arena, HUD and panels, rendered by the real renderer.
- **Production check**: `npm run build` → `npm run zip` → unzipped `DungeonBreak-Web.zip` into an empty folder → served it with a static server → loaded it in the browser. Someone also played this production build by hand in the pane (through to Room 3) during the check.
- I cannot hear audio in this environment. Sound tests check that files download, decode and are scheduled, **not how they sound**.

## Results

| Check | Result | Evidence |
|---|---|---|
| All imported models load | PASS | `assets.failed` is empty in dev; production: 77 model files requested, 0 failed |
| Textures and materials correct | PASS (visual) | Screenshots of all rooms, arena, menu and characters; KayKit, Poly Molly and Pixor textures render |
| Chef is animated | PASS | Rigged Poly Molly cook with `AnimationMixer`; clips idle/walk/run/carry/chop/wave confirmed present and switching with the pose; screenshots show posed limbs |
| Potato is animated | PASS (visual) | Pixor body with blinking, breathing mouth, expressions, run/dash/fear/celebrate poses |
| Movement responsive, collision works | PASS | All scripted routes walk; new props block movement (the walker was stopped by tables, the cauldron and the blade posts as expected) |
| Puzzles still work | PASS | Full single-player run after the dressing pass: rooms 1–6 solved → "NOT TODAY, CHEF!" (run 3 times during the session) |
| Single player completable | PASS | As above |
| Wrong choices still end the run | PASS | Cleaver lever → "YOU HAD ONE JOB." after the upgrade (all wrong branches were tested in the earlier report; puzzle code was not changed) |
| Only One rules enforced | PASS | One action per room (HUD 0/1, second Enter refused); one dash (second Space → still 0/1, error cue); one trap (second Right Shift → still 0/1) |
| Multiplayer works | PASS | Local: switch → "EXIT: OPEN!" → escape "NOT ON THE MENU!"; capture → "DINNER IS SERVED!"; trap placed with Right Shift, potato walked in with real keys → "STUCK!" and ~2 s stun; scores "P1 1 - 1 P2". AI mode: patrol → chase → capture, labelled "COMPUTER CONTROLLED" |
| Sound files load | PASS | 51 `.m4a` files fetched and decoded (`audio.samples.size` = 51), menu music loop playing, ambience switches to the throne-room bed in Room 6 |
| Sounds play correctly | NOT VERIFIED BY EAR | Playback calls return true and voices are scheduled; levels are peak-normalised, but the mix has not been listened to |
| Music loops | PARTIAL | Menu track set to loop and confirmed playing; loop seam not heard |
| Volume settings | PASS (state) | Sliders write to localStorage and the bus gains; loudness not heard |
| Pause / resume / restart | PASS | Esc pauses (timer frozen over 60 frames), Esc resumes, R restarts at 4:00 / room 1 / raw / 1 action |
| Menus functional | PASS | Splash → menu, Multiplayer → Local / AI, How to Play, Credits, back navigation |
| No missing-asset errors | PASS | No console errors in dev or production runs; production: 235 requests, 0 failed |
| Relative paths, no external requests | PASS | Production: 0 requests outside the page's own origin |
| Performance | PASS on this machine | Visible tab: 59–60 fps in Room 1 and in the arena during play (≈ 300 draw calls, ≈ 95 k triangles). Not measured on Low quality or on slower laptops |
| ZIP | PASS | `DungeonBreak-Web.zip` 6.3 MB, 209 entries, `index.html` at the root, no dot-files, no dev hook, harness not included |

## Bugs found and fixed during this upgrade
1. GLTFLoader strips `:` from bone names (`mixamorig:Head` → `mixamorigHead`), so the chef's hat, moustache, eyebrows and pan didn't attach. Fixed the lookup.
2. The chef's frying pan pointed sideways from the hand. Re-oriented to the bone's real axis, measured in the idle pose.
3. Menu scene: the chef silhouette was hidden behind a rubble prop and lined up behind the potato. Rubble removed, chef moved and backlit.
4. The menu tagline wrapped after adding "ONE ESCAPE". Spacing tightened.
5. `wall_half` turned out to be half width, not half height. Removed, and the arena parapet uses scaled KayKit walls.
6. 25 downloaded models, 7 icons, one divider and one sound were never used. Removed from the registry and the build.
7. A furniture model left in the registry after its file was deleted fell back to a stand-in box. Removed.

## Remaining placeholders (procedural, by design or for lack of a matching free model)
- Puzzle machines: levers, peeling wheel, mallet stump, brazier, hearth and heat seal, tanks and valves, the guillotine and scale, pedestals, the throne, portals. These are built from primitives in the game's palette.
- The arena's kitchen counters and central cauldron (procedural boxes and a lathe pot), now dressed with KayKit props on top.
- The potato's face and limbs are procedural on the Pixor body (as the brief asked: the model has no face).
- Potato squeaks, chef voice, magic, whoosh, heartbeat, sizzle and frying are synthesized (no suitable free recording was obtainable). So is the adaptive in-game score; the menu uses a recorded track.

## Not tested / known limitations
- Other browsers. Safari's AAC decoding should work, but it was not run.
- Real itch.io iframe focus and fullscreen.
- Listening tests for mix, loop seams and whether the chosen jingles fit (picked by measured pitch direction: rising for wins, falling for losses).
- The AI chef's trap and search behaviour in live play (code path exists; not observed in scripted runs).
- Low-quality mode frame rate; slower GPUs.
- Assets that could not be downloaded are listed in `ASSET_MANIFEST.md`.
