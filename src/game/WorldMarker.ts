import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  type Scene,
} from 'three';

const beamGeometry = new CylinderGeometry(1.1, 1.1, 70, 20, 1, true);
beamGeometry.translate(0, 35, 0);
const ringGeometry = new RingGeometry(2.4, 3, 40);
ringGeometry.rotateX(-Math.PI / 2);

/**
 * A tall glowing beam with a ring on the ground, visible from far away:
 * marks where missions start and where to go next.
 */
export class WorldMarker {
  readonly root = new Group();
  private readonly beamMaterial: MeshBasicMaterial;
  private readonly ringMaterial: MeshBasicMaterial;
  private time = Math.random() * 10;

  constructor(
    private readonly scene: Scene,
    color: number,
  ) {
    const tint = new Color(color);
    this.beamMaterial = new MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: 0.16,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      fog: false,
    });
    this.ringMaterial = new MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: 0.8,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    const beam = new Mesh(beamGeometry, this.beamMaterial);
    const ring = new Mesh(ringGeometry, this.ringMaterial);
    ring.position.y = 0.15;
    beam.renderOrder = 5;
    ring.renderOrder = 5;
    this.root.add(beam, ring);
    this.root.visible = false;
    scene.add(this.root);
  }

  /** Place at local east/north on the ground. */
  place(east: number, north: number, up: number, radius = 3): void {
    this.root.position.set(east, up, -north);
    this.root.scale.set(radius / 3, 1, radius / 3);
    this.root.visible = true;
  }

  hide(): void {
    this.root.visible = false;
  }

  /** Gentle pulse. */
  update(dt: number): void {
    this.time += dt;
    this.beamMaterial.opacity = 0.13 + 0.05 * Math.sin(this.time * 2.5);
    this.ringMaterial.opacity = 0.6 + 0.25 * Math.sin(this.time * 3.5);
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.beamMaterial.dispose();
    this.ringMaterial.dispose();
  }
}
