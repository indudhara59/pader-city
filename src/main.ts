import WebGL from 'three/addons/capabilities/WebGL.js';
import { Game } from './core/Game';
import { FreeFlyCamera } from './debug/FreeFlyCamera';
import { DebugOverlay } from './ui/DebugOverlay';
import { StartOverlay } from './ui/StartOverlay';
import { TestEnvironment } from './world/TestEnvironment';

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

  // Start above the plaza, looking towards the landmark.
  game.camera.position.set(-120, 45, 160);
  game.camera.lookAt(0, 30, 0);

  game.addSystem(new TestEnvironment(game.scene, game.renderer, game.camera));
  const flyCamera = game.addSystem(new FreeFlyCamera(game.camera, game.input));
  game.addSystem(
    new DebugOverlay(
      uiRoot,
      game.renderer,
      game.camera,
      game.input,
      () => `speed ${flyCamera.currentSpeed.toFixed(0)} m/s`,
    ),
  );
  const startOverlay = new StartOverlay(uiRoot, game.input);

  game.start();

  // Clean up on hot reload during development so contexts and listeners do not pile up.
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      startOverlay.dispose();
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
