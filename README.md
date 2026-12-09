# Pader City

A 3D open-world game set in **Paderborn, Germany**, that runs directly in the browser.

Walk, drive and explore a recreation of the real city centre — the Dom, the Rathaus,
Westernstraße, the Pader springs, the Hauptbahnhof and the university campus — built
from open geodata.

> **Version 1.0.** About 2.5 × 2 km of Paderborn's city centre, built from open data: real
> terrain, 9,000+ buildings, roads, squares, water and 3,500 trees. Explore on foot or by
> car among AI traffic and pedestrians, through day, night and changing weather, and earn
> money in four missions.

|                                                            |                                                                            |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| ![The Dom and the old town](docs/screenshots/dom.jpg)      | ![Night with glowing windows and street lamps](docs/screenshots/night.jpg) |
| ![Driving past the Dom](docs/screenshots/driving.jpg)      | ![AI traffic](docs/screenshots/traffic.jpg)                                |
| ![Rain](docs/screenshots/rain.jpg)                         | ![Photo hunt mission with minimap](docs/screenshots/mission.jpg)           |
| ![Paderquellgebiet](docs/screenshots/paderquellgebiet.jpg) | ![City map](docs/screenshots/city-map.jpg)                                 |

## Play locally

Requires Node.js 20 or newer (22 recommended, see `.nvmrc`).

```bash
npm install
npm run dev
```

Open the printed URL (usually http://localhost:5173) and click to play.

### Controls

| Input       | Action                                                      |
| ----------- | ----------------------------------------------------------- |
| W A S D     | Move (relative to the camera)                               |
| Mouse       | Look around                                                 |
| Shift       | Sprint                                                      |
| Space       | Jump                                                        |
| C           | Toggle walking / running                                    |
| F           | Get in / out of a car                                       |
| T / Shift+T | Clock forward / back one hour                               |
| Y           | Next weather (clear → cloudy → rain → fog)                  |
| E           | Start a mission (in a coloured light beam)                  |
| P           | Take a photo (photo hunt)                                   |
| M           | City map                                                    |
| N           | Sound on / off                                              |
| Mouse wheel | Camera distance                                             |
| F2          | Developer free camera; press again to drop the player there |
| F3          | Toggle performance stats                                    |
| Esc         | Pause menu (settings, controls, progress)                   |

In a car: W accelerate, S brake / reverse, A / D steer, Space handbrake, R put the car
back on its wheels. In the free camera, Space / C move up and down, Shift is faster and
the wheel changes speed.

URL options (positions in metres from the cathedral; heading 0 = north, 90 = east):

- `?spawn=east,north,heading` — player start, e.g. `?spawn=900,-1150,150` at the university
- `?cam=east,north,height,heading,pitch` — start in the free camera at a viewpoint,
  e.g. `?cam=900,-1150,60,150,-20`
- `?time=21.5&weather=rain` — start at a time of day (hours) and in a weather
  (`clear`, `cloudy`, `rain`, `fog`)
- `?debug` — exposes `paderCity` (game, player, vehicles, traffic, pedestrians, physics) in the
  browser console
- `?citymesh` — preview of the photo-textured 3D mesh of the real city (3D-Mesh NW by
  Geobasis NRW), streamed live from the state's I3S scene service in place of the simple
  terrain and buildings

## Scripts

| Command                    | Description                                   |
| -------------------------- | --------------------------------------------- |
| `npm run dev`              | Start the dev server with hot reload          |
| `npm run build`            | Type-check and build for production (`dist/`) |
| `npm run preview`          | Serve the production build locally            |
| `npm run lint`             | Run ESLint                                    |
| `npm run typecheck`        | Run the TypeScript compiler only              |
| `npm run format`           | Format all files with Prettier                |
| `npm test`                 | Run unit tests                                |
| `npm run map`              | Download open data and rebuild the map        |
| `npm run assets:character` | Rebuild the player character model            |

## Tech stack

All tools are free and open source.

- **[three.js](https://threejs.org)** — WebGL 2 rendering
- **TypeScript** + **[Vite](https://vite.dev)** — language and build tool
- **[Rapier](https://rapier.rs)** — physics (WebAssembly)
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
  ai/        road graph, route following, traffic and pedestrians
  ui/        HUD, minimap, menus, overlays
  game/      missions, markers, saved progress and settings
  audio/     synthesised sound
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
- `features.json` — trees and street furniture (benches, bollards, bus stops)

The **Build map data** GitHub Actions workflow runs the same two steps and commits the
result. It starts automatically when `tools/map` changes and can be started by hand from
the Actions tab. The area and resolutions are set in `tools/map/config.ts`.

In the game, `CityStreamer` loads the chunks within 700 m of the camera, builds the
ground from the height grid, and replaces the placeholder materials with procedural
facade, roof, asphalt, paving and water materials.

## Player

- `PlayerController` moves a capsule with Rapier's kinematic character controller
  (slopes up to 45°, 35 cm steps, snapping to the ground) at the fixed 60 Hz rate; the
  model is interpolated between physics steps for smooth rendering at any refresh rate.
- `PlayerCharacter` blends the idle, walk and run animations by speed and matches their
  playback rate to the ground speed so the feet do not slide.
- `FollowCamera` orbits over the shoulder and pulls in when a wall is behind the player.
- `CityColliders` turns the buildings within ~300 m of the player into triangle-mesh
  colliders, one chunk per frame, and removes them again as the player moves on.

The character model is prepared by `npm run assets:character` (see
`tools/assets/character.ts`), which downloads it, keeps the Idle / Walk / Run clips and
compresses it to `public/assets/characters/player.glb`. To use your own character, export
it from [Mixamo](https://www.mixamo.com) with those three clips and point the script at it.

## Vehicles

- `VehiclePhysics` is a rear-wheel-drive car on Rapier's ray-cast vehicle controller:
  1,350 kg chassis with a low centre of mass, four suspended wheels, engine, brakes,
  speed-sensitive steering and a handbrake that lets the rear slide (0–100 km/h in about
  7 s, top speed about 125 km/h).
- `CarModel` builds the car from code (body, glass, lights, Paderborn "PB" plates, wheels),
  merged per material so each car costs only a few draw calls; paint colours vary.
- `ChaseCamera` swings behind the car, follows the direction of travel when reversing,
  lets you look around with the mouse and recentres afterwards.
- Parked cars are placed at the kerb of real streets near the start, on the right-hand
  side, half on the pavement and facing along the street (`findParkingSpots` in
  `parkedCars.ts`), which leaves the lane free for traffic.

## Traffic and pedestrians

Both use the road graph exported by the map pipeline (`roads.json`), built into a
`RoadGraph` for driving (lanes on the right, one-way streets, German default speed limits)
or for walking (footpaths, steps, squares and the pavements of quieter streets).
`RouteFollower` turns a route through the graph into a smooth path: each edge is offset
to its lane and corners are rounded with curves, planned ~40 m ahead.

- **Traffic** (`TrafficSystem`): up to 16 cars within ~250 m of the player. Speed comes
  from the street's limit, the driver's temperament and the next corner; distance to the
  car, person or player ahead is kept with the Intelligent Driver Model. At junctions cars
  give way to one that is closer to the junction, with a fixed tie-break so waiting cars
  never block each other for long. Cars are kinematic bodies, so you can bump into them.
  A headless 9-minute simulation over three parts of the city had no stuck cars.
- **Pedestrians** (`PedestrianSystem`): up to 26 people within ~150 m, with varied
  clothing tints, sizes and walking speeds. They wait for cars, step aside from a fast car
  coming at them, and block the player on foot.
- Agents are spawned out of sight and recycled as the player moves.

## Day, night and weather

- **Clock**: a day lasts 24 real minutes. The sun follows its real path over Paderborn
  (51.7° N) in late spring, so it rises in the east-north-east, stands about 50° high at
  1:25 pm and sets in the west-north-west; a moon light and stars take over at night.
- **Weather**: clear, cloudy, rain and fog blend into each other over ~25 s and change by
  themselves every 6–12 minutes. Each sets the sky haze, an overcast cloud layer, sunlight,
  fog distance and how wet the streets get. Rain is drawn as GPU-animated streaks around
  the camera; wet roads, pavements and roofs turn darker and reflect the sky, and dry
  again slowly after the rain.
- **Night lighting**: a random share of windows lights up (different per window), about
  2,400 street lamps along real streets switch on at dusk with pools of light on the
  ground, the six nearest lamps cast real light, cars' head- and tail-lights brighten and
  the car you drive gets a headlight beam.
- **Sound** (`AudioSystem`): everything is synthesised with the Web Audio API — a city
  rumble, birds on dry days, rain (muffled inside a car), an engine whose pitch follows a
  five-speed automatic gearbox, and tyre squeal when the car slides.
- The sky is re-rendered into the environment map whenever it changes noticeably, so
  reflections and ambient light always match the sky.

## Scenery details

- **Trees**: mapped single trees and avenues from OpenStreetMap, plus trees scattered
  through parks, gardens, cemeteries and woods by density (dense in woods, sparse on
  lawns), never on roads, in buildings or in water. Two procedural species (broadleaf and
  conifer), instanced in 250 m cells that are culled by distance, with per-tree size,
  rotation and tint, and solid trunks.
- **Road markings**: dashed centre lines on main two-way streets (German 3 m dash / 6 m
  gap), kept clear of junctions, and zebra crossings where OSM maps a marked crossing.
- **Landmarks**: buildings inside OSM outlines of churches and the town hall — the Dom,
  the Gaukirche, the Rathaus and others — are built in sandstone with tall pointed windows
  and slate roofs instead of plaster and tiles.
- **Street furniture**: benches, bollards and bus stops (with the German green "H" sign),
  instanced, aligned with the nearest street and solid.
- **Water** has gently moving ripples that reflect the sky.

## Gameplay

Coloured light beams mark where missions start; walk or drive into one and press **E**.

| Mission             | Start         | Goal                                                                               |
| ------------------- | ------------- | ---------------------------------------------------------------------------------- |
| Food delivery       | Westernstraße | Deliver a hot order to a random address 0.5–1.1 km away, before the timer runs out |
| Taxi!               | Hauptbahnhof  | Take the waiting taxi, pick up the passenger and drive them to the Dom             |
| Late for the exam   | Rathaus       | Run to the university in 7 minutes — on foot only                                  |
| Landmark photo hunt | Domplatz      | Photograph (P) the Dom, Rathaus, Paderquellgebiet and Hauptbahnhof                 |

Rewards depend on the time left. Money, passed missions and best times are saved in the
browser. A yellow beam and minimap marker always show the current target.

- `MissionSystem` runs one mission at a time (start markers, objective panel, timer,
  pass/fail banner, rewards); each mission is a small class in `game/missions.ts`.
- `Minimap` renders the real road network once into a canvas; the minimap rotates with
  the camera and zooms out while driving, and **M** opens the full city map with labels.
- The pause menu (**Esc**) pauses the world and sound, and has settings (volume, mouse
  sensitivity, graphics quality), controls and progress; settings are saved too.

## Performance

- **Fast start**: the shell (renderer, sky, menu, map streaming) loads first; the gameplay
  code and the physics engine are a separate chunk that downloads while the first map
  chunks stream in. Roads, trees, the character and physics load in parallel.
- **Dynamic resolution**: if frames take longer than ~28 ms, the render resolution drops
  in steps (down to 55 %) and climbs back when there is headroom.
- **Quality setting**: _High_ has shadows and full sharpness; _Low_ turns shadows off and
  renders at 1× pixel ratio. _Glow at night_ adds bloom around lamps, windows and car
  lights after dusk (high quality only; skipped by day, when it would only cost time).
- Instancing keeps lamps, trees and street furniture to a handful of draw calls; map
  chunks, building colliders, traffic and pedestrians only exist near the player.
- `?fixed-resolution` turns dynamic resolution off (useful for screenshots and testing).

## Roadmap

| Stage | Branch                 | Goal                                                      | Status  |
| ----- | ---------------------- | --------------------------------------------------------- | ------- |
| 0     | `stage-0/setup`        | Project setup, engine core, test world, CI, Vercel config | ✅ Done |
| 1     | `stage-1/world`        | Real Paderborn terrain, buildings and roads               | ✅ Done |
| 2     | `stage-2/player`       | Third-person character with animations and follow camera  | ✅ Done |
| 3     | `stage-3/vehicles`     | Drivable car, entering/exiting, driving physics           | ✅ Done |
| 4     | `stage-4/traffic-npc`  | Traffic on the real road network, pedestrians             | ✅ Done |
| 5a    | `stage-5a/day-weather` | Day/night cycle, weather, night lighting, sound           | ✅ Done |
| 5b    | `stage-5b/details`     | Trees, road markings, landmark detail                     | ✅ Done |
| 6     | `stage-6/gameplay`     | HUD, minimap, missions                                    | ✅ Done |
| 7     | `stage-7/polish`       | Performance, menus, save/load                             | ✅ Done |

Each stage is developed on its own branch and merged into `main` when complete.

## Deployment

The project deploys to Vercel as a static site. Import the repository at
[vercel.com/new](https://vercel.com/new); the settings in `vercel.json` are picked up
automatically and every push to `main` triggers a new deployment.

Caching: the hashed JavaScript and CSS bundles are cached for a year; the map and
character files keep their names between rebuilds, so they are cached for an hour (and
served stale while revalidating for a week), which lets a rebuilt map reach players
quickly.

## Data attribution

Map data:

- © OpenStreetMap contributors, available under the Open Database License (ODbL)
- Geobasis NRW, available under the Data licence Germany – Zero – Version 2.0

## Credits

- Player character: "Soldier" from the
  [three.js examples](https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf),
  rigged and animated with Mixamo.

## License

[MIT](LICENSE)
