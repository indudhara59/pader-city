/**
 * Building descriptions produced by the map pipeline (tools/map) for the
 * game's facade generator: per chunk, every building's walls with what is in
 * front of them, its storeys, style and real colours.
 *
 * Coordinates are local metres like everything else in the map
 * (east, north, up relative to the manifest origin).
 */

/** Overall architecture, which decides window shapes, ground floors and details. */
export type FacadeStyle =
  /** Pitched-roof house outside the historic centre. */
  | 'house'
  /** Pitched-roof town house in the historic centre (taller storeys, cornices, shops). */
  | 'oldtown'
  /** Flat-roofed office, apartment block, school or university building. */
  | 'modern'
  /** Hall, warehouse or plant: few, high windows. */
  | 'industrial'
  /** Garage or carport: no windows, a door at most. */
  | 'garage'
  /** Church or chapel: tall pointed windows in sandstone. */
  | 'church'
  /** Town hall, museum or other public building of note. */
  | 'civic';

export type FacadeMaterial = 'plaster' | 'brick' | 'sandstone' | 'concrete' | 'glass' | 'metal';

export interface ChunkFacades {
  buildings: FacadeBuilding[];
}

export interface FacadeBuilding {
  /** LoD2 building id. */
  id: string;
  style: FacadeStyle;
  material: FacadeMaterial;
  /** sRGB colours as 0xRRGGBB. The roof colour is measured from aerial photos. */
  wallColor: number;
  roofColor: number;
  /** Window frames, cornices and other trim. */
  trimColor: number;
  /** Local height of the lowest point of the walls. */
  groundUp: number;
  /** Local height of the eaves (lowest roof edge); storeys fit between groundUp and this. */
  eaveUp: number;
  storeys: number;
  groundFloorHeight: number;
  /** Height of each storey above the ground floor. */
  floorHeight: number;
  /** Shops, cafés or offices on the ground floor. */
  shop: boolean;
  /** Street and house number, when known. */
  address?: string;
  walls: FacadeWall[];
}

export interface FacadeWall {
  /** Exterior ring as flat local [east, north, up, ...], not closed. */
  ring: number[];
  /** Outward horizontal normal [east, north] (unit length). */
  normal: [number, number];
  /** A street, footway or square lies in front of the wall. */
  street: boolean;
  /**
   * Local height up to which a neighbouring building covers the wall; no
   * openings below it. Absent when nothing is attached.
   */
  coveredUp?: number;
  /**
   * Local height of the ground in front of the wall (its highest point along
   * the wall). On slopes this is above the building's lowest point; nothing
   * is placed below it.
   */
  terrainUp?: number;
}
