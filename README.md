# Pader City

A 3D open-world game set in **Paderborn, Germany**, that runs directly in the browser.

Walk, drive and explore a recreation of the real city centre — the Dom, the Rathaus,
Westernstraße, the Pader springs, the Hauptbahnhof and the university campus — built
from open geodata.

> Status: **Stage 1 — real Paderborn.** About 2.5 × 2 km of the city centre is in the
> game: real terrain, 9,000+ buildings, roads, pavements, squares and water, explored
> with a free camera. The playable character arrives in Stage 2.

## Play locally

Requires Node.js 20 or newer (22 recommended, see `.nvmrc`).

```bash
npm install
npm run dev
```

Open the printed URL (usually http://localhost:5173) and click to play.

### Controls (free camera)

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
public/assets/map/  generated map data (see "The map")
tools/map/          map data pipeline
```

### Engine design

- **Fixed-timestep loop.** Gameplay and physics advance in constant 1/60 s steps,
  independent of the display's refresh rate; rendering happens once per frame.
- **Systems.** Each feature (camera, environment, UI, later player and traffic) is a
  `GameSystem` with optional `fixedUpdate`, `update` and `dispose` hooks.
- **Streaming assets.** The city will be split into compressed glTF chunks that load as
  the player moves, keeping the first load small.

## The map

The city is generated from open data by the pipeline in `tools/map`:

| Data                                 | Source                       | Used for                          |
| ------------------------------------ | ---------------------------- | --------------------------------- |
| 3D building models (LoD2, CityGML)   | Geobasis NRW                 | Walls and roofs of every building |
| Digital terrain model (1 m, GeoTIFF) | Geobasis NRW                 | Ground shape                      |
| Digital orthophotos (WMS)            | Geobasis NRW                 | Ground texture                    |
| Roads, footways, squares, water      | OpenStreetMap (Overpass API) | Road surfaces, water, road graph  |

`npm run map:fetch` downloads the sources into `tools/data/raw/` (git-ignored) and
`npm run map:build` writes the game assets to `public/assets/map/`:

- `manifest.json` — map origin, bounds and the list of 250 m chunks
- `terrain/heights.bin.gz` — 2 m height grid of the whole area
- `chunks/*.glb` — buildings, roads and water per chunk (meshopt-compressed glTF)
- `ortho/*.jpg` — aerial photo per chunk
- `roads.json` — road network graph for traffic and navigation (Stage 4)

The **Build map data** GitHub Actions workflow runs the same two steps and commits the
result. It starts automatically when `tools/map` changes and can be started by hand from
the Actions tab. The area and resolutions are set in `tools/map/config.ts`.

In the game, `CityStreamer` loads the chunks within 700 m of the camera, builds the
ground from the height grid, and replaces the placeholder materials with procedural
facade, roof, asphalt, paving and water materials.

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

Map data:

- © OpenStreetMap contributors, available under the Open Database License (ODbL)
- Geobasis NRW, available under the Data licence Germany – Zero – Version 2.0

## License

[MIT](LICENSE)
