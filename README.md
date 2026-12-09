# Pader City

A 3D open-world game set in **Paderborn, Germany**, that runs directly in the browser.

Walk, drive and explore a recreation of the real city centre — the Dom, the Rathaus,
Westernstraße, the Pader springs, the Hauptbahnhof and the university campus — built
from open geodata.

> Status: **Stage 0 — project setup.** The current build is a test world used to tune
> rendering and controls before the real map is imported.

## Play locally

Requires Node.js 20 or newer (22 recommended, see `.nvmrc`).

```bash
npm install
npm run dev
```

Open the printed URL (usually http://localhost:5173) and click to play.

### Controls (test world)

| Input       | Action                   |
| ----------- | ------------------------ |
| Mouse       | Look around              |
| W A S D     | Move                     |
| Space / C   | Up / down                |
| Shift       | Move faster              |
| Mouse wheel | Change movement speed    |
| F3          | Toggle performance stats |
| Esc         | Pause                    |

## Scripts

| Command             | Description                                   |
| ------------------- | --------------------------------------------- |
| `npm run dev`       | Start the dev server with hot reload          |
| `npm run build`     | Type-check and build for production (`dist/`) |
| `npm run preview`   | Serve the production build locally            |
| `npm run lint`      | Run ESLint                                    |
| `npm run typecheck` | Run the TypeScript compiler only              |
| `npm run format`    | Format all files with Prettier                |

## Tech stack

All tools are free and open source.

- **[three.js](https://threejs.org)** — WebGL 2 rendering
- **TypeScript** + **[Vite](https://vite.dev)** — language and build tool
- **Rapier** — physics for the character and vehicles (from Stage 2)
- **Open geodata NRW** — 3D building models (LoD2), terrain model and aerial imagery
- **OpenStreetMap** — roads, footpaths and traffic signals
- **Blender** and **Mixamo** — character models and animations
- **Vercel** — hosting

## Project structure

```
src/
  core/      game loop, renderer, input, asset loader
  world/     terrain, buildings, roads
  player/    character controller
  vehicles/  car physics
  ai/        traffic and pedestrians
  ui/        HUD, menus, overlays
  debug/     developer tools (free-fly camera)
public/assets/  compressed models and textures
tools/          map data import scripts
```

### Engine design

- **Fixed-timestep loop.** Gameplay and physics advance in constant 1/60 s steps,
  independent of the display's refresh rate; rendering happens once per frame.
- **Systems.** Each feature (camera, environment, UI, later player and traffic) is a
  `GameSystem` with optional `fixedUpdate`, `update` and `dispose` hooks.
- **Streaming assets.** The city will be split into compressed glTF chunks that load as
  the player moves, keeping the first load small.

## Roadmap

| Stage | Branch                | Goal                                                      | Status  |
| ----- | --------------------- | --------------------------------------------------------- | ------- |
| 0     | `stage-0/setup`       | Project setup, engine core, test world, CI, Vercel config | ✅ Done |
| 1     | `stage-1/world`       | Real Paderborn terrain, buildings and roads               | Planned |
| 2     | `stage-2/player`      | Third-person character with animations and follow camera  | Planned |
| 3     | `stage-3/vehicles`    | Drivable car, entering/exiting, driving physics           | Planned |
| 4     | `stage-4/traffic-npc` | Traffic on the real road network, pedestrians             | Planned |
| 5     | `stage-5/atmosphere`  | Day/night cycle, weather, city sounds, landmark detail    | Planned |
| 6     | `stage-6/gameplay`    | HUD, minimap, missions                                    | Planned |
| 7     | `stage-7/polish`      | Performance, menus, save/load                             | Planned |

Each stage is developed on its own branch and merged into `main` when complete.

## Deployment

The project deploys to Vercel as a static site. Import the repository at
[vercel.com/new](https://vercel.com/new); the settings in `vercel.json` are picked up
automatically and every push to `main` triggers a new deployment.

## Data attribution

Map data used from Stage 1 onwards:

- © OpenStreetMap contributors, available under the Open Database License (ODbL)
- Geobasis NRW, available under the Data licence Germany – Zero – Version 2.0

## License

[MIT](LICENSE)
