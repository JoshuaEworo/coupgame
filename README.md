# Coup

A browser fan game of *Coup* (Rikki Tahta / Indie Boards & Cards). Practice against bots,
or open a private room and play with friends online.

## Run it locally

```bash
npm install
npm start          # builds the page and serves everything at http://localhost:8888
```

Open two browser windows (one normal, one private) to try an online room with yourself.
`npm start` keeps rooms in memory, so they reset when you stop it.

To run it exactly the way Netlify does, use the Netlify CLI (version 27.17.0 or later):

```bash
npm i -g netlify-cli
netlify dev
```

## Deploy

Deploy from this folder with the Netlify CLI. Don't drag and drop `dist/`: the online rooms
server only exists when Netlify runs the build.

```bash
netlify login
netlify link          # first time only: pick your existing Coup site to keep its address
netlify deploy        # draft deploy with its own preview link, to check first
netlify deploy --prod # publish to the live site
```

Or push this folder to a GitHub repo and connect it to the site in Netlify
(Site configuration → Build & deploy). Every push then deploys automatically.

## Tests

```bash
npm test             # server: rooms, joining, seats, host controls, a full bot game
```

## How it fits together

| Path | What it is |
| --- | --- |
| `src/index.html` | The whole game page: table, cards, UI, practice mode. |
| `src/game/engine.cjs` | The rules. Shared by the page and the server so they can't disagree. |
| `src/game/bots.cjs` | Bot decisions (Relaxed and Sharp). Shared the same way. |
| `scripts/build.mjs` | Builds `dist/index.html` by inlining the shared game code into the page. |
| `netlify/server/` | The online rooms server (Netlify Server): create/join over HTTP, play over a WebSocket at `/api/socket`. |
| `netlify.toml` | Build settings and the `/api/*` route to the server. |

Online rooms are saved to Netlify Blobs, so a table survives the server restarting. Rooms
are deleted after 24 hours without activity. Each player is only ever sent their own hidden
cards.
