/** On-screen game info: clock and weather, speedometer while driving, and hints such as "F get in". */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly speed: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly clock: HTMLDivElement;
  private lastClock = '';
  private lastSpeed = -1;
  private lastHint: string | undefined;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.speed = document.createElement('div');
    this.speed.className = 'hud-speed';
    this.speed.hidden = true;
    this.hint = document.createElement('div');
    this.hint.className = 'hud-hint';
    this.hint.hidden = true;
    this.clock = document.createElement('div');
    this.clock.className = 'hud-clock';
    this.root.append(this.hint, this.speed, this.clock);
    parent.appendChild(this.root);
  }

  /** Speed in km/h, or undefined to hide the speedometer. */
  setSpeed(kmh: number | undefined): void {
    if (kmh === undefined) {
      this.speed.hidden = true;
      this.lastSpeed = -1;
      return;
    }
    const rounded = Math.round(kmh);
    if (rounded === this.lastSpeed) return;
    this.lastSpeed = rounded;
    this.speed.hidden = false;
    this.speed.innerHTML = `${rounded}<span>km/h</span>`;
  }

  /** Time and weather, top right (e.g. "21:30 · Rain"). */
  setClock(text: string): void {
    if (text === this.lastClock) return;
    this.lastClock = text;
    this.clock.textContent = text;
  }

  setHint(text: string | undefined): void {
    if (text === this.lastHint) return;
    this.lastHint = text;
    this.hint.hidden = text === undefined;
    this.hint.textContent = text ?? '';
  }

  dispose(): void {
    this.root.remove();
  }
}
