// Lane width in pixels, wider as the map zooms in. It is a function of the
// zoom alone: the same camera shows the same weight whether five services or
// fifty-two are drawn, so switching between the Stops and Services tabs does
// not change the lane width. The pitch follows the width, so every lane keeps
// its outline and its gap instead of thinning to fit a busier bundle.
//
// This module has no other imports, so the lanes page can load `sizes`
// without pulling the build-time geometry pipeline into the browser bundle.

// When zoomed out, a lane is hundreds of metres of ground: a 7 px lane at
// city scale is wider than the gap between two streets, so separate streets
// pile up on each other. Below LANE_TIGHT_ZOOM the lanes are a little over
// a pixel wide with no gap or casing, so a bundle is only as wide as its
// route count but still reads as a line rather than a hairline. From there
// they grow into the full look by LANE_LOOSE_ZOOM.
const LANE_TIGHT_ZOOM = 15.5;
const LANE_LOOSE_ZOOM = 18.0;
const TIGHT_WIDTH = 1.8;
// An outline only earns its pixels once the lane itself is a few pixels wide.
// Below that it is a sub-pixel dark fringe that muddies a zoomed-out bundle,
// so the casing fades in over a short width range instead of zooming in from
// the start of the loose ramp.
const CASING_MIN_WIDTH = 2.2;
const CASING_FADE = 1.2;
// Past LANE_LOOSE_ZOOM there is still room to grow: at street level the two
// sides of a road are tens of pixels apart, so a bolder lane reads as a
// transit map instead of a thin scribble over the basemap. The boost is
// linear in zoom and capped, so the lanes never swell into ribbons.
const LANE_BOOST_PER_ZOOM = 0.18;
const MAX_LANE_BOOST = 3;
const lerp = (from, to, t) => from + (to - from) * t;
const smoothstep = (t) => t * t * (3 - 2 * t);

export const sizes = (zoom) => {
  const t = Math.min(1, Math.max(0, (zoom - 10) / 6));
  // Beyond the loose zoom the lanes keep getting wider, so the closest
  // zooms show a bold transit map rather than the same width as z18.5.
  const boost = Math.min(
    MAX_LANE_BOOST,
    1 + Math.max(0, zoom - LANE_LOOSE_ZOOM) * LANE_BOOST_PER_ZOOM,
  );
  const grow = smoothstep(
    Math.min(
      1,
      Math.max(
        0,
        (zoom - LANE_TIGHT_ZOOM) / (LANE_LOOSE_ZOOM - LANE_TIGHT_ZOOM),
      ),
    ),
  );
  // Width and casing depend only on the zoom, never on how many services are
  // on screen. A busier bundle is wider, not thinner.
  const width = Math.max(
    TIGHT_WIDTH,
    lerp(TIGHT_WIDTH, (1.6 + 3.8 * t) * boost, grow),
  );
  const casingGate = smoothstep(
    Math.min(1, Math.max(0, (width - CASING_MIN_WIDTH) / CASING_FADE)),
  );
  const casingWidth = lerp(0, (0.55 + 0.25 * t) * boost, grow) * casingGate;
  // The gap between neighbouring lanes fades in with the zoom: a city-scale
  // bundle stays compact, a street-level one always has room to separate.
  const gap = smoothstep(
    Math.min(1, Math.max(0, (zoom - LANE_TIGHT_ZOOM) / 2)),
  );
  const spacing = width + casingWidth * 2 + gap * 0.25;
  return { spacing, width, casingWidth };
};
