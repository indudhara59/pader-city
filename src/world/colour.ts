/** Colour helpers shared by the map pipeline and the game (sRGB hex ↔ linear). */

export function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(value: number): number {
  const v = Math.min(1, Math.max(0, value));
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/** 0xRRGGBB → linear [r, g, b]. */
export function hexToLinearRgb(hex: number): [number, number, number] {
  return [srgbToLinear((hex >> 16) & 0xff), srgbToLinear((hex >> 8) & 0xff), srgbToLinear(hex & 0xff)];
}

export function linearRgbToHex([r, g, b]: [number, number, number]): number {
  return (linearToSrgb(r) << 16) | (linearToSrgb(g) << 8) | linearToSrgb(b);
}

/**
 * Surface colour (albedo) from the colour a surface has in an aerial photo.
 * The photo already contains sunlight and haze; the game lights the surface
 * again. So: restore some of the saturation the haze took away and remove the
 * brightness of the sunlight, keeping the hue the photo shows.
 */
export function photoToAlbedo(hex: number, saturation = 1.45, exposure = 0.62): number {
  const [r, g, b] = hexToLinearRgb(hex);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const boost = (c: number) => Math.max(0, luminance + (c - luminance) * saturation) * exposure;
  return linearRgbToHex([boost(r), boost(g), boost(b)]);
}
