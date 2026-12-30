// Deterministic colors for bus services.
// Colors are built in OKLCH. By default they share one lightness, so all
// colors have the same perceived brightness and yellow does not look
// brighter than blue. The hue is a continuous angle taken from the service
// hash rather than one of a few fixed angles: a 24-step wheel put several
// services of one bundle into the same pink-red arc, where they read as one
// stripe. The chroma changes too, and the vivid set used for lanes varies
// lightness, so services that land near the same hue still separate.

// Mid-tone colours, the default look: readable as a swatch on white and as a
// line on a pale basemap.
const LIGHTNESS = 0.63;
const CHROMA_STEPS = [0.085, 0.115, 0.145];
// A stronger set for the lanes page, where a service is a wide stroke on a
// pale map separated from its neighbours by a white casing: richer chroma and
// slightly darker midtones keep every lane a solid colour instead of a pastel
// wash. Three lightness steps as well as three chroma steps, so two services
// that land on the same hue are still told apart by a small lightness
// difference. Neighbouring lanes in a bundle are the case that matters: they
// are often consecutive service numbers, and a shared hue with the same
// lightness read as one wide stripe.
const VIVID_LIGHTNESS_STEPS = [0.56, 0.61, 0.66];
const VIVID_CHROMA_STEPS = [0.17, 0.21, 0.25];

const hashString = (string) => {
  let hash = 2166136261;
  for (let i = 0; i < string.length; i += 1) {
    hash ^= string.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

// OKLab to linear sRGB.
const toLinearSrgb = (lightness, a, b) => {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
};

const inGamut = (rgb) => rgb.every((value) => value >= -0.001 && value <= 1.001);

const encodeChannel = (value) => {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * clamped ** (1 / 2.4) - 0.055;
};

const toHex = (rgb) =>
  '#' +
  rgb
    .map((value) =>
      Math.round(encodeChannel(value) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

const oklchToHex = (lightness, chroma, hue) => {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  let rgb = toLinearSrgb(lightness, a, b);
  if (!inGamut(rgb)) {
    // Keep the lightness and the hue. Reduce the chroma until it fits.
    let low = 0;
    let high = chroma;
    for (let i = 0; i < 20; i += 1) {
      const middle = (low + high) / 2;
      const candidate = toLinearSrgb(
        lightness,
        middle * Math.cos(radians),
        middle * Math.sin(radians),
      );
      if (inGamut(candidate)) {
        low = middle;
        rgb = candidate;
      } else {
        high = middle;
      }
    }
  }
  return toHex(rgb);
};

export const serviceColor = (number, name = '', options = {}) => {
  const {
    vivid = false,
  } = options;
  const steps = vivid ? VIVID_CHROMA_STEPS : CHROMA_STEPS;
  const hash = hashString(`${number}|${name}`);
  const hue = (hash >>> 6) % 360;
  const step = (hash >>> 8) % steps.length;
  const lightness = vivid ? VIVID_LIGHTNESS_STEPS[step] : LIGHTNESS;
  return oklchToHex(lightness, steps[step], hue);
};
