import type { GameSystem } from '../core/GameSystem';
import type { Hud } from '../ui/Hud';
import {
  MISSIONS,
  nearestNode,
  type Mission,
  type MissionContext,
  type MissionDef,
  type Point,
} from './missions';
import { clearProgress, loadProgress, saveProgress, type Progress } from './storage';
import { WorldMarker } from './WorldMarker';
import type { Scene } from 'three';

/** How close (m) the player must be to a mission start to begin it. */
const START_RADIUS = 5;

interface Available {
  def: MissionDef;
  at: Point;
  marker: WorldMarker;
}

/**
 * Mission flow: start markers around the city, "E" to begin, the active
 * mission's objective and target beams, timers, pass/fail banners and money,
 * with progress saved in the browser.
 */
export class MissionSystem implements GameSystem {
  readonly name = 'missions';
  readonly progress: Progress = loadProgress();
  readonly available: Available[] = [];
  active: { def: MissionDef; mission: Mission; elapsed: number } | undefined;
  /** False while another mode (free camera, menus) owns the controls. */
  enabled = true;

  private readonly targetMarkers: WorldMarker[] = [];

  constructor(
    private readonly scene: Scene,
    private readonly ctx: MissionContext,
    private readonly hud: Hud,
  ) {
    for (const def of MISSIONS) {
      const graph = def.startOn === 'walk' ? ctx.walk : ctx.drive;
      const node = nearestNode(graph, def.start);
      const at = node !== undefined ? (graph.positions[node] as Point) : def.start;
      const marker = new WorldMarker(scene, def.colour);
      marker.place(at[0], at[1], ctx.groundAt(at[0], at[1]), START_RADIUS * 0.6);
      this.available.push({ def, at, marker });
    }
    hud.setMoney(this.progress.money);
  }

  update(dt: number): void {
    for (const entry of this.available) entry.marker.update(dt);
    for (const marker of this.targetMarkers) marker.update(dt);

    const active = this.active;
    if (active) {
      active.elapsed += dt;
      const result = active.mission.update(dt, this.ctx);
      if (result.status === 'passed') this.finish(true, result.reward);
      else if (result.status === 'failed') this.finish(false, 0, result.reason);
      else this.showObjective();
      return;
    }

    // Offer the mission whose start marker the player is standing in.
    const here = this.ctx.playerPosition();
    const offer = this.available.find(
      (entry) => Math.hypot(entry.at[0] - here[0], entry.at[1] - here[1]) < START_RADIUS,
    );
    this.hud.setMission(undefined);
    if (offer && this.enabled) {
      this.hud.setPrompt(`E  start “${offer.def.title}” — ${offer.def.brief}`);
      if (this.ctx.wasPressed('KeyE')) this.start(offer);
    } else {
      this.hud.setPrompt(undefined);
    }
  }

  /** Start over: no money, no missions passed. */
  resetProgress(): void {
    const fresh = clearProgress();
    this.progress.money = fresh.money;
    this.progress.completed = fresh.completed;
    this.progress.best = fresh.best;
    this.hud.setMoney(0);
  }

  /** Give up the current mission (from the pause menu). */
  abandon(): void {
    if (this.active) this.finish(false, 0, 'Mission abandoned.');
  }

  dispose(): void {
    this.active?.mission.dispose();
    for (const entry of this.available) entry.marker.dispose();
    for (const marker of this.targetMarkers) marker.dispose();
  }

  private start(entry: Available): void {
    const mission = entry.def.create(entry.at);
    mission.begin(this.ctx);
    this.active = { def: entry.def, mission, elapsed: 0 };
    for (const other of this.available) other.marker.hide();
    this.hud.setPrompt(undefined);
    this.hud.showBanner(entry.def.title, entry.def.brief);
    this.showObjective();
  }

  private finish(passed: boolean, reward: number, reason = ''): void {
    const active = this.active;
    if (!active) return;
    active.mission.dispose();
    this.active = undefined;
    for (const marker of this.targetMarkers) marker.hide();
    for (const entry of this.available) {
      entry.marker.place(
        entry.at[0],
        entry.at[1],
        this.ctx.groundAt(entry.at[0], entry.at[1]),
        START_RADIUS * 0.6,
      );
    }
    this.hud.setMission(undefined);

    if (passed) {
      const id = active.def.id;
      this.progress.money += reward;
      this.progress.completed[id] = (this.progress.completed[id] ?? 0) + 1;
      const best = this.progress.best[id];
      if (best === undefined || active.elapsed < best) this.progress.best[id] = Math.round(active.elapsed);
      saveProgress(this.progress);
      this.hud.setMoney(this.progress.money);
      this.hud.showBanner('Mission passed', `+${reward} €`, 'passed');
    } else {
      this.hud.showBanner('Mission failed', reason, 'failed');
    }
  }

  private showObjective(): void {
    const active = this.active;
    if (!active) return;
    const objective = active.mission.objective();
    // One beam per target.
    objective.targets.forEach((target, index) => {
      let marker = this.targetMarkers[index];
      if (!marker) {
        marker = new WorldMarker(this.scene, 0xffd23f);
        this.targetMarkers.push(marker);
      }
      marker.place(target.at[0], target.at[1], this.ctx.groundAt(target.at[0], target.at[1]), target.radius);
    });
    for (let k = objective.targets.length; k < this.targetMarkers.length; k++) this.targetMarkers[k]?.hide();

    const here = this.ctx.playerPosition();
    const main = objective.targets[0];
    const metres = main ? Math.hypot(main.at[0] - here[0], main.at[1] - here[1]) : undefined;
    this.hud.setMission({
      title: active.def.title,
      text: objective.text,
      ...(objective.timeLeft !== undefined ? { timeLeft: objective.timeLeft } : {}),
      ...(metres !== undefined ? { distance: metres } : {}),
    });
  }
}
