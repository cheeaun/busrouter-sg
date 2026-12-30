/** Polylines are flat [x0, y0, x1, y1, ...] in a y-down frame, so left of d is (d.y, -d.x). */

export type Vec = [number, number];
export type Polyline = number[];

export function polylineLength(p: Polyline): number {
    let len = 0;
    for (let i = 2; i < p.length; i += 2) {
        len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    }
    return len;
}

export function reversed(p: Polyline): Polyline {
    const out: Polyline = new Array(p.length);
    for (let i = 0, j = p.length - 2; i < p.length; i += 2, j -= 2) {
        out[i] = p[j];
        out[i + 1] = p[j + 1];
    }
    return out;
}

export function startDirection(p: Polyline): Vec {
    for (let i = 2; i < p.length; i += 2) {
        const dx = p[i] - p[0];
        const dy = p[i + 1] - p[1];
        const l = Math.hypot(dx, dy);
        if (l > 0) return [dx / l, dy / l];
    }
    return [0, 0];
}

export function endDirection(p: Polyline): Vec {
    const n = p.length;
    for (let i = n - 4; i >= 0; i -= 2) {
        const dx = p[n - 2] - p[i];
        const dy = p[n - 1] - p[i + 1];
        const l = Math.hypot(dx, dy);
        if (l > 0) return [dx / l, dy / l];
    }
    return [0, 0];
}

/**
 * Where the line heads over its first `window` px, as a unit vector. A cut that lands just before
 * a vertex leaves a sub-pixel stub whose own direction is noise; a rounded bend turns up to tens
 * of degrees per vertex, so the stub can point anywhere.
 */
export function startDirectionOver(p: Polyline, window: number): Vec {
    const at = pointAlong(p, window);
    const dx = at[0] - p[0], dy = at[1] - p[1];
    const l = Math.hypot(dx, dy);
    return l > 0 ? [dx / l, dy / l] : startDirection(p);
}

/** Where the line arrives over its last `window` px; see `startDirectionOver`. */
export function endDirectionOver(p: Polyline, window: number): Vec {
    const n = p.length;
    const at = pointAlong(reversed(p), window);
    const dx = p[n - 2] - at[0], dy = p[n - 1] - at[1];
    const l = Math.hypot(dx, dy);
    return l > 0 ? [dx / l, dy / l] : endDirection(p);
}

/** The point `dist` px along the line from its start, or its end when the line is shorter. */
function pointAlong(p: Polyline, dist: number): Vec {
    let acc = 0;
    for (let i = 2; i < p.length; i += 2) {
        const seg = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
        if (acc + seg >= dist) {
            const t = seg > 0 ? (dist - acc) / seg : 0;
            return [p[i - 2] + (p[i] - p[i - 2]) * t, p[i - 1] + (p[i + 1] - p[i - 1]) * t];
        }
        acc += seg;
    }
    return [p[p.length - 2], p[p.length - 1]];
}

/** Trim both ends by length; cuts that would leave less than `keepFraction` are scaled down together. */
export function trimPolyline(p: Polyline, fromStart: number, fromEnd: number, keepFraction = 0.2): Polyline {
    // Segment lengths once: the total, both cut points and the vertex scan all walk the same sums.
    const n = p.length / 2;
    const seg = new Float64Array(Math.max(0, n - 1));
    let total = 0;
    for (let i = 0; i < n - 1; i++) {
        seg[i] = Math.hypot(p[i * 2 + 2] - p[i * 2], p[i * 2 + 3] - p[i * 2 + 1]);
        total += seg[i];
    }
    if (total <= 0) return p.slice();
    const maxCut = total * (1 - keepFraction);
    if (fromStart + fromEnd > maxCut) {
        const s = maxCut / (fromStart + fromEnd);
        fromStart *= s;
        fromEnd *= s;
    }
    const startPt = pointAlongSegments(p, seg, fromStart);
    const endPt = pointAlongSegments(p, seg, total - fromEnd);
    const out: Polyline = [startPt.x, startPt.y];
    let acc = 0;
    for (let i = 0; i < n - 1; i++) {
        acc += seg[i];
        if (acc > fromStart && acc < total - fromEnd) {
            out.push(p[i * 2 + 2], p[i * 2 + 3]);
        }
    }
    out.push(endPt.x, endPt.y);
    return out;
}

/** The point `dist` along a polyline whose segment lengths `seg` are already known. */
function pointAlongSegments(p: Polyline, seg: Float64Array, dist: number): {x: number; y: number} {
    if (dist <= 0) return {x: p[0], y: p[1]};
    let acc = 0;
    for (let i = 0; i < seg.length; i++) {
        const s = seg[i];
        if (acc + s >= dist) {
            const t = s > 0 ? (dist - acc) / s : 0;
            return {x: p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t, y: p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t};
        }
        acc += s;
    }
    return {x: p[p.length - 2], y: p[p.length - 1]};
}

export function simplify(p: Polyline, tolerance: number): Polyline {
    const n = p.length / 2;
    if (n <= 2 || tolerance <= 0) return p.slice();
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const tol2 = tolerance * tolerance;
    const stack: number[] = [0, n - 1];
    while (stack.length) {
        const last = stack.pop()!;
        const first = stack.pop()!;
        let maxD = 0;
        let idx = -1;
        const ax = p[first * 2], ay = p[first * 2 + 1];
        const bx = p[last * 2], by = p[last * 2 + 1];
        for (let i = first + 1; i < last; i++) {
            const d = segmentDistanceSq(p[i * 2], p[i * 2 + 1], ax, ay, bx, by);
            if (d > maxD) {
                maxD = d;
                idx = i;
            }
        }
        if (maxD > tol2 && idx > 0) {
            keep[idx] = 1;
            stack.push(first, idx, idx, last);
        }
    }
    const out: Polyline = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
    return out;
}

/**
 * Douglas-Peucker's decisions for every tolerance at once: per vertex, the squared distance at
 * which it survives, capped by its ancestors' in the split tree, since a vertex is never visited
 * once an ancestor's split is under the tolerance. `simplifyRanked` at a tolerance keeps exactly
 * the vertices `simplify` keeps, from the same comparisons. Both ends rank Infinity.
 */
export function simplifyRank(p: Polyline): Float64Array {
    const n = p.length / 2;
    const rank = new Float64Array(n);
    if (n === 0) return rank;
    rank[0] = Infinity;
    rank[n - 1] = Infinity;
    if (n <= 2) return rank;
    const stack: number[] = [0, n - 1];
    const cap: number[] = [Infinity];
    while (stack.length) {
        const last = stack.pop()!;
        const first = stack.pop()!;
        const above = cap.pop()!;
        let maxD = 0;
        let idx = -1;
        const ax = p[first * 2], ay = p[first * 2 + 1];
        const bx = p[last * 2], by = p[last * 2 + 1];
        for (let i = first + 1; i < last; i++) {
            const d = segmentDistanceSq(p[i * 2], p[i * 2 + 1], ax, ay, bx, by);
            if (d > maxD) {
                maxD = d;
                idx = i;
            }
        }
        if (maxD > 0 && idx > 0) {
            const r = maxD < above ? maxD : above;
            rank[idx] = r;
            stack.push(first, idx, idx, last);
            cap.push(r, r);
        }
    }
    return rank;
}

/** `simplify` from a rank computed once for the line; see `simplifyRank`. */
export function simplifyRanked(p: Polyline, rank: Float64Array, tolerance: number): Polyline {
    const n = p.length / 2;
    if (n <= 2 || tolerance <= 0) return p.slice();
    const tol2 = tolerance * tolerance;
    const out: Polyline = [];
    for (let i = 0; i < n; i++) if (rank[i] > tol2) out.push(p[i * 2], p[i * 2 + 1]);
    return out;
}

function segmentDistanceSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    let dx = bx - ax;
    let dy = by - ay;
    const l2 = dx * dx + dy * dy;
    if (l2 > 0) {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
        dx = ax + dx * t;
        dy = ay + dy * t;
    } else {
        dx = ax;
        dy = ay;
    }
    return (px - dx) * (px - dx) + (py - dy) * (py - dy);
}

export function dedupe(p: Polyline, eps = 1e-9): Polyline {
    const out: Polyline = [];
    for (let i = 0; i < p.length; i += 2) {
        const n = out.length;
        if (n >= 2 && Math.abs(out[n - 2] - p[i]) < eps && Math.abs(out[n - 1] - p[i + 1]) < eps) continue;
        out.push(p[i], p[i + 1]);
    }
    return out;
}

/** Loop removal's search window, in offsets: a hairpin's inside loop has a throat several offsets long. */
const LOOP_WINDOW_OFFSETS = 12;

/**
 * Farthest an inside corner may sit from its vertex, in offsets. Two offset segments
 * that nearly reverse (a hairpin fractions of a pixel wide at low zoom) still pass the
 * parallel test, and their intersection lands kilometers away. 8 is a turn of about
 * 166 degrees: limits of 2 and 4 also caught honest corners, whose bevel then left
 * detours that loop removal could not cut.
 */
const INSIDE_MITER_LIMIT = 8;

/** Offset sideways by `d`, positive = left of travel, with the loops of tight bends removed. */
export function offsetPolyline(p: Polyline, d: number, arcStepRad = Math.PI / 9): Polyline {
    return offsetPolylineAnchored(p, d, arcStepRad).points;
}

/** `offsetPolyline` plus each output vertex's source vertex, which the renderer anchors to the ground. */
export function offsetPolylineAnchored(p: Polyline, d: number, arcStepRad = Math.PI / 9): {points: Polyline; anchors: Polyline} {
    const src = dedupe(p);
    const n = src.length / 2;
    if (n < 2 || d === 0) return {points: src.slice(), anchors: src.slice()};

    // Offset segments, four numbers each, in one flat array rather than one array per segment.
    const segs = new Float64Array((n - 1) * 4);
    for (let i = 0; i < n - 1; i++) {
        const ax = src[i * 2], ay = src[i * 2 + 1];
        const bx = src[i * 2 + 2], by = src[i * 2 + 3];
        const dx = bx - ax, dy = by - ay;
        const l = Math.hypot(dx, dy);
        const nx = dy / l, ny = -dx / l; // left normal
        segs[i * 4] = ax + nx * d;
        segs[i * 4 + 1] = ay + ny * d;
        segs[i * 4 + 2] = bx + nx * d;
        segs[i * 4 + 3] = by + ny * d;
    }

    const out: Polyline = [segs[0], segs[1]];
    const anchors: Polyline = [src[0], src[1]];
    for (let i = 1; i < n - 1; i++) {
        const o0 = (i - 1) * 4, o1 = i * 4;
        const s0x = segs[o0], s0y = segs[o0 + 1], s0X = segs[o0 + 2], s0Y = segs[o0 + 3];
        const s1x = segs[o1], s1y = segs[o1 + 1], s1X = segs[o1 + 2], s1Y = segs[o1 + 3];
        const vx = src[i * 2], vy = src[i * 2 + 1];
        const cross = (s0X - s0x) * (s1Y - s1y) - (s0Y - s0y) * (s1X - s1x);
        const dot = (s0X - s0x) * (s1X - s1x) + (s0Y - s0y) * (s1Y - s1y);
        // A left offset (d > 0) is outside a right turn (cross > 0, y-down).
        const outside = (d > 0) === (cross > 0);
        const isNearlyStraight = Math.abs(cross) < 1e-9 * Math.max(1, Math.abs(dot));
        if (isNearlyStraight) {
            out.push(s1x, s1y);
            anchors.push(vx, vy);
            continue;
        }
        if (!outside) {
            const ix = intersectLines(s0x, s0y, s0X, s0Y, s1x, s1y, s1X, s1Y);
            if (ix && Math.hypot(ix[0] - vx, ix[1] - vy) <= INSIDE_MITER_LIMIT * Math.abs(d)) {
                out.push(ix[0], ix[1]);
                anchors.push(vx, vy);
            } else {
                out.push(s0X, s0Y, s1x, s1y);
                anchors.push(vx, vy, vx, vy);
            }
            continue;
        }
        const a0 = Math.atan2(s0Y - vy, s0X - vx);
        const a1 = Math.atan2(s1y - vy, s1x - vx);
        let da = a1 - a0;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        const steps = Math.max(1, Math.ceil(Math.abs(da) / arcStepRad));
        const r = Math.abs(d);
        out.push(s0X, s0Y);
        anchors.push(vx, vy);
        for (let k = 1; k < steps; k++) {
            const a = a0 + (da * k) / steps;
            out.push(vx + Math.cos(a) * r, vy + Math.sin(a) * r);
            anchors.push(vx, vy);
        }
        out.push(s1x, s1y);
        anchors.push(vx, vy);
    }
    out.push(segs[segs.length - 2], segs[segs.length - 1]);
    anchors.push(src[src.length - 2], src[src.length - 1]);
    const open = removeLoopsAnchored(out, anchors, Math.abs(d) * LOOP_WINDOW_OFFSETS);
    dropEndHook(open, src[2] - src[0], src[3] - src[1], 0, 2 * Math.abs(d));
    dropEndHook(open, src[src.length - 2] - src[src.length - 4], src[src.length - 1] - src[src.length - 3], 1, 2 * Math.abs(d));
    return open;
}

/**
 * A bend within the offset of an end leaves an open loop there that no
 * crossing reveals; it runs against the source direction (`dx`, `dy`).
 * Left in, even a subpixel hook sets the direction a connector leaves by.
 * The end point stays put, so lane ends stay in line across a bundle front.
 */
function dropEndHook(line: {points: Polyline; anchors: Polyline}, dx: number, dy: number, end: 0 | 1, reach: number): void {
    const {points, anchors} = line;
    // Beyond `reach`, running against the end is a real turn, not a hook.
    const e = end ? points.length - 2 : 0;
    const step = end ? -2 : 2;
    let hook = 0;
    for (let v = e + step; v >= 0 && v < points.length; v += step) {
        const ex = points[e] - points[v], ey = points[e + 1] - points[v + 1];
        if (Math.hypot(ex, ey) > reach || (end ? 1 : -1) * (ex * dx + ey * dy) > 0) break;
        hook++;
    }
    hook = Math.min(hook, points.length / 2 - 2);
    if (hook <= 0) return;
    const from = end ? e - 2 * hook : 2;
    points.splice(from, 2 * hook);
    anchors.splice(from, 2 * hook);
}

/**
 * Offset sliding from `d0` to `d1` by arc length, through the `via` knots,
 * flat [fraction of length, offset] pairs. Vertices move along miter-limited
 * bisectors, so joins stay simple.
 */
export function offsetPolylineSlidingAnchored(p: Polyline, d0: number, d1: number, stepPx = 4, via: number[] = []): {points: Polyline; anchors: Polyline} {
    const src = dedupe(p);
    const n = src.length / 2;
    if (n < 2) return {points: src.slice(), anchors: src.slice()};
    const dense: Polyline = [src[0], src[1]];
    for (let i = 1; i < n; i++) {
        const ax = src[i * 2 - 2], ay = src[i * 2 - 1], bx = src[i * 2], by = src[i * 2 + 1];
        const l = Math.hypot(bx - ax, by - ay);
        const k = Math.max(1, Math.ceil(l / stepPx));
        for (let j = 1; j <= k; j++) dense.push(ax + ((bx - ax) * j) / k, ay + ((by - ay) * j) / k);
    }
    const m = dense.length / 2;
    const total = polylineLength(dense);
    const out: Polyline = new Array(dense.length);
    let s = 0;
    for (let i = 0; i < m; i++) {
        const x = dense[i * 2], y = dense[i * 2 + 1];
        if (i > 0) s += Math.hypot(x - dense[i * 2 - 2], y - dense[i * 2 - 1]);
        let d = d0;
        if (total > 0) {
            let s0 = 0, o0 = d0, s1 = total, o1 = d1;
            for (let k = 0; k < via.length; k += 2) {
                const at = via[k] * total;
                if (at <= s) {
                    s0 = at;
                    o0 = via[k + 1];
                } else {
                    s1 = at;
                    o1 = via[k + 1];
                    break;
                }
            }
            d = s1 > s0 ? o0 + ((o1 - o0) * (s - s0)) / (s1 - s0) : o1;
        }
        let t0x = 0, t0y = 0, t1x = 0, t1y = 0;
        if (i > 0) {
            t0x = x - dense[i * 2 - 2];
            t0y = y - dense[i * 2 - 1];
            const l = Math.hypot(t0x, t0y) || 1;
            t0x /= l;
            t0y /= l;
        }
        if (i < m - 1) {
            t1x = dense[i * 2 + 2] - x;
            t1y = dense[i * 2 + 3] - y;
            const l = Math.hypot(t1x, t1y) || 1;
            t1x /= l;
            t1y /= l;
        }
        if (i === 0) [t0x, t0y] = [t1x, t1y];
        if (i === m - 1) [t1x, t1y] = [t0x, t0y];
        const n0x = t0y, n0y = -t0x, n1x = t1y, n1y = -t1x;
        let mx = n0x + n1x, my = n0y + n1y;
        const ml = Math.hypot(mx, my);
        if (ml < 1e-9) {
            mx = n0x;
            my = n0y;
        } else {
            // Miter limited to 2 so a sharp turn cannot spike.
            const cosHalf = Math.min(1, Math.max(0.5, ml / 2));
            mx = (mx / ml) / cosHalf;
            my = (my / ml) / cosHalf;
        }
        out[i * 2] = x + mx * d;
        out[i * 2 + 1] = y + my * d;
    }
    let widest = Math.max(Math.abs(d0), Math.abs(d1), 1);
    for (let k = 1; k < via.length; k += 2) widest = Math.max(widest, Math.abs(via[k]));
    return removeLoopsAnchored(out, dense, widest * LOOP_WINDOW_OFFSETS);
}

export function selfIntersects(p: Polyline): boolean {
    const n = p.length / 2;
    for (let i = 0; i + 1 < n; i++) {
        for (let j = i + 2; j + 1 < n; j++) {
            if (intersectSegments(p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3], p[j * 2], p[j * 2 + 1], p[j * 2 + 2], p[j * 2 + 3])) return true;
        }
    }
    return false;
}

export function intersectLines(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): Vec | null {
    const r = [bx - ax, by - ay];
    const s = [dx - cx, dy - cy];
    const denom = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(denom) < 1e-12) return null;
    const t = ((cx - ax) * s[1] - (cy - ay) * s[0]) / denom;
    return [ax + r[0] * t, ay + r[1] * t];
}

/** Proper crossing of two segments, with parameters along each; endpoints touching do not count. */
export function intersectSegments(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): {x: number; y: number; t: number; u: number} | null {
    const rX = bx - ax, rY = by - ay;
    const sX = dx - cx, sY = dy - cy;
    const denom = rX * sY - rY * sX;
    if (Math.abs(denom) < 1e-12) return null;
    const qpX = cx - ax, qpY = cy - ay;
    const t = (qpX * sY - qpY * sX) / denom;
    const u = (qpX * rY - qpY * rX) / denom;
    if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
    return {x: ax + rX * t, y: ay + rY * t, t, u};
}

/**
 * Smallest share of the offset loop's area the ground under it must enclose, the same way
 * around, for the loop to be the line's own (see `removeLoopsAnchored`). A ring half an offset
 * across, offset outward, encloses a ninth of its offset's area.
 */
const OWN_LOOP_AREA_SHARE = 0.1;

/**
 * Cut the loops an offset makes where the line bends tighter than the offset. Such a loop winds
 * against the bend it came from, while a loop the line itself makes, a ring or a lollipop, winds
 * the same way as the ground under it: the first is cut, the second is kept. Offset loops are
 * local, so only segments within `window` of path length are tested, measured along the path
 * as it was before any cut: each cut shortens the path, and measured on the shortened path, a
 * window meant for the inside of a hairpin reaches ever farther along a twisty line.
 */
export function removeLoopsAnchored(p: Polyline, anchors: Polyline, window: number): {points: Polyline; anchors: Polyline} {
    let pts = p;
    let anc = anchors;
    // Per vertex, its distance along the uncut path.
    let along: number[] = new Array(p.length / 2);
    along[0] = 0;
    for (let k = 1; k < along.length; k++) {
        along[k] = along[k - 1] + Math.hypot(p[k * 2] - p[k * 2 - 2], p[k * 2 + 1] - p[k * 2 - 1]);
    }
    let guard = 0;
    for (;;) {
        if (guard++ > 1000) break;
        const n = pts.length / 2;
        let found: {i: number; j: number; x: number; y: number; t: number; u: number} | null = null;
        outer: for (let i = 0; i < n - 1 && !found; i++) {
            const ax = pts[i * 2], ay = pts[i * 2 + 1], bx = pts[i * 2 + 2], by = pts[i * 2 + 3];
            const minX = ax < bx ? ax : bx, maxX = ax < bx ? bx : ax;
            const minY = ay < by ? ay : by, maxY = ay < by ? by : ay;
            for (let j = i + 2; j < n - 1; j++) {
                if (along[j] - along[i + 1] > window) break;
                const cx = pts[j * 2], cy = pts[j * 2 + 1], dx = pts[j * 2 + 2], dy = pts[j * 2 + 3];
                // Two segments whose boxes are apart cannot cross; this is nearly every pair.
                if ((cx < minX && dx < minX) || (cx > maxX && dx > maxX) || (cy < minY && dy < minY) || (cy > maxY && dy > maxY)) continue;
                const hit = intersectSegments(ax, ay, bx, by, cx, cy, dx, dy);
                if (hit && !ownLoop(pts, anc, i, j, hit)) {
                    found = {i, j, x: hit.x, y: hit.y, t: hit.t, u: hit.u};
                    break outer;
                }
            }
        }
        if (!found) break;
        const cut = (found.i + 1) * 2;
        const keep = (found.j + 1) * 2;
        pts = pts.slice(0, cut).concat([found.x, found.y], pts.slice(keep));
        // The cut point takes the ground under it, not its segment's start: the mesh holds
        // each vertex's offset from its anchor between rebuilds, so a far anchor slides it off the lane.
        const ai = found.i * 2, t = found.t;
        anc = anc.slice(0, cut).concat([anc[ai] + (anc[ai + 2] - anc[ai]) * t, anc[ai + 1] + (anc[ai + 3] - anc[ai + 1]) * t], anc.slice(keep));
        const alongCut = along[found.i] + (along[found.i + 1] - along[found.i]) * t;
        along = along.slice(0, found.i + 1).concat([alongCut], along.slice(found.j + 1));
    }
    return {points: pts, anchors: anc};
}

/** Whether the loop from segment `i` to segment `j` winds the same way as the ground under it. */
type Crossing = {x: number; y: number; t: number; u: number};

function ownLoop(pts: Polyline, anc: Polyline, i: number, j: number, hit: Crossing): boolean {
    // Twice the signed area of the ring that runs from one point through vertices `k0` to `k1` of
    // `xs` to another point and closes back to the first, by the shoelace formula.
    const ring = (x0: number, y0: number, xs: Polyline, k0: number, k1: number, x1: number, y1: number): number => {
        let a = 0, px = x0, py = y0;
        for (let k = k0; k <= k1; k++) {
            const x = xs[k * 2], y = xs[k * 2 + 1];
            a += px * y - x * py;
            px = x;
            py = y;
        }
        return a + px * y1 - x1 * py + x1 * y0 - x0 * y1;
    };
    // The offset ring closes at the crossing. The ground ring runs between the ground under the
    // crossing on each segment, which are two points, and closes between them.
    const offset = ring(hit.x, hit.y, pts, i + 1, j, hit.x, hit.y);
    const ground = ring(
        anc[i * 2] + (anc[i * 2 + 2] - anc[i * 2]) * hit.t, anc[i * 2 + 1] + (anc[i * 2 + 3] - anc[i * 2 + 1]) * hit.t,
        anc, i + 1, j,
        anc[j * 2] + (anc[j * 2 + 2] - anc[j * 2]) * hit.u, anc[j * 2 + 1] + (anc[j * 2 + 3] - anc[j * 2 + 1]) * hit.u,
    );
    return offset * ground > 0 && Math.abs(ground) >= OWN_LOOP_AREA_SHARE * Math.abs(offset);
}

export function sampleCubicBezier(p0: Vec, p1: Vec, p2: Vec, p3: Vec, n: number): Polyline {
    const out: Polyline = [];
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        const mt = 1 - t;
        const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
        out.push(a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]);
    }
    return out;
}

/**
 * Tangents tp and tq both point into the gap. Handle length follows LOOM's
 * renderer: a circular arc where the tangent rays meet, otherwise an S-curve.
 */
export function connectorCurve(P: Vec, tp: Vec, Q: Vec, tq: Vec, samples: number, handleScale = 1): Polyline {
    const K = 0.5523 * handleScale; // 4/3 (sqrt(2) - 1): a cubic Bezier's quarter circle
    const chord = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
    let h = K * chord;
    const I = intersectLines(P[0], P[1], P[0] + tp[0], P[1] + tp[1], Q[0], Q[1], Q[0] + tq[0], Q[1] + tq[1]);
    if (I) {
        const t = (I[0] - P[0]) * tp[0] + (I[1] - P[1]) * tp[1];
        const u = (I[0] - Q[0]) * tq[0] + (I[1] - Q[1]) * tq[1];
        if (t > 0 && u > 0) {
            const delta = (Math.hypot(I[0] - P[0], I[1] - P[1]) + Math.hypot(I[0] - Q[0], I[1] - Q[1])) / 2;
            h = K * Math.min(delta, chord * 1.5);
        }
    }
    const c1: Vec = [P[0] + tp[0] * h, P[1] + tp[1] * h];
    const c2: Vec = [Q[0] + tq[0] * h, Q[1] + tq[1] * h];
    return sampleCubicBezier(P, c1, c2, Q, samples);
}

/** On-screen counter-clockwise sweep from a to b, in [0, 2PI); negated because the frame is y-down. */
export function ccwAngle(a: Vec, b: Vec): number {
    let d = -(Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0]));
    while (d < 0) d += 2 * Math.PI;
    while (d >= 2 * Math.PI) d -= 2 * Math.PI;
    return d;
}

/**
 * A circular arc from `S` to `E`, tangent to the two legs that meet at the
 * corner `C` (`S` and `E` at the same distance from `C`). This is the piece
 * a diagrammatic map is built from: unlike a quadratic fillet, an arc offset
 * sideways is another arc, so lanes drawn in parallel keep their spacing
 * round the bend instead of bunching on the inside.
 */
export function arcFillet(sx: number, sy: number, ex: number, ey: number, cx: number, cy: number, stepRad = Math.PI / 12): Polyline {
    const ux = sx - cx, uy = sy - cy;
    const vx = ex - cx, vy = ey - cy;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-6 || lv < 1e-6) return [sx, sy, ex, ey];
    // The caller uses one tangent length; the mean guards a hair of round-off.
    const r = (lu + lv) / 2;
    const cosLegs = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv)));
    // Centre on the angle bisector, r / cos(theta/2) from the corner, where
    // theta is the angle between the legs (and the arc's radius is r tan(theta/2)).
    const half = Math.sqrt(Math.max(1e-9, (1 + cosLegs) / 2));
    let bx = ux / lu + vx / lv, by = uy / lu + vy / lv;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-9) return [sx, sy, ex, ey];
    bx /= bl;
    by /= bl;
    const ox = cx + (bx * r) / half;
    const oy = cy + (by * r) / half;
    const R = Math.hypot(sx - ox, sy - oy);
    const a0 = Math.atan2(sy - oy, sx - ox);
    let da = Math.atan2(ey - oy, ex - ox) - a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da <= -Math.PI) da += 2 * Math.PI;
    // Sample so the chord strays under 0.05 px from the arc, but never into
    // more vertices than that needs: a 1 px-radius arc at low zoom is four
    // points, a wide one at street zoom a dozen.
    const fine = Math.max(stepRad, Math.sqrt(0.4 / Math.max(R, 0.02)));
    const steps = Math.max(4, Math.min(32, Math.ceil(Math.abs(da) / fine)));
    const out: Polyline = [sx, sy];
    for (let i = 1; i < steps; i++) {
        const a = a0 + (da * i) / steps;
        out.push(ox + Math.cos(a) * R, oy + Math.sin(a) * R);
    }
    out.push(ex, ey);
    return out;
}

/**
 * Every bend rounded by a circular arc, so a straight run lies exactly on
 * the line and the curve is never more than `deviationPx` off it. A lane is
 * a claim about where the path is: rounding it is fine, relocating it is
 * not, and an interpolating spline through sparse vertices bowed meters off
 * the path at gentle bends. An arc is also the only round shape whose
 * parallel offset is itself an arc, so a bundle stays evenly spaced round a
 * bend where a fillet would pinch the inside lanes together. A bend past
 * `cornerBendDeg` is a corner the data means (a T, a switchback): the runs
 * between corners are rounded apart and each corner is then rounded by
 * `cornerPx`, so a corner stays a corner. Bends under `minBendDeg` are left
 * as they are.
 *
 * An arc takes at most 0.4 of the run to the next rounded bend, so close
 * bends keep their own arcs and the line's ends are never reached: a line
 * leaves its end along its first segment.
 */
export function roundBends(p: Polyline, deviationPx: number, minBendDeg = 3, cornerBendDeg = 180, cornerPx = 0, minRadiusPx = 0): Polyline {
    const n = p.length / 2;
    if (n < 3) return p.slice();
    if (cornerBendDeg < 180) {
        const cosCorner = Math.cos((cornerBendDeg * Math.PI) / 180);
        let corners: number[] | null = null;
        for (let i = 1; i < n - 1; i++) if (bendAt(p, i) < cosCorner) (corners ??= []).push(i);
        if (corners) {
            const out: Polyline = [];
            let from = 0;
            for (const c of [...corners, n - 1]) {
                const run = roundBends(p.slice(from * 2, (c + 1) * 2), deviationPx, minBendDeg);
                for (let k = out.length ? 2 : 0; k < run.length; k += 2) out.push(run[k], run[k + 1]);
                from = c;
            }
            return cornerPx > 0 ? roundCorners(out, p, corners, cornerPx) : out;
        }
    }
    const cosMin = Math.cos((minBendDeg * Math.PI) / 180);
    const bends: number[] = [];
    const reach: number[] = [];
    for (let i = 1; i < n - 1; i++) {
        const c = bendAt(p, i);
        if (c >= cosMin) continue;
        bends.push(i);
        // A hairpin's sine is near zero; the run limit below takes over. A
        // minimum radius asks for `R tan(turn / 2)` of leg: small for a gentle
        // bend, most of the run for a sharp one. Under a bundle the radius has
        // to beat the widest lane's offset, or the inside lanes turn inside out.
        const deviationReach = (4 * deviationPx) / Math.sqrt(Math.max(0, 1 - c * c));
        const radiusReach = minRadiusPx * Math.sqrt(Math.max(0, 1 - c) / (1 + c));
        reach.push(Math.max(deviationReach, radiusReach));
    }
    if (!bends.length) return p.slice();
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
        cum[i] = cum[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
    }
    const out: Polyline = [p[0], p[1]];
    let done = 0;
    for (let bi = 0; bi < bends.length; bi++) {
        const c = bends[bi];
        const prev = bi > 0 ? bends[bi - 1] : 0;
        const next = bi + 1 < bends.length ? bends[bi + 1] : n - 1;
        const cx = p[c * 2], cy = p[c * 2 + 1];
        // The tangent points stay on the two segments at the bend: a vertex under `minBendDeg`
        // between two bends is kept, and a fillet is not walked past it.
        const ax = p[c * 2 - 2] - cx, ay = p[c * 2 - 1] - cy, la = Math.hypot(ax, ay);
        const bx = p[c * 2 + 2] - cx, by = p[c * 2 + 3] - cy, lb = Math.hypot(bx, by);
        const r = Math.min(reach[bi], 0.4 * (cum[c] - cum[prev]), 0.4 * (cum[next] - cum[c]), la, lb);
        for (let i = done + 1; i < c; i++) out.push(p[i * 2], p[i * 2 + 1]);
        done = c;
        if (r < 0.05) {
            out.push(cx, cy);
            continue;
        }
        const sx = cx + (ax / la) * r, sy = cy + (ay / la) * r;
        const ex = cx + (bx / lb) * r, ey = cy + (by / lb) * r;
        const arc = arcFillet(sx, sy, ex, ey, cx, cy);
        for (let i = 0; i < arc.length; i += 2) {
            // A tangent point on the vertex before the bend would repeat it.
            if (out.length >= 2 && Math.abs(out[out.length - 2] - arc[i]) < 1e-9 && Math.abs(out[out.length - 1] - arc[i + 1]) < 1e-9) continue;
            out.push(arc[i], arc[i + 1]);
        }
        if (r >= lb) done = c + 1;
    }
    for (let i = done + 1; i < n; i++) out.push(p[i * 2], p[i * 2 + 1]);
    return out;
}

/**
 * Circular arcs with the corner as the centre of the turn, over a line whose
 * gentler bends are already rounded. `radiusPx` is the arc's minimum radius,
 * so the tangent length depends on how sharp the corner is: the tighter the
 * turn, the further back the arc has to start to keep that radius. Tangent
 * points are walked to, since those arcs leave vertices a few pixels apart.
 * A corner takes at most 0.4 of the run to the next corner, passing over any
 * gentler bend in between, so close corners keep their own arcs.
 */
function roundCorners(out: Polyline, src: Polyline, corners: number[], radiusPx: number): Polyline {
    const n = src.length / 2;
    const cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
        cum[i] = cum[i - 1] + Math.hypot(src[i * 2] - src[i * 2 - 2], src[i * 2 + 1] - src[i * 2 - 1]);
    }
    // Each fillet replaces a run of `out` that no other fillet reaches (a corner takes at most 0.4
    // of the run to its neighbor), so the fillets are planned on `out` as it is and spliced in once.
    const consumed = new Uint8Array(out.length);
    const arcs = new Map<number, Polyline>();
    // Where the last fillet ended: on a straight run of one segment the next corner's walk back
    // starts from that point, as it would have with the fillet already spliced in.
    let lastFwd: {idx: number; x: number; y: number} | null = null;
    for (let ci = 0; ci < corners.length; ci++) {
        const c = corners[ci];
        const prev = ci > 0 ? corners[ci - 1] : 0;
        const next = ci + 1 < corners.length ? corners[ci + 1] : n - 1;
        const cx = src[c * 2], cy = src[c * 2 + 1];
        // cot(theta/2) turns a minimum radius into the tangent length it needs, theta being the
        // angle between the two legs. A right angle needs one radius of leg, a sharper corner more.
        const aX = src[c * 2 - 2] - cx, aY = src[c * 2 - 1] - cy;
        const bX = src[c * 2 + 2] - cx, bY = src[c * 2 + 3] - cy;
        const aLen = Math.hypot(aX, aY) || 1, bLen = Math.hypot(bX, bY) || 1;
        const cosLegs = Math.max(-0.999999, Math.min(0.999999, (aX * bX + aY * bY) / (aLen * bLen)));
        const tangent = Math.sqrt((1 + cosLegs) / (1 - cosLegs));
        let r = Math.min(radiusPx * tangent, 0.4 * (cum[c] - cum[prev]), 0.4 * (cum[next] - cum[c]));
        if (r < 0.05) continue;
        let at = -1;
        for (let i = 0; i < out.length; i += 2) {
            if (!consumed[i] && Math.abs(out[i] - cx) < 1e-6 && Math.abs(out[i + 1] - cy) < 1e-6) {
                at = i;
                break;
            }
        }
        if (at <= 0 || at >= out.length - 2) continue;
        const back = walkAlong(out, at, -2, r, lastFwd);
        const fwd = walkAlong(out, at, 2, r, null);
        r = Math.min(r, back.got, fwd.got);
        if (r < 0.05) continue;
        const arc = arcFillet(back.x, back.y, fwd.x, fwd.y, cx, cy);
        for (let i = back.idx + 2; i < fwd.idx; i += 2) consumed[i] = 1;
        arcs.set(back.idx + 2, arc);
        lastFwd = {idx: fwd.idx, x: fwd.x, y: fwd.y};
    }
    if (!arcs.size) return out;
    const done: Polyline = [];
    for (let i = 0; i < out.length; i += 2) {
        const arc = arcs.get(i);
        if (arc) for (let k = 0; k < arc.length; k++) done.push(arc[k]);
        if (!consumed[i]) done.push(out[i], out[i + 1]);
    }
    return done;
}

/**
 * `step` is 2 forward or -2 back; `got` falls short of `dist` only at the line's end. `spliced`
 * is a fillet's end point that stands in for the vertex before `spliced.idx`, the way it would
 * once the fillet is in the array: a walk back from that vertex heads for it, not the original.
 */
function walkAlong(p: Polyline, at: number, step: number, dist: number, spliced: {idx: number; x: number; y: number} | null): {x: number; y: number; idx: number; got: number} {
    let acc = 0, i = at;
    for (;;) {
        const j = i + step;
        if (j < 0 || j + 1 >= p.length) return {x: p[i], y: p[i + 1], idx: i, got: acc};
        const stand = spliced !== null && step < 0 && i === spliced.idx;
        const jx = stand ? spliced.x : p[j], jy = stand ? spliced.y : p[j + 1];
        const seg = Math.hypot(jx - p[i], jy - p[i + 1]);
        if (acc + seg >= dist) {
            const t = seg > 1e-12 ? (dist - acc) / seg : 0;
            return {x: p[i] + (jx - p[i]) * t, y: p[i + 1] + (jy - p[i + 1]) * t, idx: j, got: dist};
        }
        acc += seg;
        i = j;
    }
}

/** Cosine of the turn: 1 straight, -1 folded back. */
function bendAt(p: Polyline, k: number): number {
    const ax = p[k * 2] - p[k * 2 - 2], ay = p[k * 2 + 1] - p[k * 2 - 1];
    const bx = p[k * 2 + 2] - p[k * 2], by = p[k * 2 + 3] - p[k * 2 + 1];
    return (ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1));
}

export interface Bounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

export function polylineBounds(p: Polyline): Bounds {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < p.length; i += 2) {
        if (p[i] < minX) minX = p[i];
        if (p[i] > maxX) maxX = p[i];
        if (p[i + 1] < minY) minY = p[i + 1];
        if (p[i + 1] > maxY) maxY = p[i + 1];
    }
    return {minX, minY, maxX, maxY};
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
    return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
