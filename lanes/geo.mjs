// Small shared geometry helper with no other imports, so the lanes page does
// not pull the build-time preprocessing code into its bundle.

const METRES_PER_DEGREE = 111320;

export const metresBetween = (a, b) => {
  const lat = ((a[1] + b[1]) / 2) * (Math.PI / 180);
  return Math.hypot(
    (b[0] - a[0]) * Math.cos(lat) * METRES_PER_DEGREE,
    (b[1] - a[1]) * METRES_PER_DEGREE,
  );
};
