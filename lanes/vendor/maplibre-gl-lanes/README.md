# maplibre-gl-lanes (vendored fork)

This directory contains the sources of
[`maplibre-gl-lanes`](https://github.com/c0nsumer/maplibre-gl-lanes) **v1.7.0**
(MIT, see `LICENSE`), vendored so BusRouter SG's `lanes/` mini-site can patch
its junction and ordering behaviour for a very dense bus network.

## Provenance

- Upstream: https://github.com/c0nsumer/maplibre-gl-lanes
- Version: `1.7.0` (the version pinned in the root `package.json` dependency
  this replaces)
- Vendored from the upstream `src/` tree, plus `docs/algorithms.md` as
  `ALGORITHMS.md` for reference.
- `build.mjs` is adapted from upstream `scripts/build.mjs`: it builds only the
  ESM bundle the app imports, and skips the demo and type declarations.

## Build

`build.mjs` runs automatically before `npm start` and `npm run build` (root
`prestart` / `prebuild`). It writes `lib/maplibre-gl-lanes.js`, which
`lanes/lanes.js` imports. The bundle stays visible to git because Parcel does
not watch ignored paths; the source map and `README.txt` beside it are local
only. The dev server normally picks up a rebuild in place, but it can serve a
stale bundle after a production build has shared the same `dist/`; if a change
does not appear, restart `npm start` and clear `.parcel-cache`.

To build by hand:

```bash
node lanes/vendor/maplibre-gl-lanes/build.mjs
```

## Changes from upstream

Local changes are listed here as they make the lanes mini-site work for a very
dense network. A future update can rebase or upstream them:

1. **`src/core/layout.ts`, `connector()` — no long-way hooks.** A connector
   that leaves one lane and rejoins another can swing the long way round and
   still not cross itself, so the old `selfIntersects` guard let it through
   (the UIC Bldg Y-merge produced −250° loops). A connector now has to turn no
   further than the angle between the two lanes, plus 0.6 rad of slack;
   otherwise its Bezier handles are shortened until it turns the short way.
   This also replaces the old cusp-only `ahead < 0` guard, so it catches
   self-intersections in every connector. `deriveCliqueConnectors()` gets the
   same test: a derived offset that turns much further than the reference is
   dropped, so one bad reference can no longer loop a whole group.
2. **`src/core/order.ts` — lane-change cost.** The cost model only counted
   crossings, so a route could take a free U-turn connector across a junction.
   `OrderOptions.laneChange` (default 5) charges a route for moving lanes
   across a node, scaled by the bundle width, so the solver prefers orders
   where routes that continue stay near the lane they arrive in. At the UIC
   and Tanjong Pagar stops it cuts the sharpest connector turns (144° down to
   108° at Tanjong Pagar z17) at the same bundle size; the island-wide
   605-service view orders about 15 % slower, and 0 turns the term off.
3. **Junction merge thresholds as options.** `LayoutOptions` (and therefore
   `LaneLayerOptions`, including the worker request) gains
   `mergeBelowBundleWidths` and `mergeLaneChangeFactor`, both default 1 to keep
   upstream behaviour. Raising them folds more short arms into their junction
   before their lane changes can loop. `mergeMaxEdgePx` (default 96) caps the
   fold: an edge longer than that many px is never merged, however wide its
   bundle is. Without the cap the bundle-width test grows with the number of
   routes, and on a 52-route bundle at z18 (over 400 px across) it folded every
   block shorter than 90 m into a junction, which left those roads with no lane
   of their own while their lanes were drawn through the junction beside them.
4. **`src/core/geometry.ts`, `src/core/layout.ts` — circular-arc rounding.**
   Bends and corners used a quadratic fillet with the corner as control point.
   A quadratic's offset is a different curve, so the inside lanes of a wide
   bundle pinched together at a bend. Rounds are now true circular arcs
   (`arcFillet`): the parallel offset of an arc is an arc, so lane spacing
   survives the bend. `roundBends` and `roundCorners` both take a *minimum*
   radius and derive the tangent length from the bend's angle, and `roundedPx`
   sets it to the bundle's half-width plus two lanes, so a bend under a wide
   bundle cannot fold its inside lanes. Arcs are sampled to 0.05 px of chord
   error with at most 32 points. Junction connector turns (`cornerTurn`) use
   the same arc instead of a quadratic, and now take the same bundle-width
   minimum radius as bends inside an edge: the caller passes
   `cornerRadius(st, [edgeU, edgeV])` and the radius is turned into the
   tangent length `R * tan(turn / 2)` the arc needs, with the old lane-pitch
   floor kept for single-lane corners. Curved connectors sample at least
   eight points (a 4 px hook no longer reads as a faceted V), and
   `splitAtNodes()` drops repeated vertices from connector coords and anchors
   in lockstep so no zero-length segment or misaligned anchor is left.

5. **`src/core/order.ts` — `greedyOnly` for very large graphs.** A graph of a
   few thousand multi-route edges cannot run the full two-pass solver
   interactively. `OrderOptions.greedyOnly` stops after the greedy
   propagation from the busiest edge, which keeps a coherent local order at
   roughly a tenth of the cost. It remains available as a debug option; the
   lanes build script runs the full solve for both graphs.
6. **`src/core/order.ts` — faster ordering and worker warm-up.**
   `alignSwaps()` applies each improving alignment immediately against cached
   node costs instead of rescanning for one global best move; the default
   anneal budget is 50 moves per multi-route edge (down from 400); the
   large-edge swap descent reuses positions in place; and `warmWorkers()`
   starts the layout/order workers during data loading so their script
   startup overlaps it.
7. **`src/core/layout.ts` — path sanitiser.** After layout, each emitted
   path drops numerical duplicate vertices (< 0.01 px) and micro reversal
   spikes (a turn > ~105° out and back), in lockstep with its anchors, so no
   zero-length segment or hairpin kink reaches the renderer or SVG exporter.
   Connector curves keep at least eight samples, and `splitAtNodes()` cleans
   connector coords and anchors together.
8. **`src/render/layer.ts` — overlap blend modes.** `LaneLayerOptions.blend`
   (and `setBlend()`) recreates MapLibre 6's `line-layer-blend` inside the
   custom layer, which owns its GL state: `normal`, `screen`, `plus-lighter`,
   `lighten`, `darken` and `multiply`. When the mode is not `normal` the lanes
   are forced through the offscreen target so they mix with each other, not
   with the basemap, and the composite is laid on the map with plain alpha.
   `darken` and `multiply` clear the offscreen target to transparent white
   instead, since white is their identity colour; the composite still drops
   those empty pixels by alpha, so the white never reaches the map. For every
   non-normal mode, fills render into that mixed target and casings render
   into a second plain target underneath (composited first), so a white casing
   never joins the blend and a fill is never blended over its own casing.
   Fills inside the mixed target use the same per-route depth mark as
   translucent fills, so a route's own overlapping round caps at lane/connector
   seams blend only once; otherwise Screen/Plus (and Multiply/Darken) draw a
   pastel or dark bubble of every colour along each node cut.

9. **`src/core/order.ts`, `src/core/graph.ts` — build-time ordering support.**
   `OrderOptions.exactComponents` solves a connected component exactly by
   enumerating its lane orders when the combined permutation space is below
   the given limit (and every edge has at most six routes); the lanes page
   passes 20,000 from `lanes/build-data.mjs`. `filterGraph()` now keeps the
   surviving routes' relative `order` from the full-network solve and drops
   nodes with no remaining ports, so a filtered precomputed graph is ready
   for `stabilizeLanes()`/layout without re-ordering. The layout worker also
   forwards `mergeMaxEdgePx` now (the option was previously lost across the
   worker boundary).

10. **`src/core/graph.ts` — optional path ids per edge.** `LineGraphOptions.pathProperty` (e.g. `pathIndex`) records which source paths of each route follow an edge on `GraphEdge.paths`. It does not split edges; the lanes stop view uses it to draw the direction that calls at the selected stop first so its label wins the collision slot.

11. **`src/core/layout.ts` — connector fold at wide bundles.** A branch that
    leaves a wide bundle from a lane far from the centre put its cut end behind
    the incoming lane's cut (the branch's front cutback was capped at eight lane
    pitches), so the cubic connector doubled back into a small hook at high
    zoom. `junctionFronts()` now also ensures each port's cutback reaches the
    other port's lane offset projected along that edge (scaled by the sine of
    the turn, so straight-through pairs are unchanged). `connector()` also
    rejects Bezier samples that overshoot past their cut ends along the chord
    and shortens the handles until they stay between them.

Bundle width stays a `sizes()` concern (the app caps it in screen pixels), and
per-edge baselines stay in `stabilizeLanes()` (`maxDrift`, `driftWeight`,
`iterations` are already options). The pass now seeds its baselines from a
spanning tree of the transition graph, anchored on each component's widest
edge, before the median descent, so a fork starts aligned instead of at the
centered local minimum; the app raises
`maxDrift` from the library's half-lane default to 6, enough for a 22-lane
trunk splitting into 12- and 10-lane branches.
