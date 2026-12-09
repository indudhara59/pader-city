import { MathUtils } from 'three';
import WebGL from 'three/addons/capabilities/WebGL.js';
import { Game } from './core/Game';
import { FreeFlyCamera } from './debug/FreeFlyCamera';
import { DebugOverlay } from './ui/DebugOverlay';
import { StartOverlay } from './ui/StartOverlay';
import { CityStreamer } from './world/CityStreamer';
import { Environment } from './world/Environment';

/** First view: above the Domplatz, looking east towards the cathedral (local east/north metres). */
const START_VIEW = { east: -150, north: -60, heightAboveGround: 45, lookAt: { east: 0, north: 0, up: 25 } };

/**
 * Optional `?cam=east,north,height,headingDeg,pitchDeg` URL parameter for
 * jumping to a viewpoint (height above ground; heading 0 = north, 90 = east).
 */
function viewFromUrl():
  { east: number; north: number; height: number; heading: number; pitch: number } | undefined {
  const raw = new URLSearchParams(window.location.search).get('cam');
  const values = raw?.split(',').map(Number);
  if (!values || values.length !== 5 || values.some((v) => !Number.isFinite(v))) return undefined;
  const [east, north, height, heading, pitch] = values as [number, number, number, number, number];
  return { east, north, height, heading, pitch };
}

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
  const environment = game.addSystem(new Environment(game.scene, game.renderer, game.camera));
  const city = game.addSystem(new CityStreamer(game.scene, game.renderer, game.camera, game.assets));
  const flyCamera = game.addSystem(
    new FreeFlyCamera(game.camera, game.input, (x, z) => city.groundHeightAt(x, z)),
  );
  game.addSystem(
    new DebugOverlay(
      uiRoot,
      game.renderer,
      game.camera,
      game.input,
      () => `speed ${flyCamera.currentSpeed.toFixed(0)} m/s  ·  chunks ${city.loadedCount}`,
    ),
  );
  const startOverlay = new StartOverlay(uiRoot, game.input);

  const attribution = document.createElement('div');
  attribution.className = 'attribution';
  uiRoot.appendChild(attribution);

  game.camera.position.set(START_VIEW.east, 60, -START_VIEW.north);
  game.start();

  startOverlay.setStatus('Loading map…');
  city
    .init()
    .then((manifest) => {
      attribution.textContent = manifest.attribution.join(' · ');
      environment.setGroundLevel(manifest.terrain.minHeight - 1);

      const custom = viewFromUrl();
      if (custom) {
        const ground = city.groundHeightAt(custom.east, -custom.north) ?? 0;
        game.camera.position.set(custom.east, ground + custom.height, -custom.north);
        game.camera.rotation.set(
          MathUtils.degToRad(custom.pitch),
          -MathUtils.degToRad(custom.heading),
          0,
          'YXZ',
        );
      } else {
        const ground = city.groundHeightAt(START_VIEW.east, -START_VIEW.north) ?? 0;
        game.camera.position.set(START_VIEW.east, ground + START_VIEW.heightAboveGround, -START_VIEW.north);
        game.camera.lookAt(START_VIEW.lookAt.east, START_VIEW.lookAt.up, -START_VIEW.lookAt.north);
      }
      flyCamera.syncFromCamera();

      const stop = city.onProgress(({ loaded, wanted }) => {
        startOverlay.setStatus(`Loading Paderborn… ${loaded} / ${wanted}`);
        if (loaded >= wanted) {
          startOverlay.setStatus(manifest.name);
          startOverlay.setReady();
          stop();
        }
      });
    })
    .catch((error: unknown) => {
      console.error(error);
      startOverlay.setStatus('Map data is not available. Run “npm run map” to build it.');
      startOverlay.setReady('Explore anyway');
    });

  // Clean up on hot reload during development so contexts and listeners do not pile up.
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      startOverlay.dispose();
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
