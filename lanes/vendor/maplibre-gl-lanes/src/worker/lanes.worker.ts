/**
 * Worker entry. A layout session keeps the graph and its caches, so a pan
 * pays only for the pieces it has not reached yet.
 */

import {fromTransfer, packPaths, pathTransferables, type GraphTransfer, type PathTransfer} from '../core/serialize.js';
import {LaneOrderer, type OrderOptions} from '../core/order.js';
import {stabilizeLanes, type StabilizeOptions} from '../core/baselines.js';
import {layoutAtZoom, LayoutCache, type LaneLook, type LaneStyle, type LaneSizes} from '../core/layout.js';
import {tessellate, TessellateCache, type Piece} from '../render/tessellate.js';
import {alongFromSource, type PhaseSource} from '../render/fade.js';
import type {GraphEdge, LaneAppearance, LineGraph} from '../core/graph.js';
import type {Bounds} from '../core/geometry.js';

export interface OrderRequest {
    kind?: 'order';
    id: number;
    graph: GraphTransfer;
    order?: OrderOptions;
    stabilize?: StabilizeOptions | false;
}

export interface OrderResponse {
    kind?: 'order';
    id: number;
    cost: number;
    orders: string[][];
    baselines: (number | undefined)[];
    ms: number;
    timings?: Record<string, number>;
    error?: string;
    /** The worker was disposed before it answered. */
    disposed?: boolean;
}

export interface LayoutRequest {
    kind: 'layout';
    id: number;
    /** Sent with `graph` the first time. */
    session: number;
    graph?: GraphTransfer;
    /** Sent with the graph. */
    origin?: [number, number];
    unitsPerMercator?: number;
    zoom: number;
    style: LaneSizes;
    smooth: boolean;
    openFolds: boolean;
    mergeBelowBundleWidths?: number;
    mergeLaneChangeFactor?: number;
    mergeMaxEdgePx?: number;
    bounds: Bounds | null;
    routes?: string[] | null;
    /** 'full' sends paths alone for the whole graph, with its own cache so the two do not evict each other. */
    extent?: 'built' | 'full';
    /**
     * The resolved `laneStyle` callback, which cannot cross to a worker, per
     * (edge, route). Undefined keeps the session's table; null clears it.
     */
    looks?: (LaneAppearance | null)[] | null;
    /** Keep this build's dashed lanes, so a later build can fade from it. */
    keepPhase?: boolean;
    /** Earlier builds of the session, by request id, whose dash phase to read into this mesh. */
    fadeFrom?: number[];
}

export interface LayoutResponse {
    kind: 'layout';
    id: number;
    session: number;
    zoom: number;
    scale: number;
    bounds: Bounds | null;
    mergedEdges: number[];
    drawOrder: string[];
    stats: {edges: number; edgesBuilt: number; edgesMerged: number; nodes: number; vertices: number; ms: number};
    paths: PathTransfer;
    vertices: Float32Array;
    colors: Uint8Array;
    indices: Uint32Array;
    vertexCount: number;
    indexCount: number;
    groups: [number, number][];
    groupRoutes: string[];
    groupLooks: LaneLook[];
    groupDots: [number, number][];
    groupPieces: Piece[][];
    groupDotPieces: Piece[][];
    layoutMs: number;
    meshMs: number;
    /** The request's `fadeFrom`, and per entry the phase read, or null: no dashes, or a build no longer kept. */
    fadeFrom?: number[];
    along?: (Float32Array | null)[];
    fadeMs?: number;
    /** The worker restarted or evicted the session: send the graph again. */
    needGraph?: boolean;
    error?: string;
}

export type WorkerRequest = OrderRequest | LayoutRequest | {kind: 'dispose'; id: number; session: number};
export type WorkerResponse = OrderResponse | LayoutResponse | {kind: 'dispose'; id: number; error?: string};

export function handleOrderRequest(req: OrderRequest): OrderResponse {
    const t0 = performance.now();
    const g = fromTransfer(req.graph);
    const t1 = performance.now();
    const orderer = new LaneOrderer(g, req.order);
    const cost = orderer.solve();
    const t2 = performance.now();
    if (req.stabilize !== false) stabilizeLanes(g, req.stabilize ?? {});
    const t3 = performance.now();
    const transferMs = t1 - t0;
    const solveMs = t2 - t1;
    const stabilizeMs = t3 - t2;
    return {
        id: req.id, cost, orders: g.edges.map((e) => e.order), baselines: g.edges.map((e) => e.baseline),
        ms: performance.now() - t0,
        timings: {...orderer.timings, transferMs, solveMs, stabilizeMs},
    };
}

interface Session {
    id: number;
    graph: LineGraph;
    origin: [number, number];
    unitsPerMercator: number;
    layoutCache: LayoutCache;
    fullCache: LayoutCache;
    meshCache: TessellateCache;
    lookAt: Int32Array;
    looks: (LaneAppearance | null)[] | null;
    /** Stable across requests: the layout cache keys on the callback's identity. */
    laneStyle: LaneStyle;
    /** Recent builds' dashed lanes by request id, oldest first. */
    phases: Map<number, PhaseSource>;
}

/**
 * Builds kept to fade from. A fade reads the build on screen, or the one an earlier fade still
 * runs from, which pans at its zoom may have followed with a few more.
 */
const MAX_PHASES = 16;

/**
 * One session per graph, so lane layers do not evict each other: each eviction costs the
 * layer a round trip and a graph serialized on the main thread. The cap only bounds memory.
 */
const sessions = new Map<number, Session>();
const MAX_SESSIONS = 16;

function openSession(req: LayoutRequest): Session {
    const graph = fromTransfer(req.graph!);
    const lookAt = new Int32Array(graph.edges.length);
    let at = 0;
    for (const e of graph.edges) {
        lookAt[e.id] = at;
        at += e.routes.length;
    }
    const s: Session = {
        id: req.session,
        graph,
        origin: req.origin ?? [0, 0],
        unitsPerMercator: req.unitsPerMercator ?? 1,
        layoutCache: new LayoutCache(),
        fullCache: new LayoutCache(),
        meshCache: new TessellateCache(),
        lookAt,
        looks: null,
        phases: new Map(),
        laneStyle: (e: GraphEdge, r: string) => {
            const table = s.looks;
            if (!table) return null;
            const i = e.routes.indexOf(r);
            return i < 0 ? null : table[lookAt[e.id] + i];
        },
    };
    return s;
}

export function handleLayoutRequest(req: LayoutRequest): LayoutResponse {
    if (req.graph) {
        sessions.set(req.session, openSession(req));
        while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
    }
    const s = sessions.get(req.session);
    if (!s) return {...emptyLayout(req), needGraph: true};
    // Map order is the LRU order.
    sessions.delete(req.session);
    sessions.set(req.session, s);
    if (req.looks !== undefined) {
        // Colors are part of what the caches hold, so a change drops them.
        s.looks = req.looks;
        s.layoutCache.clear();
        s.fullCache.clear();
        s.meshCache.clear();
    }
    const full = req.extent === 'full';
    const t0 = performance.now();
    const layout = layoutAtZoom(s.graph, req.zoom, () => req.style, {
        bounds: full ? null : req.bounds,
        smooth: req.smooth,
        openFolds: req.openFolds,
        mergeBelowBundleWidths: req.mergeBelowBundleWidths,
        mergeLaneChangeFactor: req.mergeLaneChangeFactor,
        mergeMaxEdgePx: req.mergeMaxEdgePx,
        routes: req.routes ?? undefined,
        laneStyle: s.looks ? s.laneStyle : undefined,
        cache: full ? s.fullCache : s.layoutCache,
    });
    const t1 = performance.now();
    const mesh = full ? EMPTY_MESH : tessellate(layout.paths, {
        scale: layout.scale,
        origin: s.origin,
        unitsPerMercator: s.unitsPerMercator,
        drawOrder: layout.drawOrder,
        width: req.style.width,
        cache: s.meshCache,
    });
    const t2 = performance.now();
    let along: (Float32Array | null)[] | undefined;
    if (!full && req.fadeFrom) {
        along = req.fadeFrom.map((id) => {
            const src = s.phases.get(id);
            return src ? alongFromSource(mesh, src, layout.zoom, s.origin, s.unitsPerMercator) : null;
        });
    }
    if (!full && req.keepPhase) {
        s.phases.set(req.id, {paths: layout.paths.filter((p) => p.look.dash), zoom: layout.zoom, scale: layout.scale});
        while (s.phases.size > MAX_PHASES) s.phases.delete(s.phases.keys().next().value!);
    }
    const t3 = performance.now();
    return {
        kind: 'layout',
        id: req.id,
        session: req.session,
        zoom: layout.zoom,
        scale: layout.scale,
        bounds: layout.bounds,
        mergedEdges: layout.mergedEdges,
        drawOrder: layout.drawOrder,
        stats: layout.stats,
        paths: packPaths(layout.paths),
        // The mesh cache reuses its buffers, so the copies are what transfers.
        vertices: mesh.vertices.slice(),
        colors: mesh.colors.slice(),
        indices: mesh.indices.slice(),
        vertexCount: mesh.vertexCount,
        indexCount: mesh.indexCount,
        groups: mesh.groups,
        groupRoutes: mesh.groupRoutes,
        groupLooks: mesh.groupLooks,
        groupDots: mesh.groupDots,
        groupPieces: mesh.groupPieces,
        groupDotPieces: mesh.groupDotPieces,
        layoutMs: t1 - t0,
        meshMs: t2 - t1,
        ...(along ? {fadeFrom: req.fadeFrom, along, fadeMs: t3 - t2} : {}),
    };
}

const EMPTY_MESH = {
    vertices: new Float32Array(0), colors: new Uint8Array(0), indices: new Uint32Array(0),
    vertexCount: 0, indexCount: 0, groups: [] as [number, number][], groupRoutes: [] as string[],
    groupLooks: [] as LaneLook[], groupDots: [] as [number, number][],
    groupPieces: [] as Piece[][], groupDotPieces: [] as Piece[][],
};

function emptyLayout(req: LayoutRequest): LayoutResponse {
    return {
        kind: 'layout', id: req.id, session: req.session, zoom: req.zoom, scale: 512 * Math.pow(2, req.zoom),
        bounds: req.bounds, mergedEdges: [], drawOrder: [],
        stats: {edges: 0, edgesBuilt: 0, edgesMerged: 0, nodes: 0, vertices: 0, ms: 0},
        paths: packPaths([]),
        vertices: new Float32Array(0), colors: new Uint8Array(0), indices: new Uint32Array(0),
        vertexCount: 0, indexCount: 0, groups: [], groupRoutes: [], groupLooks: [], groupDots: [], groupPieces: [], groupDotPieces: [],
        layoutMs: 0, meshMs: 0,
    };
}

export function layoutTransferables(res: LayoutResponse): ArrayBuffer[] {
    const out = [...pathTransferables(res.paths), res.vertices.buffer as ArrayBuffer, res.colors.buffer as ArrayBuffer, res.indices.buffer as ArrayBuffer];
    for (const a of res.along ?? []) if (a) out.push(a.buffer as ArrayBuffer);
    return out;
}

type WorkerScope = {
    onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
    postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
};
declare const self: WorkerScope;
if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof document === 'undefined') {
    self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
        const req = ev.data;
        try {
            if (req.kind === 'dispose') {
                sessions.delete(req.session);
                self.postMessage({kind: 'dispose', id: req.id});
            } else if (req.kind === 'layout') {
                const res = handleLayoutRequest(req);
                self.postMessage(res, layoutTransferables(res));
            } else {
                self.postMessage(handleOrderRequest(req));
            }
        } catch (err) {
            const error = String((err as Error)?.stack ?? err);
            if (req.kind === 'layout') self.postMessage({...emptyLayout(req), error});
            else if (req.kind === 'dispose') self.postMessage({kind: 'dispose', id: req.id, error});
            else self.postMessage({id: req.id, cost: NaN, orders: [], baselines: [], ms: 0, error});
        }
    };
}
