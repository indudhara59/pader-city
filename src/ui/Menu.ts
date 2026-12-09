import type { Input } from '../core/Input';
import type { Progress, Settings } from '../game/storage';

const CONTROLS: [string, string][] = [
  ['W A S D', 'Walk / drive'],
  ['Mouse', 'Look around'],
  ['Shift', 'Sprint'],
  ['Space', 'Jump · handbrake'],
  ['C', 'Walk / run'],
  ['F', 'Get in / out of a car'],
  ['E', 'Start a mission'],
  ['P', 'Take a photo'],
  ['M', 'City map'],
  ['R', 'Reset car'],
  ['T / Shift+T', 'Time ±1 hour'],
  ['Y', 'Change weather'],
  ['N', 'Sound on / off'],
  ['F2', 'Free camera'],
  ['F3', 'Performance stats'],
  ['Esc', 'Pause'],
];

export interface MenuCallbacks {
  onSettings(settings: Settings): void;
  onAbandonMission(): void;
  /** Called when the menu opens or closes after the game has started. */
  onPause(paused: boolean): void;
  onResetProgress(): void;
}

const CREDITS = `
  <p><b>Map data</b><br />
  3D building models (LoD2), terrain model (DGM1) and aerial photos (DOP):
  © Geobasis NRW, <a href="https://www.govdata.de/dl-de/zero-2-0" target="_blank" rel="noopener">Datenlizenz Deutschland – Zero – 2.0</a><br />
  Roads, paths, trees, water and points of interest:
  © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL)</p>
  <p><b>Character</b><br />"Soldier" from the three.js examples, rigged and animated with Mixamo.</p>
  <p><b>Built with</b><br />three.js, Rapier, TypeScript and Vite. Cars, trees, street furniture, textures and all sound are generated in code.</p>
  <p class="muted">Pader City is a fan project and not affiliated with the City of Paderborn.</p>`;

/**
 * Title screen and pause menu. Browsers only allow pointer lock after a user
 * gesture, so the game starts from the "Click to play" button. Esc releases
 * the mouse and opens the menu with settings, controls and progress.
 */
export class Menu {
  private readonly element: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private readonly status: HTMLParagraphElement;
  private readonly abandon: HTMLButtonElement;
  private readonly progressPanel: HTMLDivElement;
  private readonly dragNote: HTMLParagraphElement;
  private readonly unsubscribe: () => void;
  private ready = false;
  private started = false;

  constructor(
    parent: HTMLElement,
    input: Input,
    private settings: Settings,
    callbacks: MenuCallbacks,
    private readonly progress: () => { progress: Progress; missionActive: boolean },
  ) {
    this.element = document.createElement('div');
    this.element.className = 'start-overlay';
    this.element.innerHTML = `
      <div class="start-card">
        <h1>Pader<span>City</span></h1>
        <p class="tagline">An open world set in Paderborn</p>
        <button type="button" class="start-button" disabled>Loading…</button>
        <p class="load-status" role="status"></p>
        <button type="button" class="abandon-button" hidden>Abandon mission</button>
        <nav class="menu-tabs" role="tablist">
          <button type="button" role="tab" data-tab="controls" aria-selected="true">Controls</button>
          <button type="button" role="tab" data-tab="settings" aria-selected="false">Settings</button>
          <button type="button" role="tab" data-tab="progress" aria-selected="false">Progress</button>
          <button type="button" role="tab" data-tab="credits" aria-selected="false">Credits</button>
        </nav>
        <dl class="controls menu-panel" data-panel="controls">
          ${CONTROLS.map(([key, action]) => `<dt>${key}</dt><dd>${action}</dd>`).join('')}
        </dl>
        <div class="settings menu-panel" data-panel="settings" hidden>
          <label>Volume <input type="range" name="volume" min="0" max="1" step="0.05" /></label>
          <label>Mouse sensitivity <input type="range" name="mouseSensitivity" min="0.3" max="2.5" step="0.1" /></label>
          <label>Graphics
            <select name="quality">
              <option value="high">High (shadows, sharp)</option>
              <option value="low">Low (faster)</option>
            </select>
          </label>
          <label>Glow at night <input type="checkbox" name="glow" /></label>
          <p class="muted">Resolution lowers itself automatically if frames get slow.</p>
        </div>
        <div class="progress menu-panel" data-panel="progress" hidden></div>
        <div class="credits menu-panel" data-panel="credits" hidden>${CREDITS}</div>
        <p class="build-note">v1.0</p>
      </div>`;
    parent.appendChild(this.element);

    const query = (selector: string): Element => {
      const found = this.element.querySelector(selector);
      if (!found) throw new Error(`Menu markup is missing ${selector}`);
      return found;
    };
    this.button = query('.start-button') as HTMLButtonElement;
    this.status = query('.load-status') as HTMLParagraphElement;
    this.abandon = query('.abandon-button') as HTMLButtonElement;
    this.progressPanel = query('.progress') as HTMLDivElement;

    this.button.addEventListener('click', () => {
      if (this.ready) input.capture();
    });
    this.abandon.addEventListener('click', () => {
      callbacks.onAbandonMission();
      this.abandon.hidden = true;
    });

    // Tabs.
    for (const tab of this.element.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
      tab.addEventListener('click', () => {
        for (const other of this.element.querySelectorAll<HTMLButtonElement>('[data-tab]')) {
          other.setAttribute('aria-selected', String(other === tab));
        }
        for (const panel of this.element.querySelectorAll<HTMLElement>('[data-panel]')) {
          panel.hidden = panel.dataset['panel'] !== tab.dataset['tab'];
        }
        if (tab.dataset['tab'] === 'progress') this.renderProgress();
      });
    }

    // Settings.
    const volume = query('input[name="volume"]') as HTMLInputElement;
    const sensitivity = query('input[name="mouseSensitivity"]') as HTMLInputElement;
    const quality = query('select[name="quality"]') as HTMLSelectElement;
    const glow = query('input[name="glow"]') as HTMLInputElement;
    volume.value = String(settings.volume);
    sensitivity.value = String(settings.mouseSensitivity);
    quality.value = settings.quality;
    glow.checked = settings.glow;
    const changed = () => {
      this.settings = {
        volume: Number(volume.value),
        mouseSensitivity: Number(sensitivity.value),
        quality: quality.value === 'low' ? 'low' : 'high',
        glow: glow.checked,
      };
      callbacks.onSettings(this.settings);
    };
    volume.addEventListener('input', changed);
    sensitivity.addEventListener('input', changed);
    quality.addEventListener('change', changed);
    glow.addEventListener('change', changed);

    // Reset progress (inside the progress panel, which is re-rendered).
    this.progressPanel.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (!target.classList.contains('reset-progress')) return;
      if (target.dataset['confirm'] === 'yes') {
        callbacks.onResetProgress();
        this.renderProgress();
      } else {
        target.dataset['confirm'] = 'yes';
        target.textContent = 'Click again to confirm';
      }
    });

    // The game needs a keyboard and mouse; say so on touch-only devices.
    if (window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(pointer: fine)').matches) {
      const note = document.createElement('p');
      note.className = 'touch-note';
      note.textContent =
        'Pader City is played with a keyboard and mouse. On a phone or tablet you can look around, but not play.';
      this.button.after(note);
    }

    // Shown once per start when the browser refuses pointer lock.
    const dragNote = (this.dragNote = document.createElement('p'));
    dragNote.className = 'drag-note';
    dragNote.textContent =
      'This browser does not allow mouse lock: hold a mouse button and drag to look around. Esc opens the menu.';
    dragNote.hidden = true;
    parent.appendChild(dragNote);
    let dragNoteTimer = 0;

    this.unsubscribe = input.onCaptureChanged((locked, mode) => {
      this.element.classList.toggle('hidden', locked);
      window.clearTimeout(dragNoteTimer);
      dragNote.hidden = mode !== 'drag';
      if (mode === 'drag') dragNoteTimer = window.setTimeout(() => (dragNote.hidden = true), 7000);
      if (locked) {
        this.started = true;
        callbacks.onPause(false);
      } else if (this.started) {
        this.button.textContent = 'Resume';
        this.abandon.hidden = !this.progress().missionActive;
        this.setStatus('Paused');
        callbacks.onPause(true);
      }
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
    this.dragNote.remove();
  }

  private renderProgress(): void {
    const { progress } = this.progress();
    const missions = Object.entries(progress.completed);
    const rows = missions
      .map(([id, count]) => {
        const best = progress.best[id];
        const time =
          best !== undefined ? ` · best ${Math.floor(best / 60)}:${String(best % 60).padStart(2, '0')}` : '';
        return `<li><b>${id}</b> — passed ${count}×${time}</li>`;
      })
      .join('');
    this.progressPanel.innerHTML =
      `<p class="money">${progress.money.toLocaleString('de-DE')} €</p>` +
      (rows
        ? `<ul>${rows}</ul>`
        : '<p>No missions passed yet. Look for the coloured light beams in the city.</p>');
  }
}
