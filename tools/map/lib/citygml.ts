import { SaxesParser } from 'saxes';

export type SurfaceKind = 'roof' | 'wall';

export interface BuildingPolygon {
  kind: SurfaceKind;
  /** Rings as flat [x, y, z, x, y, z, ...] in source coordinates; first is the exterior. */
  rings: number[][];
}

export interface CityBuilding {
  id: string;
  polygons: BuildingPolygon[];
}

/** CityGML thematic surfaces we render. Closure, floor and ceiling surfaces are not visible from outside. */
const SURFACE_KINDS: Record<string, SurfaceKind> = {
  RoofSurface: 'roof',
  WallSurface: 'wall',
};

const localName = (name: string) => name.slice(name.indexOf(':') + 1);

/**
 * Streaming parser for CityGML LoD2 building models (as published by
 * Geobasis NRW). Only geometry inside RoofSurface / WallSurface elements is
 * collected; solids and ground surfaces are skipped because they duplicate
 * or hide the thematic surfaces.
 */
export function parseCityGml(xml: string): CityBuilding[] {
  const parser = new SaxesParser();
  const buildings: CityBuilding[] = [];

  let building: CityBuilding | undefined;
  let buildingDepth = 0; // nesting of Building/BuildingPart elements
  let surface: SurfaceKind | undefined;
  let polygonRings: number[][] | undefined;
  let ringValues: number[] | undefined;
  let collectingText = false;
  let text = '';

  parser.on('opentag', (tag) => {
    const name = localName(tag.name);
    if (name === 'Building' || name === 'BuildingPart') {
      if (buildingDepth === 0) {
        const id = tag.attributes['gml:id'];
        building = { id: typeof id === 'string' ? id : `building-${buildings.length}`, polygons: [] };
      }
      buildingDepth++;
      return;
    }
    if (!building) return;

    const kind = SURFACE_KINDS[name];
    if (kind) {
      surface = kind;
    } else if (surface && name === 'Polygon') {
      polygonRings = [];
    } else if (polygonRings && name === 'LinearRing') {
      ringValues = [];
    } else if (ringValues && (name === 'posList' || name === 'pos')) {
      collectingText = true;
      text = '';
    }
  });

  parser.on('text', (value) => {
    if (collectingText) text += value;
  });

  parser.on('closetag', (tag) => {
    const name = localName(tag.name);
    if (collectingText && (name === 'posList' || name === 'pos')) {
      collectingText = false;
      for (const token of text.trim().split(/\s+/)) {
        if (token) ringValues?.push(Number(token));
      }
    } else if (name === 'LinearRing' && ringValues && polygonRings) {
      if (ringValues.length >= 9 && ringValues.length % 3 === 0) polygonRings.push(ringValues);
      ringValues = undefined;
    } else if (name === 'Polygon' && polygonRings && surface && building) {
      if (polygonRings.length > 0) building.polygons.push({ kind: surface, rings: polygonRings });
      polygonRings = undefined;
    } else if (SURFACE_KINDS[name]) {
      surface = undefined;
    } else if (name === 'Building' || name === 'BuildingPart') {
      buildingDepth--;
      if (buildingDepth === 0 && building) {
        if (building.polygons.length > 0) buildings.push(building);
        building = undefined;
      }
    }
  });

  parser.write(xml).close();
  return buildings;
}
