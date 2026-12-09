import type { Input } from '../core/Input';

/**
 * Title / pause screen. Browsers only allow pointer lock after a user
 * gesture, so the game needs an explicit "click to play" step.
 */
export class StartOverlay {
  private readonly element: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private readonly status: HTMLParagraphElement;
  private readonly unsubscribe: () => void;
  private ready = false;

  constructor(parent: HTMLElement, input: Input) {
    this.element = document.createElement('div');
    this.element.className = 'start-overlay';
    this.element.innerHTML = `
      <div class="start-card">
        <h1>Pader<span>City</span></h1>
        <p class="tagline">An open world set in Paderborn</p>
        <button type="button" class="start-button" disabled>Loading…</button>
        <p class="load-status" role="status"></p>
        <dl class="controls">
          <dt>W A S D</dt><dd>Move</dd>
          <dt>Mouse</dt><dd>Look around</dd>
          <dt>Shift</dt><dd>Sprint</dd>
          <dt>Space</dt><dd>Jump</dd>
          <dt>C</dt><dd>Walk / run</dd>
          <dt>F</dt><dd>Get in / out of a car</dd>
          <dt>W A S D</dt><dd>Drive (Space: handbrake, R: reset)</dd>
          <dt>Wheel</dt><dd>Camera distance</dd>
          <dt>T / Shift+T</dt><dd>Time +1 h / −1 h</dd>
          <dt>Y</dt><dd>Change weather</dd>
          <dt>M</dt><dd>Sound on / off</dd>
          <dt>F2</dt><dd>Free camera (Space / C up, down)</dd>
          <dt>F3</dt><dd>Toggle stats</dd>
          <dt>Esc</dt><dd>Pause</dd>
        </dl>
        <p class="build-note">Stage 5b · trees, markings and landmarks</p>
      </div>`;
    parent.appendChild(this.element);

    const button = this.element.querySelector<HTMLButtonElement>('.start-button');
    const status = this.element.querySelector<HTMLParagraphElement>('.load-status');
    if (!button || !status) throw new Error('Start overlay markup is incomplete');
    this.button = button;
    this.status = status;

    this.element.addEventListener('click', () => {
      if (this.ready) input.requestPointerLock();
    });
    this.unsubscribe = input.onPointerLockChanged((locked) => {
      this.element.classList.toggle('hidden', locked);
      if (!locked) this.button.textContent = 'Click to resume';
    });
  }

  /** Progress or status line under the button. */
  setStatus(text: string): void {
    this.status.textContent = text;
  }

  /** Enable starting the game. */
  setReady(label = 'Click to play'): void {
    this.ready = true;
    this.button.disabled = false;
    this.button.textContent = label;
  }

  dispose(): void {
    this.unsubscribe();
    this.element.remove();
  }
}
