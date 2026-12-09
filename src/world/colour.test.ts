import { describe, expect, it } from 'vitest';
import { hexToLinearRgb, linearRgbToHex, photoToAlbedo } from './colour';

describe('colour', () => {
  it('round-trips sRGB hex through linear', () => {
    for (const hex of [0x000000, 0xffffff, 0x884433, 0x7c7172])
      expect(linearRgbToHex(hexToLinearRgb(hex))).toBe(hex);
  });

  it('turns a hazy sunlit photo colour into a darker, more saturated albedo', () => {
    const albedo = hexToLinearRgb(photoToAlbedo(0x8c6a5e));
    const photo = hexToLinearRgb(0x8c6a5e);
    expect(albedo[0] + albedo[1] + albedo[2]).toBeLessThan(photo[0] + photo[1] + photo[2]);
    // Red stays the strongest channel and pulls further ahead.
    expect(albedo[0] / albedo[2]).toBeGreaterThan(photo[0] / photo[2]);
  });

  it('leaves greys grey', () => {
    const [r, g, b] = hexToLinearRgb(photoToAlbedo(0x808080));
    expect(r).toBeCloseTo(g, 3);
    expect(g).toBeCloseTo(b, 3);
  });
});
