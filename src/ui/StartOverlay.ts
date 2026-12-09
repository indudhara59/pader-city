import type { Input } from '../core/Input';

/**
 * Title / pause screen. Browsers only allow pointer lock after a user
 * gesture, so the game needs an explicit "click to play" step.
 */
export class StartOverlay {
  private readonly element: HTMLDivElement;
  private readonly unsubscribe: () => void;

  constructor(parent: HTMLElement, input: Input) {
    this.element = document.createElement('div');
    this.element.className = 'start-overlay';
    this.element.innerHTML = `
      <div class="start-card">
        <h1>Pader<span>City</span></h1>
        <p class="tagline">An open world set in Paderborn</p>
        <button type="button" class="start-button">Click to play</button>
        <dl class="controls">
          <dt>Mouse</dt><dd>Look around</dd>
          <dt>W A S D</dt><dd>Move</dd>
          <dt>Space / C</dt><dd>Up / down</dd>
          <dt>Shift</dt><dd>Move faster</dd>
          <dt>Wheel</dt><dd>Change speed</dd>
          <dt>F3</dt><dd>Toggle stats</dd>
          <dt>Esc</dt><dd>Pause</dd>
        </dl>
        <p class="build-note">Stage 0 · test world</p>
      </div>`;
    parent.appendChild(this.element);

    this.element.addEventListener('click', () => {
      input.requestPointerLock();
    });
    this.unsubscribe = input.onPointerLockChanged((locked) => {
      this.element.classList.toggle('hidden', locked);
      const button = this.element.querySelector('.start-button');
      if (button) button.textContent = locked ? 'Click to play' : 'Click to resume';
    });
  }

  dispose(): void {
    this.unsubscribe();
    this.element.remove();
  }
}
