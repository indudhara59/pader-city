import proj4 from 'proj4';
import { AREA } from '../config';

proj4.defs('EPSG:25832', '+proj=utm +zone=32 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs');

/** WGS84 longitude/latitude → local east/north metres. */
export function lonLatToLocal(lon: number, lat: number): [number, number] {
  const [e, n] = proj4('EPSG:4326', 'EPSG:25832', [lon, lat]);
  return [e - AREA.origin.easting, n - AREA.origin.northing];
}

/** Local east/north metres → WGS84 [lon, lat]. */
export function localToLonLat(east: number, north: number): [number, number] {
  const [lon, lat] = proj4('EPSG:25832', 'EPSG:4326', [
    east + AREA.origin.easting,
    north + AREA.origin.northing,
  ]);
  return [lon, lat];
}

/** Bounding box of the area (plus margin) as [south, west, north, east] for Overpass. */
export function areaLatLonBox(marginMetres = 50): [number, number, number, number] {
  const { bounds } = AREA;
  const corners = [
    localToLonLat(bounds.minEast - marginMetres, bounds.minNorth - marginMetres),
    localToLonLat(bounds.maxEast + marginMetres, bounds.minNorth - marginMetres),
    localToLonLat(bounds.minEast - marginMetres, bounds.maxNorth + marginMetres),
    localToLonLat(bounds.maxEast + marginMetres, bounds.maxNorth + marginMetres),
  ];
  const lons = corners.map((c) => c[0]);
  const lats = corners.map((c) => c[1]);
  return [Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons)];
}

export function insideArea(east: number, north: number, margin = 0): boolean {
  const { bounds } = AREA;
  return (
    east >= bounds.minEast - margin &&
    east < bounds.maxEast + margin &&
    north >= bounds.minNorth - margin &&
    north < bounds.maxNorth + margin
  );
}

export function chunkOf(east: number, north: number): { i: number; j: number } {
  return { i: Math.floor(east / AREA.chunkSize), j: Math.floor(north / AREA.chunkSize) };
}
