/** On-screen game info: speedometer while driving and context hints such as "F get in". */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly speed: HTMLDivElement;
  private readonly hint: HTMLDivElement;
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
    this.root.append(this.hint, this.speed);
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
