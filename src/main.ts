import { MathUtils, Vector3 } from 'three';
import WebGL from 'three/addons/capabilities/WebGL.js';
import { ObstacleField, newObstacleId, type Obstacle } from './ai/obstacles';
import { PedestrianSystem } from './ai/PedestrianSystem';
import { RoadGraph } from './ai/RoadGraph';
import { TrafficSystem } from './ai/TrafficSystem';
import { AudioSystem, type SoundState } from './audio/AudioSystem';
import { MissionSystem } from './game/MissionSystem';
import { MISSIONS, type MissionContext } from './game/missions';
import { StandingPerson } from './game/StandingPerson';
import { loadSettings, saveSettings, type Settings } from './game/storage';
import { Game } from './core/Game';
import { createRandom } from './core/random';
import type { GameSystem } from './core/GameSystem';
import { FreeFlyCamera } from './debug/FreeFlyCamera';
import { CityColliders } from './physics/CityColliders';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { FollowCamera } from './player/FollowCamera';
import { PlayerCharacter } from './player/PlayerCharacter';
import { PlayerController } from './player/PlayerController';
import { PLAYER } from './player/playerConfig';
import { DebugOverlay } from './ui/DebugOverlay';
import { Hud } from './ui/Hud';
import { Menu } from './ui/Menu';
import { Minimap, type MapMarker } from './ui/Minimap';
import { CAR_COLOURS, setCarLightLevel } from './vehicles/CarModel';
import { ChaseCamera } from './vehicles/ChaseCamera';
import { findParkingSpots } from './vehicles/parkedCars';
import type { Vehicle } from './vehicles/Vehicle';
import { CAR } from './vehicles/vehicleConfig';
import { VehicleSystem } from './vehicles/VehicleSystem';
import { formatClock, WEATHER_KINDS, type WeatherKind } from './world/atmosphere';
import { CityStreamer } from './world/CityStreamer';
import { Environment } from './world/Environment';
import { Rain } from './world/Rain';
import { StreetFurniture } from './world/StreetFurniture';
import { StreetLights } from './world/StreetLights';
import { Trees } from './world/Trees';
import type { MapFeatures, MapManifest, RoadNetwork } from './world/mapFormat';

/** Where the player starts: the paved square south of the cathedral (local east/north metres, heading in degrees). */
const SPAWN = { east: 8, north: -42, heading: 0 };

interface Viewpoint {
  east: number;
  north: number;
  height: number;
  heading: number;
  pitch: number;
}

function numbersFromUrl(name: string, count: number): number[] | undefined {
  const values = new URLSearchParams(window.location.search).get(name)?.split(',').map(Number);
  if (!values || values.length !== count || values.some((v) => !Number.isFinite(v))) return undefined;
  return values;
}

/**
 * Optional `?cam=east,north,height,headingDeg,pitchDeg`: start in the free
 * camera at that viewpoint (height above ground; heading 0 = north, 90 = east).
 */
function viewFromUrl(): Viewpoint | undefined {
  const values = numbersFromUrl('cam', 5);
  if (!values) return undefined;
  const [east, north, height, heading, pitch] = values as [number, number, number, number, number];
  return { east, north, height, heading, pitch };
}

/** Optional `?spawn=east,north,headingDeg` for the player start. */
function spawnFromUrl(): typeof SPAWN {
  const values = numbersFromUrl('spawn', 3);
  if (!values) return SPAWN;
  const [east, north, heading] = values as [number, number, number];
  return { east, north, heading };
}

/** Optional `?time=21.5` (hours) and `?weather=rain` URL parameters. */
function atmosphereFromUrl(): { time?: number; weather?: WeatherKind } {
  const params = new URLSearchParams(window.location.search);
  const time = Number(params.get('time'));
  const weather = params.get('weather');
  return {
    ...(params.has('time') && Number.isFinite(time) ? { time } : {}),
    ...((WEATHER_KINDS as readonly string[]).includes(weather ?? '')
      ? { weather: weather as WeatherKind }
      : {}),
  };
}

const WEATHER_NAMES: Record<WeatherKind, string> = {
  clear: 'Clear',
  cloudy: 'Cloudy',
  rain: 'Rain',
  fog: 'Fog',
};

function showFatalError(message: string): void {
  const box = document.createElement('div');
  box.className = 'fatal-error';
  box.textContent = message;
  document.body.appendChild(box);
}

const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

/** Number of cars parked around the start and how far out they are placed. */
const PARKED_CARS = { count: 14, radius: 260, spacing: 14, minDistance: 6 };

/** F2 switches between playing and the developer free camera (not while driving). */
class ModeSwitch implements GameSystem {
  readonly name = 'mode-switch';
  flying = false;
  vehicles: VehicleSystem | undefined;

  constructor(
    private readonly game: Game,
    private readonly player: PlayerController,
    private readonly follow: FollowCamera,
    private readonly fly: FreeFlyCamera,
  ) {}

  update(): void {
    if (this.game.input.wasPressed('F2') && !this.vehicles?.driving) this.setFlying(!this.flying);
  }

  setFlying(flying: boolean): void {
    this.flying = flying;
    this.player.active = !flying;
    this.follow.active = !flying;
    this.fly.enabled = flying;
    if (this.vehicles) this.vehicles.enabled = !flying;
    if (flying) {
      this.fly.syncFromCamera();
    } else {
      // Drop the player onto whatever is below the free camera (ground or roof).
      const { x, z } = this.game.camera.position;
      const surface = this.player.surfaceHeightAt(x, z);
      if (surface !== undefined) this.player.teleport(new Vector3(x, surface + 0.05, z));
      this.follow.snap(this.follow.yaw);
    }
  }
}

async function startPlaying(
  game: Game,
  city: CityStreamer,
  manifest: MapManifest,
  fly: FreeFlyCamera,
  overlay: Menu,
): Promise<{
  colliders: CityColliders;
  player: PlayerController;
  modes: ModeSwitch;
  physics: PhysicsWorld;
  follow: FollowCamera;
}> {
  const terrain = city.terrain;
  if (!terrain) throw new Error('Terrain is not loaded');
  const groundAt = (x: number, z: number) => city.groundHeightAt(x, z);

  overlay.setStatus('Loading physics and character…');
  const [physics, characterModel] = await Promise.all([
    PhysicsWorld.create(),
    game.assets.loadGLTF(PLAYER.modelUrl),
  ]);
  physics.addTerrain(terrain);

  const spawn = spawnFromUrl();
  const heading = MathUtils.degToRad(-spawn.heading);
  const target = {
    get feet(): Vector3 {
      return player.feet;
    },
    get isSprinting(): boolean {
      return player.isSprinting;
    },
  };
  const follow = new FollowCamera(game.camera, game.input, physics, target, groundAt);
  const player: PlayerController = new PlayerController(
    physics,
    game.input,
    new PlayerCharacter(characterModel),
    game.scene,
    () => follow.yaw,
    manifest.terrain.minHeight,
  );
  const spawnFeet = new Vector3(spawn.east, terrain.heightAt(spawn.east, spawn.north) + 0.05, -spawn.north);
  player.setSpawnPoint(spawnFeet);
  player.teleport(spawnFeet, heading);
  follow.snap(heading);

  // Movement runs before the physics step; cameras before streaming and shadows.
  game.addSystem(player, { before: fly.name });
  game.addSystem(follow, { before: fly.name });
  game.addSystem(physics, { before: fly.name });
  const colliders = game.addSystem(
    new CityColliders(
      city,
      physics,
      () => player.feet,
      () => manifest.chunkSize,
    ),
    { before: 'environment' },
  );
  const modes = game.addSystem(new ModeSwitch(game, player, follow, fly), { before: fly.name });
  return { colliders, player, modes, physics, follow };
}

/** Cars: driving, chase camera, HUD, and parked cars on real streets around the start. */
async function addVehicles(
  game: Game,
  city: CityStreamer,
  manifest: MapManifest,
  parts: { player: PlayerController; follow: FollowCamera; physics: PhysicsWorld; modes: ModeSwitch },
  hud: Hud,
): Promise<{ vehicles: VehicleSystem; network: RoadNetwork }> {
  const groundAt = (x: number, z: number) => city.groundHeightAt(x, z);
  const chase = new ChaseCamera(game.camera, game.input, parts.physics, groundAt);
  const vehicles = new VehicleSystem(
    parts.physics,
    game.scene,
    game.input,
    parts.player,
    parts.follow,
    chase,
    hud,
    groundAt,
  );
  // Car input before the physics step, car rendering before the cameras.
  game.addSystem(vehicles, { before: 'follow-camera' });
  game.addSystem(chase, { before: 'physics' });
  parts.modes.vehicles = vehicles;

  const response = await fetch(`/assets/map/${manifest.roads}`);
  if (!response.ok) throw new Error(`Road network not found (HTTP ${response.status})`);
  const network = (await response.json()) as RoadNetwork;

  const feet = parts.player.feet;
  const spots = findParkingSpots(network, { east: feet.x, north: -feet.z }, PARKED_CARS);
  let colour = 0;
  for (const spot of spots) {
    const ground = city.groundHeightAt(spot.east, -spot.north);
    const surface = parts.player.surfaceHeightAt(spot.east, -spot.north);
    // Skip spots where a building (or bridge) is in the way.
    if (ground === undefined || (surface !== undefined && surface > ground + 0.5)) continue;
    const position = new Vector3(spot.east, ground + CAR.groundOffset + 0.05, -spot.north);
    vehicles.spawn(position, spot.heading, CAR_COLOURS[colour++ % CAR_COLOURS.length] ?? 0xb9bdc2);
  }
  return { vehicles, network };
}

/** AI traffic and pedestrians on the real road network, aware of the player and the player's cars. */
async function addPeople(
  game: Game,
  city: CityStreamer,
  network: RoadNetwork,
  parts: { player: PlayerController; physics: PhysicsWorld },
  vehicles: VehicleSystem,
): Promise<{ traffic: TrafficSystem; pedestrians: PedestrianSystem }> {
  const terrain = city.terrain;
  if (!terrain) throw new Error('Terrain is not loaded');
  const groundAt = (east: number, north: number) => terrain.heightAt(east, north);
  const focus = (): [number, number] => [parts.player.feet.x, -parts.player.feet.z];

  const obstacles = new ObstacleField();
  const playerObstacle: Obstacle = {
    id: newObstacleId(),
    east: 0,
    north: 0,
    heading: 0,
    speed: 0,
    halfLength: 0.35,
    halfWidth: 0.35,
    kind: 'person',
  };
  obstacles.addProvider(() => {
    if (parts.player.isInVehicle) return [];
    playerObstacle.east = parts.player.feet.x;
    playerObstacle.north = -parts.player.feet.z;
    return [playerObstacle];
  });
  const vehicleIds = new WeakMap<Vehicle, number>();
  obstacles.addProvider(() =>
    vehicles.vehicles.map((vehicle) => {
      let id = vehicleIds.get(vehicle);
      if (id === undefined) {
        id = newObstacleId();
        vehicleIds.set(vehicle, id);
      }
      return {
        id,
        east: vehicle.position.x,
        north: -vehicle.position.z,
        heading: vehicle.heading,
        speed: vehicle.speed,
        halfLength: 2.2,
        halfWidth: 0.9,
        kind: 'car' as const,
      };
    }),
  );

  const character = await game.assets.loadGLTF(PLAYER.modelUrl);
  const traffic = new TrafficSystem(
    new RoadGraph(network, 'drive'),
    parts.physics,
    game.scene,
    obstacles,
    groundAt,
    focus,
  );
  const pedestrians = new PedestrianSystem(
    new RoadGraph(network, 'walk'),
    parts.physics,
    game.scene,
    obstacles,
    character,
    groundAt,
    focus,
  );

  // One obstacle snapshot per physics step, then the agents, then the physics step itself.
  game.addSystem(
    {
      name: 'obstacles',
      fixedUpdate: () => {
        obstacles.refresh();
      },
    },
    { before: 'physics' },
  );
  game.addSystem(traffic, { before: 'physics' });
  game.addSystem(pedestrians, { before: 'physics' });
  obstacles.refresh();
  traffic.populate();
  pedestrians.populate();
  return { traffic, pedestrians };
}

/** Missions, the minimap and the city map. */
async function addGameplay(
  game: Game,
  city: CityStreamer,
  manifest: MapManifest,
  network: RoadNetwork,
  parts: { player: PlayerController; physics: PhysicsWorld; modes: ModeSwitch },
  vehicles: VehicleSystem,
  hud: Hud,
  uiRoot: HTMLElement,
): Promise<MissionSystem> {
  const terrain = city.terrain;
  if (!terrain) throw new Error('Terrain is not loaded');
  const character = await game.assets.loadGLTF(PLAYER.modelUrl);
  const random = createRandom(Date.now() % 100000);
  const forward = new Vector3();
  const playerPosition = (): [number, number] => {
    const at = vehicles.driving?.position ?? parts.player.feet;
    return [at.x, -at.z];
  };

  const context: MissionContext = {
    playerPosition,
    onFoot: () => !vehicles.driving,
    car: () => (vehicles.driving ? { speed: vehicles.driving.speed } : undefined),
    cameraForward: () => {
      game.camera.getWorldDirection(forward);
      const length = Math.hypot(forward.x, forward.z) || 1;
      return [forward.x / length, -forward.z / length];
    },
    groundAt: (east, north) => terrain.heightAt(east, north),
    random,
    drive: new RoadGraph(network, 'drive'),
    walk: new RoadGraph(network, 'walk'),
    spawnCar: (east, north, heading, colour) => {
      vehicles.spawn(
        new Vector3(east, terrain.heightAt(east, north) + CAR.groundOffset + 0.05, -north),
        heading,
        colour,
      );
    },
    spawnPerson: () => new StandingPerson(game.scene, character),
    wasPressed: (code) => game.input.wasPressed(code),
    notify: (text) => {
      hud.notify(text);
    },
    flash: () => {
      hud.flash();
    },
  };

  const missions = game.addSystem(new MissionSystem(game.scene, context, hud));
  const colours = new Map(MISSIONS.map((def) => [def.id, `#${def.colour.toString(16).padStart(6, '0')}`]));
  const cameraDirection = new Vector3();
  game.addSystem(
    new Minimap(uiRoot, manifest, network, game.input, () => {
      const [east, north] = playerPosition();
      game.camera.getWorldDirection(cameraDirection);
      const markers: MapMarker[] = [];
      if (missions.active) {
        for (const target of missions.active.mission.objective().targets) {
          markers.push({ at: target.at, colour: '#ffd23f', label: target.label, kind: 'target' });
        }
      } else {
        for (const entry of missions.available) {
          markers.push({
            at: entry.at,
            colour: colours.get(entry.def.id) ?? '#fff',
            label: entry.def.title,
            kind: 'start',
          });
        }
      }
      return {
        east,
        north,
        heading: vehicles.driving?.heading ?? parts.player.heading,
        cameraHeading: Math.atan2(-cameraDirection.x, -cameraDirection.z),
        driving: vehicles.driving !== undefined,
        markers,
      };
    }),
  );
  // Missions only react to keys while the player is in control.
  game.addSystem({
    name: 'mission-gate',
    update: () => {
      missions.enabled = !parts.modes.flying;
    },
  });
  return missions;
}

function bootstrap(): void {
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  const uiRoot = document.querySelector<HTMLElement>('#ui-root');
  if (!canvas || !uiRoot) throw new Error('Game markup is missing (#game / #ui-root).');

  if (!WebGL.isWebGL2Available()) {
    showFatalError(
      'Pader City needs WebGL 2. Please use an up-to-date Chrome, Edge, Firefox or Safari ' +
        'and make sure hardware acceleration is enabled.',
    );
    return;
  }

  const game = new Game(canvas);
  const city = new CityStreamer(game.scene, game.renderer, game.camera, game.assets);
  const fly = game.addSystem(new FreeFlyCamera(game.camera, game.input, (x, z) => city.groundHeightAt(x, z)));
  fly.enabled = false;
  game.addSystem(city);
  const environment = game.addSystem(new Environment(game.scene, game.renderer, game.camera));
  const initialAtmosphere = atmosphereFromUrl();
  if (initialAtmosphere.time !== undefined) environment.hours = ((initialAtmosphere.time % 24) + 24) % 24;
  if (initialAtmosphere.weather) environment.setWeather(initialAtmosphere.weather, true);
  game.addSystem(
    new Rain(
      game.scene,
      game.camera,
      () => environment.conditions.rain,
      () => 0.25 + 0.75 * environment.conditions.daylight,
    ),
  );

  let status = (): string => '';
  const debugOverlay = game.addSystem(
    new DebugOverlay(uiRoot, game.renderer, game.camera, game.input, () => status()),
  );
  debugOverlay.setVisible(new URLSearchParams(window.location.search).has('debug'));
  const hud = new Hud(uiRoot);

  // Sound may only start after a user gesture; the "click to play" is one.
  let soundState = (): SoundState => ({
    daylight: environment.conditions.daylight,
    rain: environment.conditions.rain,
  });
  const audio = game.addSystem(new AudioSystem(game.input, () => soundState()));
  window.addEventListener('pointerdown', () => {
    audio.start();
  });

  // Settings (saved in the browser) and the pause menu.
  let missions: MissionSystem | undefined;
  const applySettings = (settings: Settings) => {
    game.input.sensitivity = settings.mouseSensitivity;
    audio.setVolume(settings.volume);
    const high = settings.quality === 'high';
    game.renderer.setPixelRatio(
      high ? Math.min(window.devicePixelRatio, 2) : Math.min(window.devicePixelRatio, 1),
    );
    game.renderer.setSize(window.innerWidth, window.innerHeight, false);
    game.renderer.shadowMap.enabled = high;
  };
  const settings = loadSettings();
  applySettings(settings);
  const startOverlay = new Menu(
    uiRoot,
    game.input,
    settings,
    {
      onSettings: (changed) => {
        applySettings(changed);
        saveSettings(changed);
      },
      onAbandonMission: () => missions?.abandon(),
      onPause: (paused) => {
        game.paused = paused;
        audio.setSuspended(paused);
      },
    },
    () => ({
      progress: missions?.progress ?? { money: 0, completed: {}, best: {} },
      missionActive: missions?.active !== undefined,
    }),
  );

  // Time and weather keys, and passing the conditions on to everything that reacts to them.
  const lighting: { streetLights?: StreetLights; vehicles?: VehicleSystem } = {};
  game.addSystem({
    name: 'atmosphere-control',
    update: () => {
      const input = game.input;
      if (input.wasPressed('KeyT')) {
        environment.advanceHours(input.isDown('ShiftLeft') || input.isDown('ShiftRight') ? -1 : 1);
      }
      if (input.wasPressed('KeyY')) environment.nextWeather();
      const { night, wetness } = environment.conditions;
      city.setConditions(night, wetness);
      setCarLightLevel(night);
      lighting.streetLights?.setNight(night);
      lighting.vehicles?.setNight(night);
      hud.setClock(`${formatClock(environment.hours)} · ${WEATHER_NAMES[environment.weather]}`);
    },
  });

  const attribution = document.createElement('div');
  attribution.className = 'attribution';
  uiRoot.appendChild(attribution);

  game.camera.position.set(SPAWN.east, 60, -SPAWN.north);
  game.start();

  const load = async (): Promise<void> => {
    startOverlay.setStatus('Loading map…');
    const manifest = await city.init();
    attribution.textContent = manifest.attribution.join(' · ');
    environment.setGroundLevel(manifest.terrain.minHeight - 1);

    const parts = await startPlaying(game, city, manifest, fly, startOverlay);
    const { colliders, player, modes } = parts;

    const view = viewFromUrl();
    if (view) {
      const ground = city.groundHeightAt(view.east, -view.north) ?? 0;
      game.camera.position.set(view.east, ground + view.height, -view.north);
      game.camera.rotation.set(MathUtils.degToRad(view.pitch), -MathUtils.degToRad(view.heading), 0, 'YXZ');
      modes.setFlying(true);
    }

    await new Promise<void>((resolve) => {
      const stop = city.onProgress(({ loaded, wanted }) => {
        startOverlay.setStatus(`Loading Paderborn… ${loaded} / ${wanted}`);
        if (loaded >= wanted) {
          stop();
          resolve();
        }
      });
    });

    // Make the buildings around the spawn solid, and let one physics step
    // register them before checking the spawn point is not inside one.
    colliders.buildAllNear();
    await nextFrame();
    await nextFrame();
    if (!modes.flying) player.settleOnSurface();

    startOverlay.setStatus('Parking cars…');
    const { vehicles, network } = await addVehicles(game, city, manifest, { ...parts, modes }, hud);
    const terrain = city.terrain;
    if (terrain) {
      lighting.streetLights = game.addSystem(
        new StreetLights(game.scene, game.camera, network, (east, north) => terrain.heightAt(east, north)),
      );
    }
    lighting.vehicles = vehicles;
    soundState = () => {
      const driving = vehicles.driving;
      const base = { daylight: environment.conditions.daylight, rain: environment.conditions.rain };
      if (!driving) return base;
      const velocity = driving.physics.body.linvel();
      const heading = driving.heading;
      const slip = Math.abs(velocity.x * Math.cos(heading) - velocity.z * Math.sin(heading));
      return { ...base, driving: { speed: Math.abs(driving.speed), throttle: driving.input.throttle, slip } };
    };
    if (manifest.features) {
      startOverlay.setStatus('Planting trees…');
      const response = await fetch(`/assets/map/${manifest.features}`);
      if (response.ok) {
        const features = (await response.json()) as MapFeatures;
        game.addSystem(new Trees(game.scene, game.camera, features, parts.physics));
        new StreetFurniture(game.scene, features, parts.physics);
      }
    }
    startOverlay.setStatus('Bringing the streets to life…');
    const { traffic, pedestrians } = await addPeople(game, city, network, parts, vehicles);

    startOverlay.setStatus('Preparing missions…');
    missions = await addGameplay(game, city, manifest, network, { ...parts, modes }, vehicles, hud, uiRoot);
    status = () => {
      const world =
        `chunks ${city.loadedCount} · colliders ${colliders.activeCount}\n` +
        `parked ${vehicles.vehicles.length} · traffic ${traffic.cars.length} · people ${pedestrians.people.length}`;
      if (modes.flying) return `free camera · ${fly.currentSpeed.toFixed(0)} m/s · ${world}`;
      if (vehicles.driving) return `driving ${(vehicles.driving.speed * 3.6).toFixed(0)} km/h · ${world}`;
      return (
        `on foot ${player.speed.toFixed(1)} m/s${player.isWalking ? ' (walk)' : ''}` +
        `${player.isGrounded ? '' : ' · airborne'} · ${world}`
      );
    };

    // `?debug` exposes the main objects in the browser console for tinkering.
    if (new URLSearchParams(window.location.search).has('debug')) {
      Object.assign(window, {
        paderCity: {
          game,
          city,
          player,
          vehicles,
          traffic,
          pedestrians,
          modes,
          fly,
          environment,
          missions,
          physics: parts.physics,
        },
      });
    }

    startOverlay.setStatus(manifest.name);
    startOverlay.setReady();
  };

  load().catch((error: unknown) => {
    console.error(error);
    fly.enabled = true;
    fly.syncFromCamera();
    startOverlay.setStatus('Map data is not available. Run “npm run map” to build it.');
    startOverlay.setReady('Explore anyway');
  });

  // Clean up on hot reload during development so contexts and listeners do not pile up.
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      startOverlay.dispose();
      hud.dispose();
      audio.dispose();
      attribution.remove();
      game.dispose();
    });
  }
}

try {
  bootstrap();
} catch (error) {
  console.error(error);
  showFatalError('Pader City failed to start. See the browser console for details.');
}
