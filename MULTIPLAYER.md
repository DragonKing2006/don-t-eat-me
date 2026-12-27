# Potato Hunt — online multiplayer server

The browser game (the itch.io ZIP) and the multiplayer server are **two separate things**. Uploading `DungeonBreak-Web.zip` to itch.io does **not** host the server: itch.io only serves static files. The server must run somewhere that keeps WebSocket connections open.

## What the server does (it is authoritative)

`server/index.ts` (Node.js 24+, which runs TypeScript directly; one dependency: `ws`). It decides everything that matters, and clients only send input:

- lobbies with 4-letter room codes, 2–6 players, ready flags, host start, full-room and match-in-progress refusals, host hand-over
- one random chef per round (never the same player twice in a row when avoidable), a different potato character for everyone else
- the map for each round (prison → kitchen → crypt), spawns, the 180 s timer
- movement checks: every position update is limited by a speed budget and stepped through the same collision code the game uses, so walls and speed limits cannot be cheated; the client gets a correction when it disagrees
- captures (distance on server positions), the one trap, the one dash per potato, the exit ward that stops chef camping
- the one Mini Potato: secret spawn (one of three per map), pickup by touch (messages are processed one at a time, so it can never be held twice), drop on capture or disconnect, clues if nobody finds it
- escapes, round winners, scores by player session, and the final winner (most rounds; ties go to the tied player who won the most recent round)
- disconnects: a dropped player keeps their seat for 20 s (`RECONNECT_GRACE`), the key never leaves with them, empty rooms are deleted

The code it shares with the browser lives in `src/shared/` (maps, grid parser, rules, message types) and `src/systems/Collision.ts`.

## Run it locally (no hosting needed)

```bash
npm install
```

```bash
npm run server
```

```bash
npm run dev
```

`npm run dev` connects to `ws://<the page's host>:8787` by itself. Open the game in two or more browser tabs (or on other devices on your network via `http://<your-computer-ip>:5199`), choose **POTATO HUNT → CREATE ROOM** in one and **JOIN ROOM** with the code in the others.

Automated check with 2–6 real WebSocket clients playing a full match on the real maps (takes about 4 minutes):

```bash
node tests/online.check.ts
```

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | 8787 | Port to listen on (hosts usually set this for you) |
| `ALLOWED_ORIGINS` | *(empty = allow any)* | Comma list of page origins allowed to connect. `*.itch.zone` style wildcards work. For itch.io use `*.itch.zone,*.itch.io` (itch.io serves HTML5 games from `html-classic.itch.zone`) |
| `ROUND_SECONDS` | 180 | Round length |
| `RECONNECT_GRACE` | 20 | Seconds a dropped player keeps their seat |
| `MAX_ROOMS` | 500 | Rooms allowed at once ("THE SERVER IS FULL" after that) |
| `MAX_SOCKETS` | 2000 | Connections allowed at once |

Built-in protection: about 40 messages per second per connection, a 5 s limit to say hello, disconnection after 5 wrong room codes, a 2 KB message limit, and per-room error isolation.

`GET /health` returns `{"ok":true,"rooms":…,"players":…}` for health checks.

## Point the game at your server

The production build never falls back to localhost. Set the address at build time:

```bash
echo "VITE_MULTIPLAYER_URL=wss://YOUR-SERVER-HOST" > .env.production
```

```bash
npm run build && npm run zip
```

Use `wss://` (secure) for any page served over HTTPS, which includes itch.io. For quick tests you can also add `?server=wss://YOUR-SERVER-HOST` to the game page's address. A build without an address shows "This build has no multiplayer server set" on the POTATO HUNT screen, and the offline modes keep working.

## Free hosting: Render (deployed)

Render's free web services support WebSockets. Its current docs say a free service sleeps after 15 minutes without HTTP requests **or WebSocket messages**, takes about a minute to wake on the next connection, and may be restarted at any time ([free plan docs](https://render.com/docs/free), [WebSockets on Render](https://render.com/docs/websocket), [changelog, Feb 2026](https://render-www.onrender.com/changelog/free-web-services-now-remain-active-while-receiving-websocket-messages)). That is fine for a game-jam demo; a restart ends running matches.

Steps (needs a Render account and the project in a GitHub/GitLab repository):

1. Push this project to a repository.
2. In Render: **New → Blueprint**, pick the repository. `render.yaml` creates the `dungeon-break-server` web service (Node 24, `npm ci --omit=dev`, `node server/index.ts`, health check `/health`, itch.io origins allowed).
3. When it is live, open `https://<service>.onrender.com/health` to check it answers.
4. Build the game with `VITE_MULTIPLAYER_URL=wss://<service>.onrender.com` and upload the ZIP to itch.io.
5. The first player after a quiet spell waits about a minute while the server wakes; the game shows "CONNECTING..." meanwhile.

**Status:** the server runs on Render's free plan as `dungeon-break-server` (`wss://dungeon-break-server.onrender.com`), and the GitHub Pages build connects to it. The automated 2–6 player test passes against a local server; a full match between several people on the public server has not been recorded as tested. Other options: any VPS or always-on Node host that allows WebSockets works with `npm ci --omit=dev && node server/index.ts` behind HTTPS.

## Local practice modes

The POTATO HUNT screen also offers **LOCAL PRACTICE** (two players, one keyboard) and **PRACTICE VS COMPUTER CHEF**. Both are offline and labelled as such; they are the original Catch the Potato modes.
