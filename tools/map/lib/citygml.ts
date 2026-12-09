import { SaxesParser } from 'saxes';

export type SurfaceKind = 'roof' | 'wall';

export interface BuildingPolygon {
  kind: SurfaceKind;
  /** Rings as flat [x, y, z, x, y, z, ...] in source coordinates; first is the exterior. */
  rings: number[][];
}

/** Descriptive attributes of a building (ALKIS codes as published by Geobasis NRW). */
export interface BuildingAttributes {
  /** ALKIS Gebäudefunktion, e.g. "31001_1000" (residential) or "31001_3041" (church). */
  function?: string;
  /** ALKIS Dachform, e.g. "1000" (flat), "3100" (gable), "3200" (hip). */
  roofType?: string;
  /** Height from ground to the highest point, in metres. */
  measuredHeight?: number;
  street?: string;
  houseNumber?: string;
}

export interface CityBuilding {
  id: string;
  polygons: BuildingPolygon[];
  /** Exterior rings of the ground surfaces (flat [x, y, z, ...]), i.e. the footprint. */
  footprint: number[][];
  attributes: BuildingAttributes;
}

/** CityGML thematic surfaces we render. Closure, floor and ceiling surfaces are not visible from outside. */
const SURFACE_KINDS: Record<string, SurfaceKind> = {
  RoofSurface: 'roof',
  WallSurface: 'wall',
};

/** Attribute elements whose text is kept (first value wins, so the building's own beats its parts'). */
const ATTRIBUTE_ELEMENTS = new Set([
  'function',
  'roofType',
  'measuredHeight',
  'ThoroughfareName',
  'ThoroughfareNumber',
]);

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
  let surface: SurfaceKind | 'ground' | undefined;
  let attribute: string | undefined;
  let attributeText = '';
  let polygonRings: number[][] | undefined;
  let ringValues: number[] | undefined;
  let collectingText = false;
  let text = '';

  parser.on('opentag', (tag) => {
    const name = localName(tag.name);
    if (name === 'Building' || name === 'BuildingPart') {
      if (buildingDepth === 0) {
        const id = tag.attributes['gml:id'];
        building = {
          id: typeof id === 'string' ? id : `building-${buildings.length}`,
          polygons: [],
          footprint: [],
          attributes: {},
        };
      }
      buildingDepth++;
      return;
    }
    if (!building) return;

    const kind = name === 'GroundSurface' ? 'ground' : SURFACE_KINDS[name];
    if (kind) {
      surface = kind;
    } else if (!surface && ATTRIBUTE_ELEMENTS.has(name)) {
      attribute = name;
      attributeText = '';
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
    else if (attribute) attributeText += value;
  });

  parser.on('closetag', (tag) => {
    const name = localName(tag.name);
    if (attribute === name && building) {
      setAttribute(building.attributes, name, attributeText.trim());
      attribute = undefined;
      return;
    }
    if (collectingText && (name === 'posList' || name === 'pos')) {
      collectingText = false;
      for (const token of text.trim().split(/\s+/)) {
        if (token) ringValues?.push(Number(token));
      }
    } else if (name === 'LinearRing' && ringValues && polygonRings) {
      if (ringValues.length >= 9 && ringValues.length % 3 === 0) polygonRings.push(ringValues);
      ringValues = undefined;
    } else if (name === 'Polygon' && polygonRings && surface && building) {
      if (surface === 'ground') {
        const exterior = polygonRings[0];
        if (exterior) building.footprint.push(exterior);
      } else if (polygonRings.length > 0) {
        building.polygons.push({ kind: surface, rings: polygonRings });
      }
      polygonRings = undefined;
    } else if (SURFACE_KINDS[name] || name === 'GroundSurface') {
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

function setAttribute(attributes: BuildingAttributes, element: string, value: string): void {
  if (!value) return;
  switch (element) {
    case 'function':
      attributes.function ??= value;
      break;
    case 'roofType':
      attributes.roofType ??= value;
      break;
    case 'measuredHeight': {
      const height = Number(value);
      if (Number.isFinite(height)) attributes.measuredHeight ??= height;
      break;
    }
    case 'ThoroughfareName':
      attributes.street ??= value;
      break;
    case 'ThoroughfareNumber':
      attributes.houseNumber ??= value;
      break;
  }
}
