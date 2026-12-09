import { describe, expect, it } from 'vitest';
import { parseCityGml } from './citygml';

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:gml="http://www.opengis.net/gml" xmlns:xal="urn:oasis:names:tc:ciq:xsdschema:xAL:2.0">
  <core:cityObjectMember>
    <bldg:Building gml:id="DENW_A">
      <bldg:function>31001_1100</bldg:function>
      <bldg:roofType>3100</bldg:roofType>
      <bldg:measuredHeight uom="urn:adv:uom:m">12.5</bldg:measuredHeight>
      <bldg:address><core:Address><core:xalAddress><xal:AddressDetails><xal:Country><xal:Locality>
        <xal:Thoroughfare><xal:ThoroughfareNumber>3</xal:ThoroughfareNumber><xal:ThoroughfareName>Markt</xal:ThoroughfareName></xal:Thoroughfare>
      </xal:Locality></xal:Country></xal:AddressDetails></core:xalAddress></core:Address></bldg:address>
      <bldg:lod2Solid><gml:Solid><gml:exterior><gml:CompositeSurface>
        <gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>
          <gml:posList>9 9 9 9 9 9 9 9 9 9 9 9</gml:posList>
        </gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>
      </gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod2Solid>
      <bldg:boundedBy><bldg:RoofSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember>
        <gml:Polygon><gml:exterior><gml:LinearRing>
          <gml:posList srsDimension="3">0 0 10 4 0 10 4 4 10 0 4 10 0 0 10</gml:posList>
        </gml:LinearRing></gml:exterior></gml:Polygon>
      </gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:RoofSurface></bldg:boundedBy>
      <bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember>
        <gml:Polygon><gml:exterior><gml:LinearRing>
          <gml:posList>0 0 0 0 4 0 4 4 0 4 0 0 0 0 0</gml:posList>
        </gml:LinearRing></gml:exterior></gml:Polygon>
      </gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy>
      <bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="DENW_A_part">
        <bldg:boundedBy><bldg:WallSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember>
          <gml:Polygon><gml:exterior><gml:LinearRing>
            <gml:pos>0 0 0</gml:pos><gml:pos>4 0 0</gml:pos><gml:pos>4 0 10</gml:pos><gml:pos>0 0 10</gml:pos><gml:pos>0 0 0</gml:pos>
          </gml:LinearRing></gml:exterior></gml:Polygon>
        </gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:WallSurface></bldg:boundedBy>
      </bldg:BuildingPart></bldg:consistsOfBuildingPart>
    </bldg:Building>
  </core:cityObjectMember>
</core:CityModel>`;

describe('parseCityGml', () => {
  const buildings = parseCityGml(SAMPLE);

  it('groups building parts under the parent building', () => {
    expect(buildings).toHaveLength(1);
    expect(buildings[0]?.id).toBe('DENW_A');
  });

  it('keeps roof and wall surfaces and skips solids and ground surfaces', () => {
    const kinds = buildings[0]?.polygons.map((p) => p.kind);
    expect(kinds).toEqual(['roof', 'wall']);
  });

  it('keeps the ground surface as the footprint', () => {
    expect(buildings[0]?.footprint).toEqual([[0, 0, 0, 0, 4, 0, 4, 4, 0, 4, 0, 0, 0, 0, 0]]);
  });

  it('reads function, roof type, height and address', () => {
    expect(buildings[0]?.attributes).toEqual({
      function: '31001_1100',
      roofType: '3100',
      measuredHeight: 12.5,
      street: 'Markt',
      houseNumber: '3',
    });
  });

  it('reads both posList and pos coordinates', () => {
    const [roof, wall] = buildings[0]?.polygons ?? [];
    expect(roof?.rings[0]).toHaveLength(15);
    expect(wall?.rings[0]?.slice(6, 9)).toEqual([4, 0, 10]);
  });
});
