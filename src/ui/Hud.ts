export interface MissionPanel {
  title: string;
  text: string;
  /** Seconds left, if the mission is timed. */
  timeLeft?: number;
  /** Metres to the main target. */
  distance?: number;
}

function element(className: string, parent: HTMLElement, hidden = true): HTMLDivElement {
  const div = document.createElement('div');
  div.className = className;
  div.hidden = hidden;
  parent.appendChild(div);
  return div;
}

const formatTime = (seconds: number) => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * On-screen game info: clock and weather, money, the current mission with
 * its timer, speedometer, context hints ("F get in"), mission prompts, short
 * notifications and the big "mission passed / failed" banner.
 */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly speed: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private readonly clock: HTMLDivElement;
  private readonly money: HTMLDivElement;
  private readonly mission: HTMLDivElement;
  private readonly banner: HTMLDivElement;
  private readonly toast: HTMLDivElement;
  private readonly cache = new Map<HTMLElement, string>();
  private bannerTimer = 0;
  private toastTimer = 0;

  constructor(parent: HTMLElement) {
    this.root = element('hud', parent, false);
    this.hint = element('hud-hint', this.root);
    this.speed = element('hud-speed', this.root);
    this.clock = element('hud-clock', this.root, false);
    this.money = element('hud-money', this.root);
    this.mission = element('hud-mission', this.root);
    this.prompt = element('hud-prompt', this.root);
    this.toast = element('hud-toast', this.root);
    this.banner = element('hud-banner', this.root);
  }

  /** Speed in km/h, or undefined to hide the speedometer. */
  setSpeed(kmh: number | undefined): void {
    this.set(this.speed, kmh === undefined ? undefined : `${Math.round(kmh)}<span>km/h</span>`, true);
  }

  /** Time and weather, top right (e.g. "21:30 · Rain"). */
  setClock(text: string): void {
    this.set(this.clock, text);
  }

  setMoney(euros: number): void {
    this.set(this.money, `${euros.toLocaleString('de-DE')} €`);
  }

  /** Short context hint at the top (e.g. "F get in"). */
  setHint(text: string | undefined): void {
    this.set(this.hint, text);
  }

  /** Mission offer at the bottom (e.g. "E start …"). */
  setPrompt(text: string | undefined): void {
    this.set(this.prompt, text);
  }

  setMission(panel: MissionPanel | undefined): void {
    if (!panel) {
      this.set(this.mission, undefined);
      return;
    }
    const meta: string[] = [];
    if (panel.timeLeft !== undefined) {
      meta.push(`<b class="${panel.timeLeft < 20 ? 'urgent' : ''}">${formatTime(panel.timeLeft)}</b>`);
    }
    if (panel.distance !== undefined) {
      meta.push(
        panel.distance >= 1000
          ? `${(panel.distance / 1000).toFixed(1)} km`
          : `${Math.round(panel.distance)} m`,
      );
    }
    const metaHtml = meta.length > 0 ? `<div class="meta">${meta.join(' · ')}</div>` : '';
    this.set(
      this.mission,
      `<h3>${escapeHtml(panel.title)}</h3><p>${escapeHtml(panel.text)}</p>${metaHtml}`,
      true,
    );
  }

  /** A short message near the bottom, for a few seconds. */
  notify(text: string): void {
    this.set(this.toast, text);
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.set(this.toast, undefined);
    }, 3000);
  }

  /** Big centred banner ("Mission passed"), hidden after a few seconds. */
  showBanner(title: string, subtitle: string, tone: 'neutral' | 'passed' | 'failed' = 'neutral'): void {
    this.banner.className = `hud-banner ${tone}`;
    this.cache.delete(this.banner);
    this.set(this.banner, `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(subtitle)}</p>`, true);
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.set(this.banner, undefined);
    }, 4200);
  }

  /** A white flash, like a camera shutter. */
  flash(): void {
    const flash = element('hud-flash', this.root, false);
    window.setTimeout(() => {
      flash.remove();
    }, 450);
  }

  setVisible(visible: boolean): void {
    this.root.hidden = !visible;
  }

  dispose(): void {
    window.clearTimeout(this.bannerTimer);
    window.clearTimeout(this.toastTimer);
    this.root.remove();
  }

  /** Update an element only when its content changes (avoids layout work every frame). */
  private set(target: HTMLElement, content: string | undefined, html = false): void {
    const key = content ?? '\u0000';
    if (this.cache.get(target) === key) return;
    this.cache.set(target, key);
    target.hidden = content === undefined;
    if (content === undefined) return;
    if (html) target.innerHTML = content;
    else target.textContent = content;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}
