/**
 * Lane polylines in world pixels at one zoom. As in LOOM's renderer, an edge's lanes are offsets
 * of its centerline cut back by a node front, and connectors join each route across the node. A
 * lane that ends where other routes pass through runs to the node instead (see `drawOrder`).
 */

import type {GraphEdge, GraphNode, LaneAppearance, LineGraph} from './graph.js';
import {openFolds} from './folds.js';
import {restack} from './stacking.js';
import {
    boundsIntersect,
    connectorCurve,
    intersectLines,
    endDirection,
    endDirectionOver,
    offsetPolyline,
    offsetPolylineAnchored,
    offsetPolylineSlidingAnchored,
    selfIntersects,
    polylineBounds,
    polylineLength,
    removeLoopsAnchored,
    reversed,
    arcFillet,
    roundBends,
    simplify,
    simplifyRank,
    simplifyRanked,
    startDirection,
    startDirectionOver,
    trimPolyline,
    type Bounds,
    type Polyline,
    type Vec,
} from './geometry.js';

export interface LaneSizes {
    /** Center-to-center distance between adjacent lanes, px. */
    spacing: number;
    /** Lane fill width, px. */
    width: number;
    /** Casing (outline) width on each side, px. */
    casingWidth: number;
}

export interface LanePath {
    route: string;
    /** The route's look on this piece, with any per-edge override applied. */
    look: LaneLook;
    /** World pixel coordinates at the layout zoom, flat [x, y, ...]. */
    coords: Polyline;
    /** Per vertex, its ground point (world px); `coords - anchors` holds at other zooms. */
    anchors: Polyline;
    kind: 'lane' | 'connector';
    /** The route's direction of travel along `coords`: 1 with them, -1 against, 0 where the route's features cross the edge both ways. */
    travel: 1 | -1 | 0;
    /** Distance (px at the layout zoom) along the route where this path starts; keeps dash phase continuous. */
    startDistance: number;
    /**
     * The graph edge: a lane's own, and for a connector piece the edge on its side of the node. A
     * connector is cut at every node it crosses, so each piece lies along one edge.
     */
    edge: number;
    /** Connectors only: the junction's node, where the connector leaves its first edge. */
    node?: number;
    /** Connectors only: the drawn edges the whole connector joins, arrived on and left on. */
    between?: [number, number];
}

export interface Layout {
    readonly zoom: number;
    /** Pixels per Mercator unit at this zoom. */
    readonly scale: number;
    readonly paths: LanePath[];
    /**
     * Route ids in drawing order: routes whose lanes end under other bundles come first, and no
     * route is drawn between the lanes of a group it crosses (see `stacking.ts`).
     */
    readonly drawOrder: string[];
    /** Mercator bounds used for culling, if any. */
    readonly bounds: Bounds | null;
    /** Edges too short to draw at this zoom; their routes cross them on connectors. */
    readonly mergedEdges: number[];
    readonly stats: {edges: number; edgesBuilt: number; edgesMerged: number; nodes: number; vertices: number; ms: number};
}

/** Lane sizes at a given zoom, so spacing and widths can follow the zoom. */
export type SizesAtZoom = (zoom: number) => LaneSizes;

export interface LayoutOptions {
    /** Only build geometry intersecting these Mercator bounds. */
    bounds?: Bounds | null;
    /** Round the bends of centerlines, within 1.5 px of the path. Default true. */
    smooth?: boolean;
    /**
     * Push apart the legs of a fold tighter than the bundle is wide, by at most half the bundle
     * width. Default true.
     */
    openFolds?: boolean;
    /** Only emit these routes' paths; the others still shape the geometry. */
    routes?: Iterable<string>;
    /** Per-edge look of a route's lane; each piece of a connector takes the look of its own edge. */
    laneStyle?: LaneStyle;
    /** Reuse zoom-dependent work between calls, as during a pan (see `LayoutCache`). */
    cache?: LayoutCache;
    /**
     * Merge an edge into its junction when it is shorter than this many widest bundles at its
     * ends. Default 1. Raising it folds more short arms so their lane changes do not loop.
     */
    mergeBelowBundleWidths?: number;
    /**
     * Merge an edge when the lane changes at its ends need this many times the room it has.
     * Default 1. Raising it merges arms whose lanes cannot finish changing before the next node.
     */
    mergeLaneChangeFactor?: number;
    /**
     * Never merge an edge longer than this many px, whatever its bundle asks for. The bundle test
     * is relative to the bundle's own width, and a bundle is as wide as the zoom makes it: at
     * z18 a 52-route bundle is over 400 px across, so every block shorter than that folded into a
     * junction and the road under the lanes was left bare. A visible stretch of road keeps its
     * lanes. Default 96.
     */
    mergeMaxEdgePx?: number;
}

/**
 * Must be a pure function of edge and route: a callback cannot cross to a worker, so it is resolved
 * into a table per (edge, route) when set.
 */
export type LaneStyle = (edge: GraphEdge, route: string) => LaneAppearance | null | undefined;

/** A route's appearance with any per-edge override applied; paths that look alike share one object. */
export interface LaneLook {
    color: string;
    dash?: [number, number];
    dashColor?: string;
    dashCap?: 'butt' | 'round' | 'square';
}

const SIMPLIFY_TOLERANCE_PX = 0.25;
/** Simplification tolerance per px of widest offset: zigzags hidden under a bundle cross its lanes. */
const GENERALIZE_PER_OFFSET = 0.25;
const MIN_FRONT_MARGIN_LANES = 0.6;
/** A connector piece shorter than this, px, is a cut at its end, and joins its neighbor. */
const MIN_PIECE_PX = 1e-3;
const MAX_FRONT_FRACTION = 0.42;
/** Below this many lane pitches a clique's reference curve is not shared (see `buildGroup`). */
const CLIQUE_MIN_REF_LANES = 1.5;
/** Steepest connector slide, px of shift per px: the shortest room `junctionFronts` gives. */
const MAX_SLIDE_SLOPE = 0.4;
/** Solo lane ease length in lane pitches: half a lane of shift then turns under four degrees. */
const SOLO_EASE_LANES = 12;
const SOLO_EASE_STEPS = 6;
/** Default for `LayoutOptions.mergeBelowBundleWidths`; on RAMBA, below 1.0 edges folded. */
const MERGE_BELOW_BUNDLE_WIDTHS = 1;
/** Default for `LayoutOptions.mergeMaxEdgePx`: a road stretch longer than this is never folded. */
const MERGE_MAX_EDGE_PX = 96;
/** Rounds of merging; each round can change which lane changes cross which edges. */
const MAX_MERGE_PASSES = 4;
/**
 * A rounded bend keeps a solo lane within this many px of the path at every zoom. A lane is a
 * claim about where the path is; 1.5 px rounds a 30 degree bend over about 23 px of path and is
 * below what a chevron or marker drawn on the source line shows as off. See `bendBudget`.
 */
const BEND_DEVIATION_PX = 1.5;
/** Bends sharper than this are corners the data means, rounded by `CORNER_RADIUS_LANES` instead. */
const CORNER_BEND_DEG = 60;
/**
 * A junction turn runs to where the two lines meet and rounds that corner, so a T looks like a T.
 * Turns under `CORNER_MIN_TURN_DEG`, or corners over `CORNER_MAX_REACH` chords away, keep the arc.
 * The radius is a *minimum*: a corner under a bundle is widened to the bundle's half-width plus two
 * lanes, because an arc of radius R keeps an inside lane offset by W on a radius R - W, and a sharp
 * corner at a fixed small radius folds the inside lanes together (`cornerRadius`).
 */
const CORNER_RADIUS_LANES = 1.5;
const CORNER_MIN_TURN_DEG = 60;
const CORNER_MAX_REACH = 1.5;
/**
 * A corner or a curve is built between two cut ends, which at low zoom can be eight lanes from
 * their node. Where the path bends inside that cut, the connector would leave the mapped line; past
 * this many lanes beyond its own offset, it follows the line instead.
 */
const FOLLOW_ABOVE_LANES = 1;
/**
 * A sliding piece is snapped to the lane ends it joins, which can pull an end across the path.
 * The hook that leaves is cut like an offset loop, within this many lanes of path.
 */
const SNAP_HOOK_LANES = 3;

/**
 * Zoom-dependent work and built pieces kept between rebuilds at one zoom. It resets itself when the
 * graph, zoom, sizes, `smooth`, `openFolds` or `laneStyle` changes. Its layouts share `LanePath`
 * objects, whose `startDistance` is set once per zoom from every piece of the route.
 */
export class LayoutCache {
    private state: ZoomState | null = null;

    clear(): void {
        this.state = null;
    }

    /** @internal */
    stateFor(g: LineGraph, zoom: number, style: LaneSizes, smooth: boolean, openFolds: boolean, laneStyle: LaneStyle | null, mergeBelow: number, mergeChange: number, mergeMax: number): ZoomState {
        const s = this.state;
        if (s && s.graph === g && s.zoom === zoom && s.spacing === style.spacing && s.width === style.width &&
            s.casing === style.casingWidth && s.smooth === smooth && s.openFolds === openFolds && s.laneStyle === laneStyle &&
            s.mergeBelow === mergeBelow && s.mergeChange === mergeChange && s.mergeMax === mergeMax) {
            return s;
        }
        return (this.state = zoomState(g, zoom, style, smooth, openFolds, laneStyle, mergeBelow, mergeChange, mergeMax));
    }
}

interface Lane {
    points: Polyline;
    anchors: Polyline;
}

/** One route's connector across a junction, planned before any geometry. */
interface ConnMember {
    route: string;
    key: number;
    /** The same port for a tail. */
    pu: JunctionPort;
    pv: JunctionPort;
    /** Lane offset arriving, and leaving, px, signed in the direction of travel. */
    lateral: number;
    lateralOut: number;
    via: {edge: number; forward: boolean}[];
    /** The route crosses the same merged edge on another connector of this junction. */
    forked?: boolean;
    /** Set on the fallback connector of a route that starts or ends inside the junction. */
    plan?: TailPlan;
}

/** Connectors making the same turn between the same two edges: one clique (see `buildGroup`). */
interface ConnGroup {
    edgeU: number;
    edgeV: number;
    members: ConnMember[];
}

/** A route that starts or ends inside a junction, and how it is drawn there. */
interface TailPlan {
    tail: JunctionTail;
    port: JunctionPort;
    key: number;
    /** 0 before the geometry has decided, 1 one sliding piece, 2 plain lanes and a Bezier. */
    mode: 0 | 1 | 2;
    /**
     * The sliding piece, in mode 1. Two tails that differ only in their middle merged edges
     * (parallel edges) share a key, so a later build cannot find each one's slide by key.
     */
    slide?: LanePath[];
}

interface ZoomState {
    graph: LineGraph;
    zoom: number;
    scale: number;
    spacing: number;
    width: number;
    casing: number;
    smooth: boolean;
    openFolds: boolean;
    laneStyle: LaneStyle | null;
    mergeBelow: number;
    mergeChange: number;
    mergeMax: number;
    looks: Map<string, LaneLook>;
    /** A lane key is `edge * routeCount + routeIndex`. */
    routeIndex: Map<string, number>;
    routeCount: number;
    /** Signed lane offset per lane key, px. */
    offsets: Float64Array;
    /** Per edge: the centerline in px at this zoom, simplified but not smoothed. */
    simplePx: Polyline[];
    edgeLen: Float64Array;
    dirA: Vec[];
    dirB: Vec[];
    short: Uint8Array;
    junctions: Junction[];
    /** Per junction: its connector groups and its tails, planned on first use. */
    groups: (ConnGroup[] | undefined)[];
    tails: (TailPlan[] | undefined)[];
    /** Whether a route continues through an edge end, at `(edge * 2 + end) * routeCount + routeIndex`. */
    continues: Uint8Array;
    frontA: Float64Array;
    frontB: Float64Array;
    mergedEdges: number[];
    drawOrder: string[];
    preparedPx: (Polyline | undefined)[];
    /** Per lane key: the lane, and the path emitted for it; null where it has none. */
    lanes: (Lane | undefined)[];
    lanePaths: (LanePath | null | undefined)[];
    /** Per connector key, null once the geometry has refused it. */
    connPaths: Map<number, LanePath[] | null>;
    /** Routes whose pieces carry their dash phase (see `assignDashPhase`). */
    phased: Set<string>;
}

/** @internal A classic-script page has no type checker; a misspelled size would become a NaN mesh. */
export function checkedSizes(sizesAt: SizesAtZoom, zoom: number): LaneSizes {
    requireSizesFunction(sizesAt);
    const s = sizesAt(zoom);
    const ok = (v: unknown, min: number) => typeof v === 'number' && Number.isFinite(v) && v >= min;
    if (!s || !ok(s.spacing, 0) || !ok(s.width, 0) || !ok(s.casingWidth, 0) || s.spacing === 0 || s.width === 0) {
        const got = s && typeof s === 'object' ? JSON.stringify({spacing: s.spacing, width: s.width, casingWidth: s.casingWidth}, (_k, v) => (v === undefined ? 'undefined' : typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)) : String(s);
        throw new TypeError(`maplibre-gl-lanes: \`sizes(${zoom})\` must return {spacing, width, casingWidth} as finite numbers in px, with spacing and width above 0; got ${got}`);
    }
    return s;
}

/** @internal An options object takes any key, so a misspelled `sizes` arrives as `undefined`. */
export function requireSizesFunction(sizesAt: unknown): asserts sizesAt is SizesAtZoom {
    if (typeof sizesAt !== 'function') {
        throw new TypeError('maplibre-gl-lanes: `sizes` must be a function of the zoom that returns {spacing, width, casingWidth}');
    }
}

/** Remove repeated vertices and sub-pixel reversal spikes from a path and its anchors together. */
function cleanPathVertices(coords: Polyline, anchors: Polyline): [Polyline, Polyline] | null {
    if (coords.length < 4) return null;
    const minStep = 0.01;
    const spikeCos = -0.25; // a reversal sharper than ~105 degrees
    // Almost every path is already clean. Check for a duplicate or reversal
    // first so the common case allocates nothing; the cleaning pass below is
    // only paid for by paths that actually need it.
    let needsClean = false;
    for (let i = 2; i < coords.length; i += 2) {
        if (Math.hypot(coords[i] - coords[i - 2], coords[i + 1] - coords[i - 1]) < minStep) {
            needsClean = true;
            break;
        }
    }
    if (!needsClean) {
        for (let i = 2; i < coords.length - 2; i += 2) {
            const ax = coords[i] - coords[i - 2], ay = coords[i + 1] - coords[i - 1];
            const bx = coords[i + 2] - coords[i], by = coords[i + 3] - coords[i + 1];
            const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
            if (la < minStep || lb < minStep) continue;
            if ((ax * bx + ay * by) / (la * lb) < spikeCos) {
                needsClean = true;
                break;
            }
        }
    }
    if (!needsClean) return null;
    const outC: Polyline = [], outA: Polyline = [];
    let changed = false;
    for (let i = 0; i < coords.length; i += 2) {
        const x = coords[i], y = coords[i + 1];
        const ax = i + 1 < anchors.length ? anchors[i] : x;
        const ay = i + 1 < anchors.length ? anchors[i + 1] : y;
        if (outC.length >= 2) {
            const lx = outC[outC.length - 2], ly = outC[outC.length - 1];
            if (Math.hypot(x - lx, y - ly) < minStep) {
                changed = true;
                continue;
            }
        }
        let skip = false;
        while (outC.length >= 4) {
            const n = outC.length;
            const cx = outC[n - 4], cy = outC[n - 3];
            const px = outC[n - 2], py = outC[n - 1];
            const v1x = px - cx, v1y = py - cy;
            const v2x = x - px, v2y = y - py;
            const len1 = Math.hypot(v1x, v1y), len2 = Math.hypot(v2x, v2y);
            if (len1 < minStep || len2 < minStep) break;
            const cos = (v1x * v2x + v1y * v2y) / (len1 * len2);
            if (cos < spikeCos) {
                outC.length -= 2;
                outA.length -= 2;
                changed = true;
                if (outC.length >= 2) {
                    const llx = outC[outC.length - 2], lly = outC[outC.length - 1];
                    if (Math.hypot(x - llx, y - lly) < minStep) {
                        changed = true;
                        skip = true;
                        break;
                    }
                }
                continue;
            }
            break;
        }
        if (skip) continue;
        outC.push(x, y);
        outA.push(ax, ay);
    }
    return changed ? [outC, outA] : null;
}

export function layoutAtZoom(g: LineGraph, zoom: number, styleAt: SizesAtZoom, opts: LayoutOptions = {}): Layout {
    const t0 = performance.now();
    const smooth = opts.smooth ?? true;
    const open = opts.openFolds ?? true;
    const laneStyle = opts.laneStyle ?? null;
    const mergeBelow = opts.mergeBelowBundleWidths ?? 1;
    const mergeChange = opts.mergeLaneChangeFactor ?? 1;
    const mergeMax = opts.mergeMaxEdgePx ?? MERGE_MAX_EDGE_PX;
    const style = checkedSizes(styleAt, zoom);
    const st = opts.cache ? opts.cache.stateFor(g, zoom, style, smooth, open, laneStyle, mergeBelow, mergeChange, mergeMax) : zoomState(g, zoom, style, smooth, open, laneStyle, mergeBelow, mergeChange, mergeMax);
    const bounds = opts.bounds ?? null;
    const only = opts.routes ? new Set(opts.routes) : null;

    // 0. The viewport decides only what is emitted, never a piece's shape: fronts need every edge.
    const inView = new Uint8Array(g.edges.length);
    for (const e of g.edges) {
        if (!bounds) {
            inView[e.id] = 1;
            continue;
        }
        if (!e.bounds) e.bounds = polylineBounds(e.coords);
        inView[e.id] = boundsIntersect(e.bounds, bounds) ? 1 : 0;
    }

    const paths: LanePath[] = [];
    const laneIndex = new Map<number, LanePath>();
    let vertices = 0;
    let edgesBuilt = 0;

    // 1. Lanes.
    for (const e of g.edges) {
        if (!inView[e.id] || st.short[e.id]) continue;
        edgesBuilt++;
        for (const r of e.routes) {
            if (only && !only.has(r)) continue;
            const path = lanePathOf(st, e.id, r);
            if (!path) continue;
            laneIndex.set(laneKey(st, e.id, r), path);
            vertices += path.coords.length / 2;
            paths.push(path);
        }
    }

    // 2. Tails: one piece sliding along the merged edges to the route's end, or where there is
    //    nothing to slide along, plain lanes on the merged edges that a Bezier from step 3 joins.
    for (let ji = 0; ji < st.junctions.length; ji++) {
        if (!touchesView(st.junctions[ji], inView)) continue;
        const tails = planJunction(st, ji).tails;
        for (const plan of tails) {
            const t = plan.tail;
            if (!inView[plan.port.edge] && !t.edges.some((s) => inView[s.edge])) continue;
            resolveTail(st, plan);
            if (plan.mode !== 1 || (only && !only.has(t.route))) continue;
            for (const path of plan.slide!) {
                vertices += path.coords.length / 2;
                paths.push(path);
            }
        }
        for (const plan of tails) {
            if (plan.mode === 1 || (only && !only.has(plan.tail.route))) continue;
            for (const {edge} of plan.tail.edges) {
                const k = laneKey(st, edge, plan.tail.route);
                if (!inView[edge] || laneIndex.has(k)) continue;
                const path = lanePathOf(st, edge, plan.tail.route);
                if (!path) continue;
                laneIndex.set(k, path);
                vertices += path.coords.length / 2;
                paths.push(path);
            }
        }
        for (const isl of st.junctions[ji].islands) {
            if ((only && !only.has(isl.route)) || !isl.steps.some((s) => inView[s.edge])) continue;
            for (const path of islandPaths(st, isl)) {
                if (path.kind === 'lane') {
                    const k = laneKey(st, path.edge, isl.route);
                    if (laneIndex.has(k)) continue;
                    laneIndex.set(k, path);
                }
                vertices += path.coords.length / 2;
                paths.push(path);
            }
        }
    }

    // 3. Connectors.
    for (let ji = 0; ji < st.junctions.length; ji++) {
        if (!touchesView(st.junctions[ji], inView)) continue;
        for (const grp of planJunction(st, ji).groups) {
            if (!inView[grp.edgeU] || !inView[grp.edgeV]) continue;
            buildGroup(st, grp);
            for (const m of grp.members) {
                // A tail that slides needs no connector: step 2 drew the slide.
                if (m.plan?.mode === 1 || (only && !only.has(m.route))) continue;
                for (const path of st.connPaths.get(m.key) ?? []) {
                    vertices += path.coords.length / 2;
                    paths.push(path);
                }
            }
        }
    }

    // 4. Drop numerical duplicates and micro spikes a tight offset can leave
    //    (a point that shoots out and comes straight back), keeping anchors in
    //    lockstep. A 166-degree reversal over a few pixels is a spike, not a
    //    bend: real bends are sampled at <= 15 degrees.
    for (let i = paths.length - 1; i >= 0; i--) {
        const p = paths[i];
        const cleaned = cleanPathVertices(p.coords, p.anchors);
        if (!cleaned) continue;
        if (cleaned[0].length < 4) {
            paths.splice(i, 1);
            continue;
        }
        p.coords = cleaned[0];
        p.anchors = cleaned[1];
    }
    vertices = paths.reduce((sum, p) => sum + p.coords.length / 2, 0);

    // 5. Dash phase, once per zoom state for each dashed route that is drawn: it is read off every
    //    piece of the route, in or out of view, so it does not move with the viewport.
    for (const p of paths) {
        if (p.look.dash && !st.phased.has(p.route)) {
            assignDashPhase(st, p.route);
            st.phased.add(p.route);
        }
    }

    return {
        zoom,
        scale: st.scale,
        paths,
        drawOrder: st.drawOrder,
        bounds,
        mergedEdges: st.mergedEdges,
        stats: {edges: g.edges.length, edgesBuilt, edgesMerged: st.mergedEdges.length, nodes: g.nodes.length, vertices, ms: performance.now() - t0},
    };
}

function zoomState(g: LineGraph, zoom: number, style: LaneSizes, smooth: boolean, openFolds: boolean, laneStyle: LaneStyle | null, mergeBelow: number, mergeChange: number, mergeMax: number): ZoomState {
    const {spacing, width, casingWidth: casing} = style;
    const scale = 512 * Math.pow(2, zoom);
    const E = g.edges.length;

    const routeIndex = new Map<string, number>();
    for (const r of g.routes.keys()) routeIndex.set(r, routeIndex.size);
    for (const e of g.edges) for (const r of e.routes) if (!routeIndex.has(r)) routeIndex.set(r, routeIndex.size);
    const routeCount = Math.max(1, routeIndex.size);
    const offsets = new Float64Array(E * routeCount);
    for (const e of g.edges) {
        const k = e.order.length;
        for (let p = 0; p < k; p++) {
            const r = routeIndex.get(e.order[p]);
            if (r !== undefined) offsets[e.id * routeCount + r] = ((k - 1) / 2 - p + (e.baseline ?? 0)) * spacing;
        }
    }

    // Every edge is simplified up front, so the merge decisions below do not depend on which
    // viewport asked first.
    const simplePx: Polyline[] = new Array(E);
    const edgeLen = new Float64Array(E);
    const dirA: Vec[] = new Array(E);
    const dirB: Vec[] = new Array(E);
    for (const e of g.edges) {
        const widest = ((e.routes.length - 1) / 2 + Math.abs(e.baseline ?? 0)) * spacing;
        // Simplified in Mercator so only the surviving vertices are scaled. The split tree is the
        // same at every zoom, so it is ranked once and filtered here.
        if (!e.simplifyRank) e.simplifyRank = simplifyRank(e.coords);
        const p = simplifyRanked(e.coords, e.simplifyRank, Math.max(SIMPLIFY_TOLERANCE_PX, GENERALIZE_PER_OFFSET * widest) / scale);
        for (let i = 0; i < p.length; i++) p[i] *= scale;
        simplePx[e.id] = p;
        edgeLen[e.id] = polylineLength(p);
        // A fillet never reaches an edge's end, so the drawn line leaves along the first segment.
        dirA[e.id] = startDirection(p);
        dirB[e.id] = endDirection(p).map((v) => -v) as Vec;
    }

    // An edge too short for its bundles or lane changes merges its nodes into one junction (LOOM's
    // meta node); left alone, the cut-backs from both ends fold into loops. Shallow-angle clearance
    // is deliberately not a trigger: it can exceed a whole hairpin. See docs/algorithms.md.
    const halfWidth = (e: GraphEdge) => ((e.routes.length - 1) / 2) * spacing + width / 2 + casing;
    const laneOffsetTravel = (e: GraphEdge, r: string, forward: boolean) => {
        const off = offsets[e.id * routeCount + routeIndex.get(r)!];
        return forward ? off : -off;
    };
    const short = new Uint8Array(E);
    const degree = (n: number) => g.nodes[n].ports.length;
    // The widest bundle at each node, once: the merge test reads it for both ends of every edge each pass.
    const bundleWidth = new Float64Array(g.nodes.length);
    for (const n of g.nodes) {
        let widest = 0;
        for (const p of n.ports) widest = Math.max(widest, g.edges[p.edge].routes.length);
        bundleWidth[n.id] = widest * spacing;
    }
    let junctions: Junction[] = [];
    let need: Float64Array = new Float64Array(2 * E);
    let change: Float64Array = new Float64Array(2 * E);
    let continues: Uint8Array = new Uint8Array(2 * E * routeCount);
    for (let pass = 0; pass < MAX_MERGE_PASSES; pass++) {
        junctions = buildJunctions(g, short, edgeLen, dirA, dirB, halfWidth);
        ({need, change, continues} = junctionFronts(g, junctions, laneOffsetTravel, spacing, routeIndex, routeCount));
        let merged = false;
        for (const e of g.edges) {
            if (short[e.id] || e.a === e.b || degree(e.a) < 2 || degree(e.b) < 2) continue;
            const len = edgeLen[e.id];
            // A stretch of road longer than a dizzy junction fold is not a fold: drawing it as one
            // connector would leave the road itself with no lane.
            if (len > mergeMax) continue;
            if (len < mergeBelow * Math.max(bundleWidth[e.a], bundleWidth[e.b]) || len < mergeChange * (change[2 * e.id] + change[2 * e.id + 1])) {
                short[e.id] = 1;
                merged = true;
            }
        }
        if (!merged) break;
    }
    const frontA = new Float64Array(E);
    const frontB = new Float64Array(E);
    const mergedEdges: number[] = [];
    for (const e of g.edges) {
        if (short[e.id]) {
            mergedEdges.push(e.id);
            continue;
        }
        const cap = edgeLen[e.id] * MAX_FRONT_FRACTION;
        frontA[e.id] = Math.min(need[2 * e.id], cap);
        frontB[e.id] = Math.min(need[2 * e.id + 1], cap);
    }

    // How often each route ends under another bundle; drives the draw order.
    const endsUnder = new Map<string, number>();
    // Whether another edge at the node carries a route other than r: the same test as before,
    // without a closure per edge end.
    const underOther = (node: GraphNode, edge: number, r: string): boolean => {
        for (const p of node.ports) {
            if (p.edge === edge) continue;
            for (const o of g.edges[p.edge].routes) if (o !== r) return true;
        }
        return false;
    };
    for (const e of g.edges) {
        if (short[e.id]) continue;
        for (const r of e.routes) {
            const ri = routeIndex.get(r)!;
            for (let end = 0; end < 2; end++) {
                const node = g.nodes[end === 0 ? e.a : e.b];
                if (!continues[(2 * e.id + end) * routeCount + ri] && underOther(node, e.id, r)) {
                    endsUnder.set(r, (endsUnder.get(r) ?? 0) + 1);
                }
            }
        }
    }
    const drawOrder = restack(g, [...g.routes.keys()].sort((x, y) => (endsUnder.get(y) ?? 0) - (endsUnder.get(x) ?? 0) || (x < y ? -1 : x > y ? 1 : 0)));

    const st: ZoomState = {
        graph: g, zoom, scale, spacing, width, casing, smooth, openFolds, laneStyle, mergeBelow, mergeChange, mergeMax, looks: new Map(),
        routeIndex, routeCount, offsets,
        simplePx, edgeLen, dirA, dirB,
        short, junctions, groups: new Array(junctions.length), tails: new Array(junctions.length),
        continues, frontA, frontB, mergedEdges, drawOrder,
        preparedPx: new Array(E),
        lanes: new Array(E * routeCount),
        lanePaths: new Array(E * routeCount),
        connPaths: new Map(),
        phased: new Set(),
    };
    return st;
}

function touchesView(j: Junction, inView: Uint8Array): boolean {
    for (const edge of j.edges) if (inView[edge]) return true;
    return false;
}

/** A junction's cliques and tails, planned once per zoom: neither depends on geometry. */
function planJunction(st: ZoomState, ji: number): {groups: ConnGroup[]; tails: TailPlan[]} {
    const known = st.groups[ji];
    if (known) return {groups: known, tails: st.tails[ji]!};
    const j = st.junctions[ji];
    const byKey = new Map<string, ConnGroup>();
    const groups: ConnGroup[] = [];
    for (const t of j.transitions) {
        const pu = j.ports[t.u];
        const pv = j.ports[t.v];
        const lateral = offsetTravel(st, pu.edge, t.route, pu.end === 'b');
        const lateralOut = offsetTravel(st, pv.edge, t.route, pv.end === 'a');
        const key = `${pu.edge}:${pv.edge}:${(lateral - lateralOut).toFixed(3)}`;
        let grp = byKey.get(key);
        if (!grp) {
            grp = {edgeU: pu.edge, edgeV: pv.edge, members: []};
            byKey.set(key, grp);
            groups.push(grp);
        }
        grp.members.push({
            route: t.route, key: connKey(st, t.route, pu.edge, pu.end, pv.edge, pv.end), pu, pv,
            lateral, lateralOut, via: t.via,
        });
    }
    // Forks inside the junction: one route on two connectors over one merged edge.
    const crossings = new Map<string, ConnMember[]>();
    for (const grp of groups) {
        for (const m of grp.members) {
            for (const step of m.via) {
                const k = `${m.route}|${step.edge}`;
                const list = crossings.get(k);
                if (list) list.push(m);
                else crossings.set(k, [m]);
            }
        }
    }
    for (const list of crossings.values()) if (list.length > 1) for (const m of list) m.forked = true;
    const tails: TailPlan[] = [];
    for (const t of j.tails) {
        const p = j.ports[t.port];
        const far = t.edges[t.side === 'end' ? t.edges.length - 1 : 0];
        const step = t.edges[t.side === 'end' ? 0 : t.edges.length - 1];
        // Keyed in travel order: the end left by, then the end entered by.
        const plan: TailPlan = {
            tail: t, port: p, mode: 0,
            key: t.side === 'end'
                ? connKey(st, t.route, p.edge, p.end, far.edge, far.forward ? 'b' : 'a')
                : connKey(st, t.route, far.edge, far.forward ? 'a' : 'b', p.edge, p.end),
        };
        tails.push(plan);
        // The fallback Bezier to the nearest merged edge is a group of its own.
        const u = t.side === 'end' ? p.edge : step.edge;
        const v = t.side === 'end' ? step.edge : p.edge;
        groups.push({
            edgeU: u, edgeV: v,
            members: [{
                route: t.route, pu: p, pv: p, lateral: 0, lateralOut: 0, via: [], plan,
                key: t.side === 'end' ? connKey(st, t.route, u, p.end, v, step.forward ? 'a' : 'b') : connKey(st, t.route, u, step.forward ? 'b' : 'a', v, p.end),
            }],
        });
    }
    st.groups[ji] = groups;
    st.tails[ji] = tails;
    return {groups, tails};
}

function laneKey(st: ZoomState, edge: number, route: string): number {
    return edge * st.routeCount + st.routeIndex.get(route)!;
}

/** Keyed by edge ends, not edges: parallel edges meet twice, and each turn needs its own connector. */
function connKey(st: ZoomState, route: string, edgeU: number, endU: 'a' | 'b', edgeV: number, endV: 'a' | 'b'): number {
    const ends = 2 * st.graph.edges.length;
    return ((edgeU * 2 + (endU === 'b' ? 1 : 0)) * ends + edgeV * 2 + (endV === 'b' ? 1 : 0)) * st.routeCount + st.routeIndex.get(route)!;
}

/** Lane offset of a route on an edge, signed in its direction of travel. */
function offsetTravel(st: ZoomState, edge: number, route: string, forward: boolean): number {
    const off = st.offsets[laneKey(st, edge, route)];
    return forward ? off : -off;
}

/** Whether a route continues through one end (0 = a, 1 = b) of an edge. */
function continuesThrough(st: ZoomState, edge: number, end: 0 | 1, route: string): boolean {
    return st.continues[(2 * edge + end) * st.routeCount + st.routeIndex.get(route)!] !== 0;
}

/** Interned, so paths with the same look share one object. */
function lookOf(st: ZoomState, e: GraphEdge, r: string): LaneLook {
    const meta = st.graph.routes.get(r);
    const over = st.laneStyle ? st.laneStyle(e, r) : null;
    const color = over?.color || meta?.color || '#888';
    const dash = over?.dash ?? meta?.dash;
    const dashColor = over?.dashColor ?? meta?.dashColor;
    const dashCap = over?.dashCap ?? meta?.dashCap;
    const key = `${color}|${dash ? dash[0] + ',' + dash[1] : ''}|${dashColor ?? ''}|${dashCap ?? ''}`;
    let look = st.looks.get(key);
    if (!look) st.looks.set(key, (look = {color, dash, dashColor, dashCap}));
    return look;
}

function widestOffset(st: ZoomState, edge: number): number {
    const e = st.graph.edges[edge];
    return ((e.routes.length - 1) / 2 + Math.abs(e.baseline ?? 0)) * st.spacing;
}

/**
 * How far a rounded bend may take a centerline off the path: `BEND_DEVIATION_PX`, or under a
 * bundle a quarter of its widest offset, for the reason the simplification tolerance grows the
 * same way. That also keeps the inside lane's turn open: at the 60 degree limit a fillet's radius
 * is eight budgets, twice the widest offset, and the inside lane folded onto its neighbor at a
 * fixed 1.5 px.
 */
function bendBudget(st: ZoomState, edges: number[]): number {
    let widest = 0;
    for (const edge of edges) widest = Math.max(widest, widestOffset(st, edge));
    return Math.max(BEND_DEVIATION_PX, GENERALIZE_PER_OFFSET * widest);
}

function cornerRadius(st: ZoomState, edges: number[]): number {
    let widest = 0;
    for (const edge of edges) widest = Math.max(widest, widestOffset(st, edge));
    return Math.max(CORNER_RADIUS_LANES * st.spacing, widest + 2 * st.spacing);
}

function roundedPx(st: ZoomState, p: Polyline, edges: number[]): Polyline {
    const radius = cornerRadius(st, edges);
    return simplify(roundBends(p, bendBudget(st, edges), 3, CORNER_BEND_DEG, radius, radius), SIMPLIFY_TOLERANCE_PX);
}

/** An edge's centerline in px: bends rounded, re-simplified, and opened at tight folds. */
function preparedPx(st: ZoomState, edge: number): Polyline {
    let px = st.preparedPx[edge];
    if (!px) {
        const simple = st.simplePx[edge];
        px = st.smooth ? roundedPx(st, simple, [edge]) : simple;
        // A merged edge only guides slides, and a single lane overlaps nothing.
        const e = st.graph.edges[edge];
        if (st.openFolds && e.routes.length > 1 && !st.short[edge]) {
            const widest = widestOffset(st, edge);
            // Kept a lane clear of the node fronts, where connectors start.
            px = openFolds(px, 2 * widest + st.width + 2 * st.casing, st.frontA[edge] + st.spacing, st.frontB[edge] + st.spacing);
        }
        st.preparedPx[edge] = px;
    }
    return px;
}

function orientedPx(st: ZoomState, edge: number, forward: boolean): Polyline {
    const px = preparedPx(st, edge);
    return forward ? px : reversed(px);
}

/** A merged edge's lane keeps its whole length: it is only drawn for routes that end on it. */
function laneOf(st: ZoomState, edge: number, route: string): Lane {
    const k = laneKey(st, edge, route);
    const hit = st.lanes[k];
    if (hit !== undefined) return hit;
    const g = st.graph;
    const e = g.edges[edge];
    const px = preparedPx(st, edge);
    let lane: Lane;
    if (st.short[edge]) {
        lane = offsetPolylineAnchored(px, st.offsets[k]);
    } else {
        const cutA = continuesThrough(st, edge, 0, route) ? st.frontA[edge] : 0;
        const cutB = continuesThrough(st, edge, 1, route) ? st.frontB[edge] : 0;
        const trimmed = cutA > 0 || cutB > 0 ? trimPolyline(px, cutA, cutB) : px;
        lane = e.order.length === 1 && st.offsets[k] !== 0
            ? easedSoloLane(trimmed, st.offsets[k], continuesThrough(st, edge, 0, route), continuesThrough(st, edge, 1, route), SOLO_EASE_LANES * st.spacing, st.spacing)
            : offsetPolylineAnchored(trimmed, st.offsets[k]);
        // A cut end sits a fixed pixel distance from its node, so it anchors there.
        const na = g.nodes[e.a], nb = g.nodes[e.b];
        if (cutA > 0) {
            lane.anchors[0] = na.x * st.scale;
            lane.anchors[1] = na.y * st.scale;
        }
        if (cutB > 0) {
            lane.anchors[lane.anchors.length - 2] = nb.x * st.scale;
            lane.anchors[lane.anchors.length - 1] = nb.y * st.scale;
        }
    }
    st.lanes[k] = lane;
    return lane;
}

/**
 * A solo lane holds its baseline shift at the ends its route continues through, where the fronts
 * were measured with it, and eases onto the path over `ease` px between. Not from the cited papers;
 * worked out for this project (see docs/algorithms.md).
 */
function easedSoloLane(line: Polyline, offset: number, holdA: boolean, holdB: boolean, ease: number, flat: number): Lane {
    if (!holdA && !holdB) return offsetPolylineAnchored(line, 0);
    // A connector sets off along the lane's last segment, so `flat` px at a held end keep the shift.
    const flatA = holdA ? flat : 0;
    const flatB = holdB ? flat : 0;
    const len = polylineLength(line) - flatA - flatB;
    if (len < 1) return offsetPolylineAnchored(line, offset);
    const inner = trimPolyline(line, flatA, flatB, 0);
    // An end that holds nothing still has to be reached at zero.
    const easeA = holdB ? ease : Math.min(ease, len);
    const easeB = holdA ? ease : Math.min(ease, len);
    const held = (t: number) => 1 - t * t * (3 - 2 * t);
    const at = (s: number) => offset * Math.max(
        holdA ? held(Math.min(1, s / easeA)) : 0,
        holdB ? held(Math.min(1, (len - s) / easeB)) : 0,
    );
    const slide = (piece: Polyline, s0: number, s1: number): Lane => {
        const steps = Math.max(1, Math.ceil(((s1 - s0) / ease) * SOLO_EASE_STEPS));
        const via: number[] = [];
        for (let i = 1; i < steps; i++) via.push(i / steps, at(s0 + ((s1 - s0) * i) / steps));
        return offsetPolylineSlidingAnchored(piece, at(s0), at(s1), 4, via);
    };
    const parts: Lane[] = [];
    if (flatA > 0) parts.push(offsetPolylineAnchored(firstPortion(line, flatA), offset));
    const headLen = holdA ? easeA : 0;
    const tailLen = holdB ? easeB : 0;
    if (headLen + tailLen > len - 1) {
        parts.push(slide(inner, 0, len));
    } else {
        if (headLen > 0) parts.push(slide(firstPortion(inner, headLen), 0, headLen));
        parts.push(offsetPolylineAnchored(trimPolyline(inner, headLen, tailLen, 0), 0));
        if (tailLen > 0) parts.push(slide(lastPortion(inner, tailLen), len - tailLen, len));
    }
    if (flatB > 0) parts.push(offsetPolylineAnchored(lastPortion(line, flatB), offset));
    const points: Polyline = [], anchors: Polyline = [];
    parts.forEach((part, i) => {
        // Each piece ends where the next begins.
        for (let j = i > 0 ? 2 : 0; j < part.points.length; j++) {
            points.push(part.points[j]);
            anchors.push(part.anchors[j]);
        }
    });
    return {points, anchors};
}

/** Null where the lane is too short to draw. */
function lanePathOf(st: ZoomState, edge: number, route: string): LanePath | null {
    const k = laneKey(st, edge, route);
    const hit = st.lanePaths[k];
    if (hit !== undefined) return hit;
    const lane = laneOf(st, edge, route);
    if (lane.points.length < 4) {
        st.lanePaths[k] = null;
        return null;
    }
    const e = st.graph.edges[edge];
    const path: LanePath = {
        route, look: lookOf(st, e, route), coords: lane.points, anchors: lane.anchors,
        kind: 'lane', travel: travelSign(e.direction.get(route)), startDistance: 0, edge,
    };
    st.lanePaths[k] = path;
    return path;
}

function guideOf(st: ZoomState, parts: Polyline[], edges: number[]): Polyline {
    const out: Polyline = [];
    for (const p of parts) {
        for (let i = 0; i < p.length; i += 2) {
            if (out.length && Math.abs(out[out.length - 2] - p[i]) < 1e-6 && Math.abs(out[out.length - 1] - p[i + 1]) < 1e-6) continue;
            out.push(p[i], p[i + 1]);
        }
    }
    return st.smooth ? roundedPx(st, out, edges) : out;
}

/** A tail slides as one piece (mode 1), or with nothing to slide along, falls back to lanes and a Bezier (2). */
function resolveTail(st: ZoomState, plan: TailPlan): void {
    if (plan.mode) return;
    plan.mode = 2;
    const t = plan.tail;
    const p = plan.port;
    const portLane = laneOf(st, p.edge, t.route);
    const parts = t.edges.map((s) => orientedPx(st, s.edge, s.forward));
    const far = t.edges[t.side === 'end' ? t.edges.length - 1 : 0];
    const farOffset = offsetTravel(st, far.edge, t.route, far.forward);
    const portOffset = offsetTravel(st, p.edge, t.route, t.side === 'end' ? p.end === 'b' : p.end === 'a');
    const portPx = preparedPx(st, p.edge);
    const portPart = t.side === 'end'
        ? lastPortion(p.end === 'b' ? portPx : reversed(portPx), p.end === 'b' ? st.frontB[p.edge] : st.frontA[p.edge])
        : firstPortion(p.end === 'a' ? portPx : reversed(portPx), p.end === 'a' ? st.frontA[p.edge] : st.frontB[p.edge]);
    const edges = [p.edge, ...t.edges.map((s) => s.edge)];
    const guide = t.side === 'end' ? guideOf(st, [portPart, ...parts], edges) : guideOf(st, [...parts, portPart], edges);
    const slide = t.side === 'end' ? offsetPolylineSlidingAnchored(guide, portOffset, farOffset) : offsetPolylineSlidingAnchored(guide, farOffset, portOffset);
    if (slide.points.length < 4) return;
    const lanePts = t.side === 'end' ? (p.end === 'b' ? portLane.points : reversed(portLane.points)) : (p.end === 'a' ? portLane.points : reversed(portLane.points));
    if (t.side === 'end') {
        slide.points[0] = lanePts[lanePts.length - 2];
        slide.points[1] = lanePts[lanePts.length - 1];
    } else {
        slide.points[slide.points.length - 2] = lanePts[0];
        slide.points[slide.points.length - 1] = lanePts[1];
    }
    const {points: coords, anchors} = removeLoopsAnchored(slide.points, slide.anchors, SNAP_HOOK_LANES * st.spacing);
    if (coords.length < 4) return;
    const between: [number, number] = t.side === 'end' ? [p.edge, far.edge] : [far.edge, p.edge];
    const steps = t.side === 'end' ? [{edge: p.edge, forward: p.end === 'b'}, ...t.edges] : [...t.edges, {edge: p.edge, forward: p.end === 'a'}];
    plan.slide = splitAtNodes(st, t.route, coords, anchors, steps, p.node, between, true);
    st.connPaths.set(plan.key, plan.slide);
    plan.mode = 1;
}

/** An island slides from its first edge's lane to its last's; with nothing to slide along, its plain lanes. */
function islandPaths(st: ZoomState, isl: JunctionIsland): LanePath[] {
    if (isl.paths) return isl.paths;
    const g = st.graph;
    const first = isl.steps[0], last = isl.steps[isl.steps.length - 1];
    const guide = guideOf(st, isl.steps.map((s) => orientedPx(st, s.edge, s.forward)), isl.steps.map((s) => s.edge));
    const d0 = offsetTravel(st, first.edge, isl.route, first.forward);
    const d1 = offsetTravel(st, last.edge, isl.route, last.forward);
    const slide = offsetPolylineSlidingAnchored(guide, d0, d1);
    if (slide.points.length >= 4) {
        const e = g.edges[first.edge];
        return (isl.paths = splitAtNodes(st, isl.route, slide.points, slide.anchors, isl.steps, first.forward ? e.a : e.b, [first.edge, last.edge], true));
    }
    const lanes: LanePath[] = [];
    for (const s of isl.steps) {
        const path = lanePathOf(st, s.edge, isl.route);
        if (path) lanes.push(path);
    }
    return (isl.paths = lanes);
}

/**
 * Dash phase of one route: the distance along the route at which each piece starts, so that at
 * every seam the pieces agree. Every piece of the route is built, in view or not, and the distance
 * spreads from a root piece across shared end points, so the phase is the same whatever the
 * viewport, and a fork or a loop end that rejoins its stem reads on from the piece it meets. A
 * loop cannot agree at every seam: the last seam reached takes the mismatch. A route drawn in
 * several separate parts gets a root in each. Where no walk from a chain's start could have
 * handed the distance on, this reads it off the geometry instead; it is not from the cited papers.
 */
function assignDashPhase(st: ZoomState, route: string): void {
    const g = st.graph;
    // Whether a lane's coordinates run with the route's travel, from its chain step.
    const forwardOn = new Map<number, boolean>();
    for (const chain of g.chains.get(route) ?? []) {
        for (const s of chain.steps) forwardOn.set(s.edge, s.forward);
    }
    const travelEnd = (edge: number): 'a' | 'b' => (forwardOn.get(edge) === false ? 'a' : 'b');
    // The walk goes by whole connectors, each a list of its pieces end to start, so the phase
    // does not depend on where a connector was cut at its nodes.
    const pieces: LanePath[][] = [];
    // Per walked unit, by its index: whether its coordinates run with the route's travel.
    const index = new Map<LanePath, number>();
    const along: boolean[] = [];
    const add = (p: LanePath | readonly LanePath[] | null | undefined, withTravel: boolean) => {
        const list = !p ? [] : Array.isArray(p) ? p : [p as LanePath];
        if (list.length && !index.has(list[0])) {
            for (const q of list) index.set(q, pieces.length);
            pieces.push(list);
            along.push(withTravel);
        }
    };
    const addLane = (edge: number) => add(lanePathOf(st, edge, route), forwardOn.get(edge) !== false);
    for (const e of g.edges) if (!st.short[e.id] && e.routes.includes(route)) addLane(e.id);
    for (let ji = 0; ji < st.junctions.length; ji++) {
        const {groups, tails} = planJunction(st, ji);
        // A tail and an island are built in travel order.
        for (const plan of tails) {
            if (plan.tail.route !== route) continue;
            resolveTail(st, plan);
            if (plan.mode === 1) add(plan.slide, true);
            else for (const {edge} of plan.tail.edges) addLane(edge);
        }
        for (const grp of groups) {
            if (!grp.members.some((m) => m.route === route)) continue;
            buildGroup(st, grp);
            for (const m of grp.members) {
                if (m.route !== route || m.plan?.mode === 1) continue;
                // A connector sets off from the lane end it arrives by; a tail's Bezier from the
                // lane the route reaches first.
                const withTravel = !!m.plan || m.pu.end === travelEnd(m.pu.edge);
                add(st.connPaths.get(m.key), withTravel);
            }
        }
        for (const isl of st.junctions[ji].islands) {
            if (isl.route !== route) continue;
            const ps = islandPaths(st, isl);
            if (ps[0]?.kind === 'connector') add(ps, true);
            else for (const p of ps) add(p, true);
        }
    }
    if (!pieces.length) return;
    const n = pieces.length;
    // Piece ends by end point, as `piece * 2 + end`. Snapped ends are exact copies, so the
    // coordinates are the key as they are; a map per coordinate, since printing them as a
    // string key cost more than the rest of the phase.
    const atPoint = new Map<number, Map<number, number[]>>();
    const endsAt: number[][] = new Array(2 * n);
    for (let i = 0; i < n; i++) {
        const first = pieces[i][0].coords, last = pieces[i][pieces[i].length - 1].coords;
        for (let end = 0; end < 2; end++) {
            const x = end ? last[last.length - 2] : first[0], y = end ? last[last.length - 1] : first[1];
            let row = atPoint.get(x);
            if (!row) atPoint.set(x, (row = new Map()));
            let list = row.get(y);
            if (!list) row.set(y, (list = []));
            list.push(i * 2 + end);
            endsAt[i * 2 + end] = list;
        }
    }
    const length = new Float64Array(n).fill(-1);
    // Per piece, the distance at its first and last vertex, once reached.
    const at = new Float64Array(2 * n);
    const reached = new Uint8Array(n);
    const reach = (i: number, end: number, d: number) => {
        let l = length[i];
        if (l < 0) {
            l = 0;
            for (const p of pieces[i]) l += polylineLength(p.coords);
            length[i] = l;
        }
        // Distance grows with travel: from the first vertex along the piece, or toward it.
        const d0 = along[i] ? (end ? d - l : d) : (end ? d + l : d);
        at[i * 2] = d0;
        at[i * 2 + 1] = along[i] ? (end ? d : d + l) : (end ? d : d - l);
        reached[i] = 1;
    };
    // The first root is the first drawn piece of the route's first chain; each part the seams do
    // not join to one gets a root of its own, so every piece is reached.
    let root = 0;
    chains: for (const chain of g.chains.get(route) ?? []) {
        for (const s of chain.steps) {
            const lane = st.lanePaths[laneKey(st, s.edge, route)];
            if (lane) {
                root = index.get(lane)!;
                break chains;
            }
        }
    }
    const queue: number[] = [];
    for (let next = -1; next < n; next++) {
        if (next >= 0) {
            if (reached[next]) continue;
            root = next;
        }
        reach(root, 0, 0);
        queue.length = 0;
        queue.push(root);
        for (let q = 0; q < queue.length; q++) {
            const i = queue[q];
            for (let end = 0; end < 2; end++) {
                const d = at[i * 2 + end];
                for (const code of endsAt[i * 2 + end]) {
                    const o = code >> 1;
                    if (reached[o]) continue;
                    reach(o, code & 1, d);
                    queue.push(o);
                }
            }
        }
        // Distances before the root are negative, and the sign is spoken for: it says which way
        // the piece runs. Shifting the whole part by one amount leaves every seam as it is.
        let least = 0;
        for (const i of queue) least = Math.min(least, at[i * 2], at[i * 2 + 1]);
        for (const i of queue) {
            // Distance at each piece's first vertex, from the unit's own along its coordinates.
            let d0 = at[i * 2] - least;
            for (const p of pieces[i]) {
                p.startDistance = along[i] ? d0 : -d0;
                const l = pieces[i].length > 1 ? polylineLength(p.coords) : 0;
                d0 = along[i] ? d0 + l : d0 - l;
            }
        }
    }
}

/**
 * As in LOOM's renderer, a clique's connectors are offsets of its longest, so lanes do not pinch
 * mid-turn. The reference is derived with every member, so a filtered route gets the same curve.
 */
function buildGroup(st: ZoomState, grp: ConnGroup): void {
    const plan = grp.members[0].plan;
    if (plan) {
        // A tail decides first: where it slides, its group draws nothing.
        resolveTail(st, plan);
        if (plan.mode === 1) return;
    }
    let missing = false;
    for (const m of grp.members) if (!st.connPaths.has(m.key)) missing = true;
    if (!missing) return;
    const g = st.graph;
    const clique: {member: ConnMember; lateral: number; own: Polyline; coords: Polyline; corner: boolean}[] = [];
    const ends = new Map<ConnMember, {from: Polyline; to: Polyline; made: {coords: Polyline; corner: boolean} | null}>();
    // One member leaving the line takes the whole group with it, so its lanes stay parallel.
    let follows = false;
    for (const m of grp.members) {
        // A refusal is kept as null, so a group is never built twice.
        st.connPaths.set(m.key, null);
        if (m.plan) continue;
        const laneU = laneOf(st, m.pu.edge, m.route);
        const laneV = laneOf(st, m.pv.edge, m.route);
        const from = m.pu.end === 'b' ? laneU.points : reversed(laneU.points);
        const to = m.pv.end === 'a' ? laneV.points : reversed(laneV.points);
        // Over merged edges the connector follows the line anyway, so there is nothing to measure.
        const made = m.via.length ? null : connector(from, to, st.spacing, cutDirection(st, m.pu.edge, m.pu.end), cutDirection(st, m.pv.edge, m.pv.end, true), cornerRadius(st, [m.pu.edge, m.pv.edge]));
        ends.set(m, {from, to, made});
        if (made && made.coords.length >= 4 && leavesLine(st, m, made.coords)) follows = true;
    }
    for (const m of grp.members) {
        if (m.plan) {
            buildTailConnector(st, m, clique);
            continue;
        }
        const {from, to, made} = ends.get(m)!;
        if ((m.via.length || follows) && buildViaConnector(st, m, from, to)) continue;
        const curve = made ?? connector(from, to, st.spacing, cutDirection(st, m.pu.edge, m.pu.end), cutDirection(st, m.pv.edge, m.pv.end, true), cornerRadius(st, [m.pu.edge, m.pv.edge]));
        if (curve.coords.length < 4) continue;
        clique.push({member: m, lateral: m.lateral, own: curve.coords, coords: curve.coords, corner: curve.corner});
    }
    // An offset of a corner is an arc, the sweep corners exist to avoid, so only arcs share one.
    const arcs = clique.filter((c) => !c.corner);
    if (arcs.length > 1) deriveCliqueConnectors(arcs, st.spacing);
    for (const c of clique) {
        const m = c.member;
        const conn = c.coords;
        // A connector is a pixel-sized feature, so every vertex anchors to its node.
        const node = g.nodes[m.pu.node];
        const anchors: Polyline = new Array(conn.length);
        for (let i = 0; i < conn.length; i += 2) {
            anchors[i] = node.x * st.scale;
            anchors[i + 1] = node.y * st.scale;
        }
        st.connPaths.set(m.key, splitAtNodes(st, m.route, conn, anchors, memberSteps(m), m.pu.node, [grp.edgeU, grp.edgeV], false));
    }
}

/**
 * Where a bundle arrives at its cut, read off the centerline over the half pitch before it,
 * heading toward the node or (`leaving`) away from it. Every lane's connector sets out this way,
 * so the connectors of one bundle stay parallel and share the corner-or-arc decision: a lane's
 * own last vertices are its offset's miter at the cut, and the inside lane of a hook can point
 * anywhere. Read before the cut and not after it, because the lane meets the connector there and
 * a corner may begin a pixel past it. Null when nothing was cut.
 */
function cutDirection(st: ZoomState, edge: number, end: 'a' | 'b', leaving = false): Vec | null {
    const front = end === 'b' ? st.frontB[edge] : st.frontA[edge];
    if (front <= 0) return null;
    const px = preparedPx(st, edge);
    const before = trimPolyline(end === 'b' ? px : reversed(px), 0, front);
    if (before.length < 4) return null;
    const d = endDirectionOver(before, st.spacing / 2);
    if (d[0] === 0 && d[1] === 0) return null;
    return leaving ? [-d[0], -d[1]] : d;
}

/**
 * Whether a connector strays from the two cut portions it joins by more than `FOLLOW_ABOVE_LANES`,
 * or, for a lane turning alone, misses the node: the drawn lane does not cover it. The second test
 * is the converse of the first for the one point of the line that matters. Across a sharp turn a
 * curve stays near both legs while cutting the corner by lanes, and a lane that ends at that node
 * (a spur into the apex of a switchback) is left hanging in the gap. Following the line rounds the
 * node by the corner radius, as the same bend inside an edge is. A bundle keeps the curve: the
 * inside lane of a bundle pinches at that fillet, and opening the fold there was tried and bulged.
 */
function leavesLine(st: ZoomState, m: ConnMember, coords: Polyline): boolean {
    const uPx = preparedPx(st, m.pu.edge);
    const vPx = preparedPx(st, m.pv.edge);
    const line = lastPortion(m.pu.end === 'b' ? uPx : reversed(uPx), m.pu.end === 'b' ? st.frontB[m.pu.edge] : st.frontA[m.pu.edge])
        .concat(firstPortion(m.pv.end === 'a' ? vPx : reversed(vPx), m.pv.end === 'a' ? st.frontA[m.pv.edge] : st.frontB[m.pv.edge]));
    // A lane runs its own offset from the line, so only what is beyond that counts.
    const limit = Math.max(Math.abs(m.lateral), Math.abs(m.lateralOut)) + FOLLOW_ABOVE_LANES * st.spacing;
    const g = st.graph;
    if (g.edges[m.pu.edge].order.length === 1 && g.edges[m.pv.edge].order.length === 1) {
        const node = g.nodes[m.pu.node];
        const cover = Math.max(Math.abs(m.lateral), Math.abs(m.lateralOut)) + st.width / 2 + st.casing;
        if (distToPolyline(node.x * st.scale, node.y * st.scale, coords) > cover) return true;
    }
    for (let i = 0; i < coords.length; i += 2) {
        // The first segment within the limit settles the vertex; the nearest one is not needed.
        let within = false;
        for (let k = 2; k < line.length && !within; k += 2) {
            const x1 = line[k - 2], y1 = line[k - 1];
            const dx = line[k] - x1, dy = line[k + 1] - y1;
            const len = dx * dx + dy * dy;
            const t = len ? Math.max(0, Math.min(1, ((coords[i] - x1) * dx + (coords[i + 1] - y1) * dy) / len)) : 0;
            within = Math.hypot(coords[i] - x1 - t * dx, coords[i + 1] - y1 - t * dy) <= limit;
        }
        if (!within) return true;
    }
    return false;
}

function distToPolyline(x: number, y: number, p: Polyline): number {
    let best = Infinity;
    for (let k = 2; k < p.length; k += 2) {
        const x1 = p[k - 2], y1 = p[k - 1];
        const dx = p[k] - x1, dy = p[k + 1] - y1;
        const len = dx * dx + dy * dy;
        const t = len ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len)) : 0;
        best = Math.min(best, Math.hypot(x - x1 - t * dx, y - y1 - t * dy));
    }
    return best;
}

/** The Bezier of a tail that does not slide (see `resolveTail`). */
function buildTailConnector(st: ZoomState, m: ConnMember, clique: {member: ConnMember; lateral: number; own: Polyline; coords: Polyline; corner: boolean}[]): void {
    const t = m.plan!.tail;
    const p = m.pu;
    const step = t.edges[t.side === 'end' ? 0 : t.edges.length - 1];
    const portLane = laneOf(st, p.edge, t.route);
    const lane = laneOf(st, step.edge, t.route);
    const tailPts = step.forward ? lane.points : reversed(lane.points);
    const from = t.side === 'end' ? (p.end === 'b' ? portLane.points : reversed(portLane.points)) : tailPts;
    const to = t.side === 'end' ? tailPts : (p.end === 'a' ? portLane.points : reversed(portLane.points));
    const made = connector(from, to, st.spacing, null, null, cornerRadius(st, [p.edge, ...t.edges.map((edge) => edge.edge)]));
    if (made.coords.length < 4) return;
    clique.push({member: m, lateral: 0, own: made.coords, coords: made.coords, corner: made.corner});
}

/**
 * A connector over merged edges slides along their geometry from cut end to cut end; a Bezier
 * there overshoots or cuts corners. False, where nothing is left to slide along, hands it to the
 * plain Bezier. A slide that crosses itself follows a route that loops inside the junction, and
 * keeps the loop: the offset's own loops were cut when it was built.
 */
function buildViaConnector(st: ZoomState, m: ConnMember, from: Polyline, to: Polyline): boolean {
    const centerline: Polyline = [];
    // Kept as it grows, in the order polylineLength would sum it: re-measuring the whole line at
    // every merged edge made a long crossing quadratic.
    let length = 0;
    const append = (pts: Polyline) => {
        for (let i = 0; i < pts.length; i += 2) {
            const n = centerline.length;
            if (n && Math.abs(centerline[n - 2] - pts[i]) < 1e-6 && Math.abs(centerline[n - 1] - pts[i + 1]) < 1e-6) continue;
            if (n) length += Math.hypot(pts[i] - centerline[n - 2], pts[i + 1] - centerline[n - 1]);
            centerline.push(pts[i], pts[i + 1]);
        }
    };
    const uPx = preparedPx(st, m.pu.edge);
    const vPx = preparedPx(st, m.pv.edge);
    const middles: number[] = [];
    append(lastPortion(m.pu.end === 'b' ? uPx : reversed(uPx), m.pu.end === 'b' ? st.frontB[m.pu.edge] : st.frontA[m.pu.edge]));
    for (const step of m.via) {
        const before = length;
        append(orientedPx(st, step.edge, step.forward));
        middles.push((before + length) / 2);
    }
    append(firstPortion(m.pv.end === 'a' ? vPx : reversed(vPx), m.pv.end === 'a' ? st.frontA[m.pv.edge] : st.frontB[m.pv.edge]));
    // A forked route's two connectors would run side by side over the merged edge, so they slide
    // by way of its lane at its middle. Tried on unforked ones, this moved more than it mended.
    const knots: number[] = [];
    if (m.forked) {
        const total = length;
        m.via.forEach((step, i) => knots.push(middles[i] / total, offsetTravel(st, step.edge, m.route, step.forward)));
        // Pull the knots toward the straight slide by degrees, not outright, until no piece is
        // steeper than `MAX_SLIDE_SLOPE`, so the connector does not jump at the limiting zoom.
        const straight = (at: number) => m.lateral + (m.lateralOut - m.lateral) * at;
        const steepest = (share: number) => {
            let at = 0, offset = m.lateral, most = 0;
            for (let k = 0; k <= knots.length; k += 2) {
                const next = k < knots.length ? knots[k] : 1;
                const nextOffset = k < knots.length ? straight(next) + (knots[k + 1] - straight(next)) * share : m.lateralOut;
                if (next > at) most = Math.max(most, Math.abs(nextOffset - offset) / ((next - at) * total));
                at = next;
                offset = nextOffset;
            }
            return most;
        };
        let share = 1;
        if (steepest(1) > MAX_SLIDE_SLOPE) {
            let lo = 0, hi = 1;
            for (let i = 0; i < 12; i++) {
                const mid = (lo + hi) / 2;
                if (steepest(mid) > MAX_SLIDE_SLOPE) hi = mid;
                else lo = mid;
            }
            share = lo;
        }
        for (let k = 0; k < knots.length; k += 2) knots[k + 1] = straight(knots[k]) + (knots[k + 1] - straight(knots[k])) * share;
    }
    // The edges were smoothed but the joints between them were not.
    const guide = st.smooth ? roundedPx(st, centerline, [m.pu.edge, m.pv.edge, ...m.via.map((s) => s.edge)]) : centerline;
    const slide = offsetPolylineSlidingAnchored(guide, m.lateral, m.lateralOut, 4, knots);
    if (slide.points.length < 4) return false;
    // Snapped: the ends differ only by the normal at the cut point.
    slide.points[0] = from[from.length - 2];
    slide.points[1] = from[from.length - 1];
    slide.points[slide.points.length - 2] = to[0];
    slide.points[slide.points.length - 1] = to[1];
    const {points: coords, anchors} = removeLoopsAnchored(slide.points, slide.anchors, SNAP_HOOK_LANES * st.spacing);
    if (coords.length < 4) return false;
    st.connPaths.set(m.key, splitAtNodes(st, m.route, coords, anchors, memberSteps(m), m.pu.node, [m.pu.edge, m.pv.edge], true));
    return true;
}

/** One edge a connector lies along, and whether the connector's coordinates run a to b on it. */
interface ConnStep {
    edge: number;
    forward: boolean;
}

/** The edges a member's connector lies along, in the order of its coordinates. */
function memberSteps(m: ConnMember): ConnStep[] {
    const t = m.plan?.tail;
    if (t) {
        // A tail's Bezier joins its port's lane to the lane on the nearest merged edge.
        const p = m.pu;
        const step = t.edges[t.side === 'end' ? 0 : t.edges.length - 1];
        return t.side === 'end' ? [{edge: p.edge, forward: p.end === 'b'}, step] : [step, {edge: p.edge, forward: p.end === 'a'}];
    }
    return [{edge: m.pu.edge, forward: m.pu.end === 'b'}, ...m.via, {edge: m.pv.edge, forward: m.pv.end === 'a'}];
}

/**
 * A connector cut at every node it crosses, one piece per edge, so each piece carries the edge,
 * look and hit of its own side: a whole connector owned by one edge put that edge's look and
 * highlight a front's length past the node. Where each cut falls is `nodeCut`'s. A piece with no
 * length joins its neighbor. Not from the cited papers; worked out for this project.
 */
function splitAtNodes(st: ZoomState, route: string, coords: Polyline, anchors: Polyline, steps: ConnStep[], node: number, between: [number, number], slide: boolean): LanePath[] {
    const g = st.graph;
    const cut: {c: Polyline; a: Polyline; step: ConnStep; length: number}[] = [];
    let c = coords, a = anchors;
    for (let k = 0; k + 1 < steps.length; k++) {
        const [i, t] = nodeCut(st, c, a, steps[k], steps[k + 1], slide);
        // Both pieces hold the same cut point, so the dash phase reads across it. A cut on a
        // vertex is that vertex, not a copy beside it, which would leave a segment of no length.
        let head: Polyline, headA: Polyline;
        if (t <= 0 || t >= 1) {
            const at = t <= 0 ? i : i + 2;
            head = c.slice(0, at + 2);
            headA = a.slice(0, at + 2);
            c = c.slice(at);
            a = a.slice(at);
        } else {
            const x = c[i] + (c[i + 2] - c[i]) * t, y = c[i + 1] + (c[i + 3] - c[i + 1]) * t;
            const ax = a[i] + (a[i + 2] - a[i]) * t, ay = a[i + 1] + (a[i + 3] - a[i + 1]) * t;
            head = c.slice(0, i + 2).concat(x, y);
            headA = a.slice(0, i + 2).concat(ax, ay);
            c = [x, y, ...c.slice(i + 2)];
            a = [ax, ay, ...a.slice(i + 2)];
        }
        cut.push({c: head, a: headA, step: steps[k], length: polylineLength(head)});
    }
    cut.push({c, a, step: steps[steps.length - 1], length: polylineLength(c)});
    // A piece with no length joins its neighbor, so the pieces still cover the whole connector
    // end to end, and the walk of the dash phase meets the lanes at their exact ends. A connector
    // shorter than the threshold keeps one piece: its round caps fill the joint.
    const kept: typeof cut = [];
    let pending: typeof cut = [];
    for (const p of cut) {
        if (p.length < MIN_PIECE_PX) {
            pending.push(p);
            continue;
        }
        for (const q of pending.reverse()) {
            p.c = q.c.concat(p.c.slice(2));
            p.a = q.a.concat(p.a.slice(2));
        }
        pending = [];
        kept.push(p);
    }
    if (!kept.length) {
        const longest = cut.reduce((x, y) => (y.length > x.length ? y : x));
        kept.push({...longest, c: coords, a: anchors});
    } else {
        const last = kept[kept.length - 1];
        for (const q of pending) {
            last.c = last.c.concat(q.c.slice(2));
            last.a = last.a.concat(q.a.slice(2));
        }
    }
    // Drop repeated vertices from both arrays in lockstep: cleaning only one
    // would misalign the anchor per vertex that places the ribbon in space.
    const cleanPair = (c: Polyline, a: Polyline): [Polyline, Polyline] => {
        const outC: Polyline = [], outA: Polyline = [];
        for (let i = 0; i < c.length; i += 2) {
            const n = outC.length;
            if (n >= 2 && Math.abs(outC[n - 2] - c[i]) < 1e-6 && Math.abs(outC[n - 1] - c[i + 1]) < 1e-6) continue;
            outC.push(c[i], c[i + 1]);
            if (i + 1 < a.length) outA.push(a[i], a[i + 1]);
        }
        return [outC, outA];
    };
    return kept.map(({c, a, step}) => {
        const e = g.edges[step.edge];
        const [coords, anchors] = cleanPair(c, a);
        return {
            route, look: lookOf(st, e, route), coords, anchors, kind: 'connector',
            travel: (travelSign(e.direction.get(route)) * (step.forward ? 1 : -1)) as 1 | -1 | 0,
            startDistance: 0, edge: step.edge, node, between,
        };
    });
}

/**
 * Where a connector crosses the node between two of its edges, as the segment's first index into
 * `c` and the fraction along it. The cut line is square to the mean of the arriving and leaving
 * directions. A slide is cut where its ground points cross that line at the node. A curve between
 * two cut ends is cut on the line through its own corner, where its two legs would meet: through
 * the node where the lane keeps its offset, and moved by `D * cot(turn / 2)` for an offset that
 * changes by `D`, at most `D` from the node, since a gentle turn puts that corner far off. A
 * group's lanes share `D`, so they share the line. Of the crossings, either way across, the
 * nearest the node is taken; with none, the line through the node, then the nearest point.
 */
/** How far a point lies to the side of a line, signed as `nodeCut` signs it, at the line's nearest segment. */
function signedOffset(line: Polyline, x: number, y: number): number {
    let best = Infinity, off = 0;
    for (let i = 0; i + 3 < line.length; i += 2) {
        const x1 = line[i], y1 = line[i + 1], dx = line[i + 2] - x1, dy = line[i + 3] - y1;
        const l2 = dx * dx + dy * dy;
        if (!l2) continue;
        const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2));
        const d = Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
        if (d < best) {
            best = d;
            off = (dx * (y - y1) - dy * (x - x1)) / Math.sqrt(l2);
        }
    }
    return off;
}

function nodeCut(st: ZoomState, c: Polyline, a: Polyline, from: ConnStep, to: ConnStep, slide: boolean): [number, number] {
    const e = st.graph.edges[from.edge];
    const n = st.graph.nodes[from.forward ? e.b : e.a];
    const nx = n.x * st.scale, ny = n.y * st.scale;
    const din = endDirectionOver(orientedPx(st, from.edge, from.forward), st.spacing);
    const dout = startDirectionOver(orientedPx(st, to.edge, to.forward), st.spacing);
    const ux = din[0] + dout[0], uy = din[1] + dout[1];
    const ul = Math.hypot(ux, uy);
    const p = slide ? a : c;
    const crossing = (shift: number): [number, number] | null => {
        let best = Infinity, bi = 0, bt = 0;
        for (let i = 0; i + 3 < p.length; i += 2) {
            const f0 = (p[i] - nx) * ux + (p[i + 1] - ny) * uy - shift;
            const f1 = (p[i + 2] - nx) * ux + (p[i + 3] - ny) * uy - shift;
            if ((f0 < 0) === (f1 < 0)) continue;
            const t = f0 / (f0 - f1);
            const d = Math.hypot(c[i] + (c[i + 2] - c[i]) * t - nx, c[i + 1] + (c[i + 3] - c[i + 1]) * t - ny);
            if (d < best) [best, bi, bt] = [d, i, t];
        }
        return best < Infinity ? [bi, bt] : null;
    };
    if (ul > 1e-6) {
        let shift = 0;
        if (!slide) {
            // Each end's offset from its own edge's line where it was cut, not from a straight
            // line through the node: a path that curves inside the node front would read as an
            // offset of its own, and move the cut by lanes for a lane that keeps its offset.
            const m = c.length;
            const lu = signedOffset(orientedPx(st, from.edge, from.forward), c[0], c[1]);
            const lv = signedOffset(orientedPx(st, to.edge, to.forward), c[m - 2], c[m - 1]);
            const sin = din[0] * dout[1] - din[1] * dout[0];
            const cos = din[0] * dout[0] + din[1] * dout[1];
            const d = lu - lv;
            if (Math.abs(sin) > 1e-9) shift = Math.max(-Math.abs(d) * ul, Math.min(Math.abs(d) * ul, (d * (1 + cos)) / sin));
        }
        const hit = crossing(shift) ?? (shift ? crossing(0) : null);
        if (hit) return hit;
    }
    let best = Infinity, bi = 0, bt = 0;
    for (let i = 0; i + 3 < c.length; i += 2) {
        const dx = c[i + 2] - c[i], dy = c[i + 3] - c[i + 1];
        const len = dx * dx + dy * dy;
        const t = len ? Math.max(0, Math.min(1, ((nx - c[i]) * dx + (ny - c[i + 1]) * dy) / len)) : 0;
        const d = Math.hypot(c[i] + dx * t - nx, c[i + 1] + dy * t - ny);
        if (d < best) [best, bi, bt] = [d, i, t];
    }
    return [bi, bt];
}

/** A port of a junction: one end of an edge that is drawn (not merged into the junction). */
interface JunctionPort {
    edge: number;
    end: 'a' | 'b';
    node: number;
    /** Outward unit direction, leaving the junction along the edge. */
    dir: Vec;
    /** Half the bundle width on the edge, px. */
    hw: number;
}

/** A route's passage through a junction, from one port to another. */
interface JunctionTransition {
    route: string;
    u: number;
    v: number;
    /** The merged edges crossed on the way, in travel order, with whether travel runs a-to-b. */
    via: {edge: number; forward: boolean}[];
}

/** One node, or several joined by merged edges; its ports are the drawn edge ends there. */
interface Junction {
    ports: JunctionPort[];
    transitions: JunctionTransition[];
    tails: JunctionTail[];
    islands: JunctionIsland[];
    /** Every edge at its nodes, drawn or merged, for the viewport test. */
    edges: number[];
}

/**
 * A run of a route's merged edges joined to none of its drawn edges: a route with no drawn edge
 * in the junction, or a chain that hangs off a merged edge where no port reaches. Drawn on its own
 * as one sliding piece, like a tail without a lane (see `islandPaths`).
 */
interface JunctionIsland {
    route: string;
    /** In travel order, with whether travel runs a-to-b. */
    steps: {edge: number; forward: boolean}[];
    /** Built on first use; empty where the run is too short to draw. */
    paths?: LanePath[];
}

/** A route that starts or ends inside a junction (see `resolveTail`). */
interface JunctionTail {
    route: string;
    port: number;
    /** The merged edges in travel order, with whether travel runs a-to-b. */
    edges: {edge: number; forward: boolean}[];
    side: 'start' | 'end';
}

/** Group nodes joined by short edges and lift each route's transitions across them. */
function buildJunctions(g: LineGraph, short: Uint8Array, edgeLen: Float64Array, dirA: Vec[], dirB: Vec[], halfWidth: (e: GraphEdge) => number): Junction[] {
    const N = g.nodes.length;
    const parent = new Int32Array(N);
    for (let n = 0; n < N; n++) parent[n] = n;
    const find = (x: number): number => {
        while (parent[x] !== x) x = parent[x] = parent[parent[x]];
        return x;
    };
    for (const e of g.edges) if (short[e.id]) parent[find(e.a)] = find(e.b);
    const byRoot = new Map<number, Junction>();
    const junctionOf: Junction[] = new Array(N);
    // Port index of an edge end, at `edge * 2 + end`; -1 where the edge is merged.
    const portIndex = new Int32Array(2 * g.edges.length).fill(-1);
    for (let n = 0; n < N; n++) {
        const root = find(n);
        let j = byRoot.get(root);
        if (!j) byRoot.set(root, (j = {ports: [], transitions: [], tails: [], islands: [], edges: []}));
        junctionOf[n] = j;
        for (const p of g.nodes[n].ports) {
            j.edges.push(p.edge);
            if (short[p.edge]) continue;
            portIndex[p.edge * 2 + (p.end === 'a' ? 0 : 1)] = j.ports.length;
            j.ports.push({edge: p.edge, end: p.end, node: n, dir: p.end === 'a' ? dirA[p.edge] : dirB[p.edge], hw: halfWidth(g.edges[p.edge])});
        }
    }
    // Every drawn edge a route comes out on, down each fork; `edge` is -1 where it ends.
    type Walk = {edge: number; end: 'a' | 'b'; node: number; walked: {edge: number; entryNode: number}[]};
    // One stack and per-edge marks serve every walk; a walk copies the stack only where it ends.
    const stack: {edge: number; entryNode: number}[] = [];
    const onStack = new Uint8Array(g.edges.length);
    const follow = (route: string, edge: number, entryNode: number): Walk[] => {
        const found: Walk[] = [];
        const visit = (cur: number, curNode: number) => {
            stack.push({edge: cur, entryNode: curNode});
            onStack[cur]++;
            const e = g.edges[cur];
            const far = e.a === curNode ? e.b : e.a;
            const at = g.nodes[far];
            let onward = false;
            let path: {edge: number; entryNode: number}[] | null = null;
            for (const t2 of at.transitions) {
                if (t2.route !== route || t2.from < 0 || t2.to < 0) continue;
                const pa = at.ports[t2.from];
                const pb = at.ports[t2.to];
                const next = pa.edge === cur && pb.edge !== cur ? pb : pb.edge === cur && pa.edge !== cur ? pa : null;
                if (!next) continue;
                // Back onto an edge this walk has crossed: a loop inside the junction. It is not a
                // way onward, so a walk with no other ends here, and the loop is drawn as a tail.
                if (short[next.edge] && onStack[next.edge]) continue;
                onward = true;
                if (short[next.edge]) visit(next.edge, far);
                else found.push({edge: next.edge, end: next.end, node: far, walked: (path ??= stack.slice())});
            }
            if (!onward) found.push({edge: -1, end: 'a', node: far, walked: (path ??= stack.slice())});
            onStack[cur]--;
            stack.pop();
        };
        visit(edge, entryNode);
        return found;
    };
    // A crossing is met from both of its drawn ends and kept once.
    const lifted = new Map<string, {index: number; length: number}>();
    const tailsSeen = new Set<string>();
    for (const node of g.nodes) {
        const j = junctionOf[node.id];
        // Ports are numbered within a junction, so the keys below carry it.
        const root = find(node.id);
        for (const t of node.transitions) {
            if (t.from < 0 || t.to < 0) continue;
            const from = node.ports[t.from];
            const to = node.ports[t.to];
            if (!short[from.edge] && !short[to.edge]) {
                const u = portIndex[from.edge * 2 + (from.end === 'a' ? 0 : 1)];
                const v = portIndex[to.edge * 2 + (to.end === 'a' ? 0 : 1)];
                if (u >= 0 && v >= 0) j.transitions.push({route: t.route, u, v, via: []});
                continue;
            }
            if (short[from.edge] && short[to.edge]) continue;
            // The drawn side walks whether it is `from` or `to`: beside a merged edge the graph can
            // make that edge `from` at both ends, and then neither end would walk.
            const inward = !short[from.edge];
            const drawn = inward ? from : to;
            const here = portIndex[drawn.edge * 2 + (drawn.end === 'a' ? 0 : 1)];
            if (here < 0) continue;
            for (const out of follow(t.route, (inward ? to : from).edge, node.id)) {
                // In the transition's order: `from` first.
                const steps = out.walked.map((w) => ({edge: w.edge, forward: g.edges[w.edge].a === w.entryNode}));
                const via = inward ? steps : steps.reverse().map((w) => ({edge: w.edge, forward: !w.forward}));
                if (out.edge < 0) {
                    const key = `${root}|${t.route}|${here}|${via.map((w) => w.edge).join(',')}`;
                    if (tailsSeen.has(key)) continue;
                    tailsSeen.add(key);
                    j.tails.push({route: t.route, port: here, side: inward ? 'end' : 'start', edges: via});
                    continue;
                }
                const there = portIndex[out.edge * 2 + (out.end === 'a' ? 0 : 1)];
                if (there < 0 || junctionOf[out.node] !== j) continue;
                // One crossing per pair of ports: the shorter way is kept.
                const key = `${root}|${t.route}|${Math.min(here, there)}|${Math.max(here, there)}`;
                const length = via.reduce((sum, w) => sum + edgeLen[w.edge], 0);
                const crossing = inward ? {route: t.route, u: here, v: there, via} : {route: t.route, u: there, v: here, via};
                const known = lifted.get(key);
                if (known) {
                    if (length < known.length) {
                        j.transitions[known.index] = crossing;
                        known.length = length;
                    }
                    continue;
                }
                lifted.set(key, {index: j.transitions.length, length});
                j.transitions.push(crossing);
            }
        }
    }
    // Merged edges of a route that no walk reached. A walk follows the transitions at the far end
    // of each edge it crosses, so a chain joined to a merged edge at the end the walk entered by
    // is never visited; and a route with no drawn edge in the junction has no walk at all. Each
    // run of such edges along a chain is drawn from the port of a drawn edge joined to the same
    // merged edge at the run's end, between two such ports, or where it has none, on its own.
    // Indexed by route and edge, not keyed by a string: every merged edge of every crossing is
    // marked at each zoom.
    const routeAt = new Map<string, number>();
    const routeIdx = (r: string) => {
        let i = routeAt.get(r);
        if (i === undefined) routeAt.set(r, (i = routeAt.size));
        return i;
    };
    for (const r of g.routes.keys()) routeIdx(r);
    for (const r of g.chains.keys()) routeIdx(r);
    for (const j of byRoot.values()) {
        for (const t of j.transitions) routeIdx(t.route);
        for (const t of j.tails) routeIdx(t.route);
    }
    const R = routeAt.size;
    const covered = new Uint8Array(g.edges.length * R);
    for (const j of byRoot.values()) {
        for (const t of j.transitions) {
            const r = routeAt.get(t.route)!;
            for (const v of t.via) covered[v.edge * R + r] = 1;
        }
        for (const t of j.tails) {
            const r = routeAt.get(t.route)!;
            for (const v of t.edges) covered[v.edge * R + r] = 1;
        }
    }
    const nodeOf = (s: {edge: number; forward: boolean}, start: boolean) =>
        s.forward === start ? g.edges[s.edge].a : g.edges[s.edge].b;
    // The port at `node` of a drawn edge the route joins to one of the merged edges that `edge` is
    // joined to there: the two meet where the merged edge's lanes would have.
    const portJoinedTo = (j: Junction, route: string, node: number, edge: number): number => {
        const stems = new Set<number>();
        const n = g.nodes[node];
        for (const t of n.transitions) {
            if (t.route !== route || t.from < 0 || t.to < 0) continue;
            const pa = n.ports[t.from], pb = n.ports[t.to];
            if (pa.edge === edge && short[pb.edge]) stems.add(pb.edge);
            if (pb.edge === edge && short[pa.edge]) stems.add(pa.edge);
        }
        if (!stems.size) return -1;
        for (const t of n.transitions) {
            if (t.route !== route || t.from < 0 || t.to < 0) continue;
            const pa = n.ports[t.from], pb = n.ports[t.to];
            const drawn = stems.has(pb.edge) && !short[pa.edge] ? pa
                : stems.has(pa.edge) && !short[pb.edge] ? pb : null;
            if (drawn && drawn.edge !== edge) return portIndex[drawn.edge * 2 + (drawn.end === 'a' ? 0 : 1)];
        }
        return -1;
    };
    for (const [route, chains] of g.chains) {
        const r = routeAt.get(route)!;
        for (const chain of chains) {
            const steps = chain.steps;
            for (let i = 0; i < steps.length; i++) {
                if (!short[steps[i].edge] || covered[steps[i].edge * R + r]) continue;
                let k = i;
                while (k < steps.length && short[steps[k].edge] && !covered[steps[k].edge * R + r]) k++;
                const run = steps.slice(i, k).map((s) => ({edge: s.edge, forward: s.forward}));
                for (const s of run) covered[s.edge * R + r] = 1;
                const first = run[0], last = run[run.length - 1];
                const j = junctionOf[nodeOf(first, true)];
                const u = portJoinedTo(j, route, nodeOf(first, true), first.edge);
                const v = portJoinedTo(j, route, nodeOf(last, false), last.edge);
                if (u >= 0 && v >= 0 && u !== v) j.transitions.push({route, u, v, via: run});
                else if (u >= 0) j.tails.push({route, port: u, side: 'end', edges: run});
                else if (v >= 0) j.tails.push({route, port: v, side: 'start', edges: run});
                else j.islands.push({route, steps: run});
                i = k - 1;
            }
        }
    }
    return [...byRoot.values()];
}

/**
 * Uncapped cut-back per port, so bundles meeting at an angle do not overlap and lane changes get
 * room. Only ports a route continues through count: a lane that ends is tucked under.
 */
function junctionFronts(g: LineGraph, junctions: Junction[], laneOffsetTravel: (e: GraphEdge, r: string, forward: boolean) => number, spacing: number, routeIndex: Map<string, number>, routeCount: number): {need: Float64Array; change: Float64Array; continues: Uint8Array} {
    const need = new Float64Array(2 * g.edges.length);
    const change = new Float64Array(2 * g.edges.length);
    const continues = new Uint8Array(2 * g.edges.length * routeCount);
    const markContinues = (p: JunctionPort, route: string) => {
        continues[(2 * p.edge + (p.end === 'a' ? 0 : 1)) * routeCount + routeIndex.get(route)!] = 1;
    };
    for (const j of junctions) {
        const ports = j.ports;
        const portNeed = new Float64Array(ports.length);
        const active = new Uint8Array(ports.length);
        for (const t of j.transitions) {
            active[t.u] = 1;
            active[t.v] = 1;
            markContinues(ports[t.u], t.route);
            markContinues(ports[t.v], t.route);
        }
        for (const t of j.tails) {
            active[t.port] = 1;
            markContinues(ports[t.port], t.route);
        }
        for (let i = 0; i < ports.length; i++) {
            if (!active[i]) continue;
            for (let k = 0; k < ports.length; k++) {
                if (k === i || !active[k]) continue;
                const cos = ports[i].dir[0] * ports[k].dir[0] + ports[i].dir[1] * ports[k].dir[1];
                const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
                let t: number;
                if (sin < 1e-3) t = cos > 0 ? 6 * spacing : 0;
                else t = (ports[k].hw + ports[i].hw * cos) / sin;
                t = Math.max(0, t);
                if (t > 0) t += MIN_FRONT_MARGIN_LANES * spacing;
                portNeed[i] = Math.max(portNeed[i], Math.min(t, 8 * spacing));
            }
        }
        const portChange = new Float64Array(ports.length);
        for (const t of j.transitions) {
            const u = ports[t.u];
            const v = ports[t.v];
            const oIn = laneOffsetTravel(g.edges[u.edge], t.route, u.end === 'b');
            const oOut = laneOffsetTravel(g.edges[v.edge], t.route, v.end === 'a');
            const shift = Math.abs(oIn - oOut);
            if (shift < 1e-6) continue;
            const len = Math.max(2.5 * shift, 3 * spacing);
            // At a sharp turn a lane offset on one edge projects along the other;
            // the cut end must reach past that, or a connector doubles back on
            // itself at an outer lane of a wide bundle. The sine of the turn is
            // zero on a straight-through pair, where neither offset matters.
            const cross = Math.abs(ports[t.u].dir[0] * ports[t.v].dir[1] - ports[t.u].dir[1] * ports[t.v].dir[0]);
            const margin = cross > 1e-3 ? MIN_FRONT_MARGIN_LANES * spacing : 0;
            portChange[t.u] = Math.max(portChange[t.u], len / 2, Math.abs(oOut) * cross + margin);
            portChange[t.v] = Math.max(portChange[t.v], len / 2, Math.abs(oIn) * cross + margin);
        }
        for (let i = 0; i < ports.length; i++) portNeed[i] = Math.max(portNeed[i], portChange[i]);
        ports.forEach((p, i) => (change[2 * p.edge + (p.end === 'a' ? 0 : 1)] = portChange[i]));
        for (const t of j.tails) {
            const p = ports[t.port];
            const first = t.edges[t.side === 'end' ? 0 : t.edges.length - 1];
            const oIn = laneOffsetTravel(g.edges[p.edge], t.route, p.end === 'b');
            const oOut = laneOffsetTravel(g.edges[first.edge], t.route, first.forward);
            const shift = Math.abs(oIn - oOut);
            if (shift < 1e-6) continue;
            portNeed[t.port] = Math.max(portNeed[t.port], Math.max(2.5 * shift, 3 * spacing) / 2);
        }
        ports.forEach((p, i) => (need[2 * p.edge + (p.end === 'a' ? 0 : 1)] = portNeed[i]));
    }
    return {need, change, continues};
}

/** The last `dist` px of a polyline, from an interpolated point; just the end point when dist is 0. */
function lastPortion(p: Polyline, dist: number): Polyline {
    const n = p.length / 2;
    if (dist <= 0 || n < 2) return [p[p.length - 2], p[p.length - 1]];
    const out: Polyline = [];
    let remaining = dist;
    for (let i = n - 1; i > 0; i--) {
        const ax = p[i * 2 - 2], ay = p[i * 2 - 1], bx = p[i * 2], by = p[i * 2 + 1];
        const l = Math.hypot(bx - ax, by - ay);
        out.unshift(bx, by);
        if (l >= remaining) {
            const f = 1 - remaining / l;
            out.unshift(ax + (bx - ax) * f, ay + (by - ay) * f);
            return out;
        }
        remaining -= l;
    }
    out.unshift(p[0], p[1]);
    return out;
}

/** The first `dist` px of a polyline, to an interpolated point; just the start point when dist is 0. */
function firstPortion(p: Polyline, dist: number): Polyline {
    return reversed(lastPortion(reversed(p), dist));
}

function travelSign(d: number | undefined): 1 | -1 | 0 {
    return d === 1 ? 1 : d === -1 ? -1 : 0;
}

/** Signed lane offset (px) of route r on edge e, positive = left of a->b travel. */
export function laneOffset(e: GraphEdge, r: string, spacing: number): number {
    const k = e.order.length;
    const p = e.order.indexOf(r);
    if (p < 0) return 0;
    return ((k - 1) / 2 - p + (e.baseline ?? 0)) * spacing;
}

/**
 * A member keeps its own curve when its offset of the reference is not a clean parallel: one of
 * length L + d * turning. A leftover loop or a too-deep loop cut shows as a length off that.
 */
function deriveCliqueConnectors(clique: {lateral: number; own: Polyline; coords: Polyline}[], spacing: number): void {
    let ref = clique[0];
    let refLen = polylineLength(ref.own);
    for (const c of clique) {
        const len = polylineLength(c.own);
        if (len > refLen) {
            ref = c;
            refLen = len;
        }
    }
    if (ref.own.length <= 4 || refLen < CLIQUE_MIN_REF_LANES * spacing) return;
    const turning = signedTurning(ref.own);
    for (const c of clique) {
        if (c === ref) continue;
        const d = c.lateral - ref.lateral;
        const expected = refLen + d * turning;
        if (expected < 0.25 * refLen) continue;
        const off = offsetPolyline(ref.own, d);
        if (off.length < 4) continue;
        const ratio = polylineLength(off) / expected;
        if (ratio > 1.1 || ratio < 0.9) continue;
        // An offset copy must bend like the curve it came from. A derived lane that
        // turns much further has looped, which the reference's own connector guard
        // never saw; keep that lane's own connector instead.
        if (Math.abs(signedTurning(off)) > Math.abs(turning) + 0.6) continue;
        // A reference lane cut elsewhere parallels a different path; snapping would leave a spike.
        const gapStart = Math.hypot(off[0] - c.own[0], off[1] - c.own[1]);
        const gapEnd = Math.hypot(off[off.length - 2] - c.own[c.own.length - 2], off[off.length - 1] - c.own[c.own.length - 1]);
        if (gapStart > spacing / 2 || gapEnd > spacing / 2) continue;
        off[0] = c.own[0];
        off[1] = c.own[1];
        off[off.length - 2] = c.own[c.own.length - 2];
        off[off.length - 1] = c.own[c.own.length - 1];
        c.coords = off;
    }
}

/** Positive for right turns in y-down, where a positive (left) offset lies outside and grows. */
function signedTurning(p: Polyline): number {
    let total = 0;
    for (let i = 4; i < p.length; i += 2) {
        const ax = p[i - 2] - p[i - 4], ay = p[i - 1] - p[i - 3];
        const bx = p[i] - p[i - 2], by = p[i + 1] - p[i - 1];
        total += Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
    }
    return total;
}

function connector(from: Polyline, to: Polyline, spacing: number, tpAt: Vec | null = null, tqAt: Vec | null = null, bundleRadius = 0): {coords: Polyline; corner: boolean} {
    const P: Vec = [from[from.length - 2], from[from.length - 1]];
    const Q: Vec = [to[0], to[1]];
    // Read over half a pitch: the vertex next to a cut can be a sub-pixel stub (see `startDirectionOver`).
    const tp = tpAt ?? endDirectionOver(from, spacing / 2);
    const tqIn = tqAt ?? startDirectionOver(to, spacing / 2);
    const tq: Vec = [-tqIn[0], -tqIn[1]];
    const chord = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    if (chord < 1e-6) return {coords: [], corner: false};
    const straight = Math.abs((Q[0] - P[0]) * tp[1] - (Q[1] - P[1]) * tp[0]) < 0.05 && tp[0] * tqIn[0] + tp[1] * tqIn[1] > 0.9999;
    if (straight) return {coords: [P[0], P[1], Q[0], Q[1]], corner: false};
    const corner = cornerTurn(P, tp, Q, tq, chord, spacing, bundleRadius);
    if (corner) return {coords: corner, corner: true};
    // Short connectors are exactly the sharp ones: at four samples a 4 px
    // hook turns 20-30 degrees per segment and reads as a faceted V at street
    // zoom. Keep at least eight so the smallest corner is still a curve.
    const samples = Math.max(8, Math.min(32, Math.round(chord / Math.max(2, spacing / 3))));
    let coords = connectorCurve(P, tp, Q, tq, samples);
    // A connector can leave one lane, swing the long way round and still not
    // cross itself, so `selfIntersects` alone lets a hook through. A connector
    // should turn no further than the angle between the two lanes, give or
    // take a little slack. When it does, shorten the Bezier handles until it
    // turns the short way.
    const intended = Math.acos(Math.max(-1, Math.min(1, tp[0] * tqIn[0] + tp[1] * tqIn[1])));
    const maxTurn = Math.min(Math.PI, intended + 0.6);
    const ux = (Q[0] - P[0]) / chord, uy = (Q[1] - P[1]) / chord;
    // A cubic whose handles are long for a short chord can bulge past Q (or
    // behind P) and turn back: a small hook at the cut that the turning-angle
    // and self-intersection tests do not see. Keep every sample between the
    // two cut ends along the chord; shorten the handles until it does.
    const staysBetween = (c: Polyline) => {
        for (let i = 0; i < c.length; i += 2) {
            const s = (c[i] - P[0]) * ux + (c[i + 1] - P[1]) * uy;
            if (s < -0.01 || s > chord + 0.01) return false;
        }
        return true;
    };
    const turnsShort = (c: Polyline) => !selfIntersects(c) && Math.abs(signedTurning(c)) <= maxTurn && staysBetween(c);
    for (let scale = 0.7; scale > 0.01 && !turnsShort(coords); scale *= 0.7) coords = connectorCurve(P, tp, Q, tq, samples, scale);
    return {coords, corner: false};
}

/** Null when the turn is gentle or the corner is a detour (see `CORNER_RADIUS_LANES`). */
function cornerTurn(P: Vec, tp: Vec, Q: Vec, tq: Vec, chord: number, spacing: number, bundleRadius = 0): Polyline | null {
    const I = intersectLines(P[0], P[1], P[0] + tp[0], P[1] + tp[1], Q[0], Q[1], Q[0] + tq[0], Q[1] + tq[1]);
    if (!I) return null;
    const t = (I[0] - P[0]) * tp[0] + (I[1] - P[1]) * tp[1];
    const u = (I[0] - Q[0]) * tq[0] + (I[1] - Q[1]) * tq[1];
    if (t <= 0.01 || u <= 0.01 || t + u > CORNER_MAX_REACH * chord) return null;
    const turn = (Math.acos(Math.max(-1, Math.min(1, -(tp[0] * tq[0] + tp[1] * tq[1])))) * 180) / Math.PI;
    if (turn < CORNER_MIN_TURN_DEG) return null;
    // The arc is tangent to both lines where it leaves them and never beyond
    // the corner. A bundle needs a minimum radius at least as wide as its
    // lanes, or the inside lanes fold through each other; `bundleRadius`
    // already carries that floor, and `tan(turn / 2)` converts it into the
    // tangent length the arc needs. The fixed lane-pitch floor keeps a sharp
    // single-lane corner as round as it was.
    const cosInterior = Math.max(-1, Math.min(1, tp[0] * tq[0] + tp[1] * tq[1]));
    const tanHalf = Math.sqrt(Math.max(0, 1 - cosInterior) / Math.max(1e-9, 1 + cosInterior));
    const L = Math.min(
        Math.max(CORNER_RADIUS_LANES * spacing, bundleRadius * tanHalf),
        0.45 * t,
        0.45 * u,
    );
    const A: Vec = [I[0] - tp[0] * L, I[1] - tp[1] * L];
    const B: Vec = [I[0] - tq[0] * L, I[1] - tq[1] * L];
    // A true arc rather than a quadratic fillet, so the two sides of a turn stay parallel.
    const arc = arcFillet(A[0], A[1], B[0], B[1], I[0], I[1]);
    const out: Polyline = [];
    // A tangent point can land exactly on a cut end (or on its neighbour at
    // the sampling tolerance); repeated vertices make a zero-length segment
    // that reads as a sharp kink to any angle check and can wobble a join.
    const add = (x: number, y: number): void => {
        const n = out.length;
        if (n >= 2 && Math.abs(out[n - 2] - x) < 1e-6 && Math.abs(out[n - 1] - y) < 1e-6) return;
        out.push(x, y);
    };
    add(P[0], P[1]);
    for (let i = 0; i < arc.length; i += 2) add(arc[i], arc[i + 1]);
    add(Q[0], Q[1]);
    return out;
}
