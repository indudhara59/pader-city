import { MathUtils } from 'three';
import WebGL from 'three/addons/capabilities/WebGL.js';
import { AudioSystem, type SoundState } from './audio/AudioSystem';
import { Game } from './core/Game';
import { FreeFlyCamera } from './debug/FreeFlyCamera';
import type { Gameplay } from './gameplay';
import { loadSettings, saveSettings, type Settings } from './game/storage';
import { DebugOverlay } from './ui/DebugOverlay';
import { Hud } from './ui/Hud';
import { Menu } from './ui/Menu';
import { setCarLightLevel } from './vehicles/CarModel';
import { formatClock, WEATHER_KINDS, type WeatherKind } from './world/atmosphere';
import { CityStreamer } from './world/CityStreamer';
import { Environment } from './world/Environment';
import { CityMeshStreamer } from './world/mesh/CityMeshStreamer';
import { Rain } from './world/Rain';

/** First view while loading: above the Domplatz. */
const LOADING_VIEW = { east: 8, north: -42, height: 60 };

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

  // Photo-textured 3D mesh of the real city (Geobasis NRW), streamed live.
  // Preview while it is being integrated: enable with ?citymesh.
  let cityMesh: CityMeshStreamer | undefined;
  const wantCityMesh = new URLSearchParams(window.location.search).has('citymesh');

  // Settings (saved in the browser) and the pause menu.
  let gameplay: Gameplay | undefined;
  const applySettings = (settings: Settings) => {
    game.input.sensitivity = settings.mouseSensitivity;
    audio.setVolume(settings.volume);
    game.setQuality(settings.quality, settings.glow);
    cityMesh?.setQuality(settings.quality);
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
      onAbandonMission: () => gameplay?.missions.abandon(),
      onPause: (paused) => {
        game.paused = paused;
        audio.setSuspended(paused);
      },
      onResetProgress: () => gameplay?.missions.resetProgress(),
    },
    () => ({
      progress: gameplay?.missions.progress ?? { money: 0, completed: {}, best: {} },
      missionActive: gameplay?.missions.active !== undefined,
    }),
  );

  // Time and weather keys, and passing the conditions on to everything that reacts to them.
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
      cityMesh?.setDaylight(environment.conditions.daylight);
      setCarLightLevel(night);
      gameplay?.streetLights?.setNight(night);
      gameplay?.vehicles.setNight(night);
      game.setNight(night);
      hud.setClock(`${formatClock(environment.hours)} · ${WEATHER_NAMES[environment.weather]}`);
    },
  });

  const attribution = document.createElement('div');
  attribution.className = 'attribution';
  uiRoot.appendChild(attribution);

  game.camera.position.set(LOADING_VIEW.east, LOADING_VIEW.height, -LOADING_VIEW.north);
  game.camera.rotation.set(MathUtils.degToRad(-12), 0, 0, 'YXZ');
  game.start();

  // The gameplay chunk (with the physics engine) downloads while the map starts streaming.
  const gameplayModule = import('./gameplay');

  const load = async (): Promise<void> => {
    startOverlay.setStatus('Loading map…');
    const manifest = await city.init();
    attribution.textContent = manifest.attribution.join(' · ');
    environment.setGroundLevel(manifest.terrain.minHeight - 1);

    if (wantCityMesh) {
      const streamer = new CityMeshStreamer(game.scene, game.camera, manifest.origin);
      streamer
        .init()
        .then(() => {
          cityMesh = streamer;
          streamer.setQuality(loadSettings().quality);
          game.addSystem(streamer);
          city.setVisualsVisible(false);
        })
        .catch((error: unknown) => {
          console.warn('City mesh is not available; using the simple city model', error);
          streamer.dispose();
        });
    }

    startOverlay.setStatus('Loading physics and characters…');
    const { startGameplay } = await gameplayModule;
    const started = await startGameplay({
      game,
      city,
      manifest,
      fly,
      environment,
      hud,
      menu: startOverlay,
      uiRoot,
    });
    gameplay = started;
    status = () =>
      `${started.status()}${cityMesh ? `\n${cityMesh.stats()}` : ''}\nresolution ${Math.round(game.pipeline.resolutionScale * 100)} %${game.pipeline.glowActive ? ' · glow' : ''}`;
    soundState = started.sound;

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
