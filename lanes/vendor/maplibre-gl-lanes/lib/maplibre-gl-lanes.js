var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: !0, configurable: !0, writable: !0, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key != "symbol" ? key + "" : key, value);

// src/core/graph.ts
var ONEWAY_VALUES = /* @__PURE__ */ new Set(["yes", "true", "1", "-1", !0, 1, -1]);
function lngLatToMercator(lng, lat) {
  let x = (lng + 180) / 360, s = Math.sin(lat * Math.PI / 180), y = 0.5 - 0.25 * Math.log((1 + s) / (1 - s)) / Math.PI;
  return [x, y];
}
function mercatorToLngLat(x, y) {
  let lng = x * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI;
  return [lng, lat];
}
function buildLineGraph(features, opts = {}) {
  let routeProp = opts.routeProperty ?? "route", colorProp = opts.colorProperty ?? "color", nameProp = opts.nameProperty ?? "name", snap = opts.snapDegrees ?? 1e-7, onewayProp = opts.onewayProperty, pathProp = opts.pathProperty, uniform = onewayProp && !(opts.uniformProperties ?? []).includes(onewayProp) ? [...opts.uniformProperties ?? [], onewayProp] : opts.uniformProperties ?? [], routes = /* @__PURE__ */ new Map(), vertexPos = /* @__PURE__ */ new Map(), elem = /* @__PURE__ */ new Map(), adjacency = /* @__PURE__ */ new Map(), keyOf2 = (lng, lat) => {
    let kx = Math.round(lng / snap), ky = Math.round(lat / snap);
    return `${kx},${ky}`;
  };
  for (let f of features) {
    if (!f.geometry) continue;
    let props = f.properties ?? {}, rid = props[routeProp];
    if (rid == null) continue;
    let routeId = String(rid);
    if (!routes.has(routeId)) {
      let override = opts.routes?.[routeId] ?? {};
      routes.set(routeId, {
        id: routeId,
        color: override.color ?? props[colorProp] ?? "#888888",
        name: override.name ?? props[nameProp] ?? void 0,
        dash: override.dash,
        dashColor: override.dashColor,
        dashCap: override.dashCap,
        casing: override.casing
      });
    }
    let lines = f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [], uniformProps = uniform.length ? Object.fromEntries(uniform.map((k) => [k, props[k]])) : null, pathValue = pathProp ? Number(props[pathProp]) : NaN, pathId = Number.isFinite(pathValue) ? pathValue : null;
    for (let line of lines) {
      let prevKey = null;
      for (let c of line) {
        let k = keyOf2(c[0], c[1]);
        if (vertexPos.has(k) || vertexPos.set(k, lngLatToMercator(c[0], c[1])), prevKey !== null && prevKey !== k) {
          let forward = prevKey < k, ek = forward ? `${prevKey}|${k}` : `${k}|${prevKey}`, e = elem.get(ek);
          if (!e) {
            e = { u: forward ? prevKey : k, v: forward ? k : prevKey, routes: /* @__PURE__ */ new Map(), props: uniformProps, sig: null, paths: pathId === null ? null : /* @__PURE__ */ new Map() }, elem.set(ek, e);
            for (let vk of [prevKey, k]) {
              let s = adjacency.get(vk);
              s || adjacency.set(vk, s = /* @__PURE__ */ new Set()), s.add(ek);
            }
          }
          let dir = forward ? 1 : -1, prev = e.routes.get(routeId);
          if (e.routes.set(routeId, prev === void 0 || prev === dir ? dir : 0), pathId !== null && e.paths) {
            let set = e.paths.get(routeId);
            set || e.paths.set(routeId, set = /* @__PURE__ */ new Set()), set.add(pathId);
          }
        }
        prevKey = k;
      }
    }
  }
  let sigOf = (e) => {
    if (e.sig === null) {
      let routeSig = [...e.routes.keys()].sort().join("\0");
      e.sig = routeSig + "" + (e.props ? JSON.stringify(uniform.map((k) => e.props[k] ?? null)) : "");
    }
    return e.sig;
  }, junction = /* @__PURE__ */ new Map(), isJunction = (vk) => {
    let is = junction.get(vk);
    if (is === void 0) {
      let inc = adjacency.get(vk);
      if (inc.size !== 2)
        is = !0;
      else {
        let [k1, k2] = inc;
        is = sigOf(elem.get(k1)) !== sigOf(elem.get(k2));
      }
      junction.set(vk, is);
    }
    return is;
  }, nodeIndex = /* @__PURE__ */ new Map(), nodes = [], nodeFor = (vk) => {
    let id = nodeIndex.get(vk);
    if (id === void 0) {
      let [x, y] = vertexPos.get(vk);
      id = nodes.length, nodeIndex.set(vk, id), nodes.push({ id, x, y, ports: [], transitions: [] });
    }
    return id;
  }, edges = [], visited = /* @__PURE__ */ new Set(), walk = (startVk, firstEk) => {
    let coordsKeys = [startVk], elemKeys = [], vk = startVk, ek = firstEk;
    for (; ; ) {
      visited.add(ek), elemKeys.push(ek);
      let e = elem.get(ek), next = e.u === vk ? e.v : e.u;
      if (coordsKeys.push(next), vk = next, isJunction(vk) || vk === startVk) break;
      let inc = [...adjacency.get(vk)], nk = inc[0] === ek ? inc[1] : inc[0];
      if (visited.has(nk)) break;
      ek = nk;
    }
    let first = elem.get(elemKeys[0]), a = nodeFor(coordsKeys[0]), b = nodeFor(coordsKeys[coordsKeys.length - 1]), coords = [];
    for (let k of coordsKeys) {
      let p = vertexPos.get(k);
      coords.push(p[0], p[1]);
    }
    let id = edges.length, direction = /* @__PURE__ */ new Map();
    for (let [r, d] of first.routes) {
      let walkForward = first.u === coordsKeys[0];
      direction.set(r, d === 0 ? 0 : walkForward ? d : -d);
    }
    let edge = { id, a, b, coords, routes: [...first.routes.keys()].sort(), direction, order: [] };
    if (first.paths) {
      let paths = /* @__PURE__ */ new Map();
      for (let [r, set] of first.paths) paths.set(r, [...set].sort((x, y) => x - y));
      paths.size && (edge.paths = paths);
    }
    if (first.props)
      if (onewayProp && ONEWAY_VALUES.has(first.props[onewayProp]) && (edge.oneway = !0), onewayProp && !opts.uniformProperties?.includes(onewayProp)) {
        let { [onewayProp]: _, ...rest } = first.props;
        Object.keys(rest).length && (edge.properties = rest);
      } else
        edge.properties = first.props;
    edges.push(edge), nodes[a].ports.push({ edge: id, end: "a" }), nodes[b].ports.push({ edge: id, end: "b" });
  };
  for (let vk of adjacency.keys())
    if (isJunction(vk))
      for (let ek of adjacency.get(vk))
        visited.has(ek) || walk(vk, ek);
  for (let ek of elem.keys())
    visited.has(ek) || walk(elem.get(ek).u, ek);
  let chains = deriveChains(nodes, edges, routes);
  return { nodes, edges, routes, chains };
}
function deriveChains(nodes, edges, routes) {
  for (let n of nodes) n.transitions = [];
  let chains = /* @__PURE__ */ new Map(), portIndex = (node, edge, end) => node.ports.findIndex((p) => p.edge === edge && p.end === end), outDir = (edge, end) => {
    let c = edges[edge].coords, dx, dy;
    if (end === "a")
      dx = c[2] - c[0], dy = c[3] - c[1];
    else {
      let n = c.length;
      dx = c[n - 4] - c[n - 2], dy = c[n - 3] - c[n - 1];
    }
    let l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  }, flowAt = (rid, edge, end) => {
    let e = edges[edge];
    if (!e.oneway) return 0;
    let d = e.direction.get(rid) ?? 0;
    return d ? end === "b" == d > 0 ? 1 : -1 : 0;
  }, clash = (a, b) => a !== 0 && a === b;
  for (let rid of routes.keys()) {
    let routeEdges = edges.filter((e) => e.routes.includes(rid));
    if (!routeEdges.length) {
      chains.set(rid, []);
      continue;
    }
    let unused = new Set(routeEdges.map((e) => e.id)), degree = /* @__PURE__ */ new Map();
    for (let e of routeEdges)
      degree.set(e.a, (degree.get(e.a) ?? 0) + 1), degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
    let out = [], chainEndPorts = [];
    for (; unused.size; ) {
      let startEdge = null, startNode = -1;
      for (let id of unused) {
        let e = edges[id];
        if (degree.get(e.a) % 2 === 1 && (startEdge === null || startNode !== e.a && startNode !== e.b)) {
          startEdge = e, startNode = e.a;
          break;
        }
        if (degree.get(e.b) % 2 === 1) {
          startEdge = e, startNode = e.b;
          break;
        }
      }
      if (!startEdge) {
        let id = Math.min(...unused);
        startEdge = edges[id], startNode = startEdge.a;
      }
      let steps = [], node = startNode, arriving = null, nextEdge = startEdge;
      for (; nextEdge; ) {
        let forward = nextEdge.a === node;
        steps.push({ edge: nextEdge.id, forward }), unused.delete(nextEdge.id);
        let far = forward ? nextEdge.b : nextEdge.a, farEnd = forward ? "b" : "a", d = outDir(nextEdge.id, farEnd);
        arriving = [-d[0], -d[1]], node = far;
        let best = null, bestDot = -1 / 0, arrFlow = flowAt(rid, nextEdge.id, farEnd), arrEdge = nextEdge.id, hasAgreeing = arrFlow !== 0 && nodes[node].ports.some((p) => p.edge !== arrEdge && edges[p.edge].routes.includes(rid) && flowAt(rid, p.edge, p.end) === -arrFlow);
        for (let p of nodes[node].ports) {
          if (!unused.has(p.edge) || hasAgreeing && clash(arrFlow, flowAt(rid, p.edge, p.end))) continue;
          let o = outDir(p.edge, p.end), dot = o[0] * arriving[0] + o[1] * arriving[1];
          (dot > bestDot + 1e-9 || Math.abs(dot - bestDot) <= 1e-9 && best && p.edge < best.id) && (bestDot = dot, best = edges[p.edge]);
        }
        nextEdge = best;
      }
      let first = steps[0], last = steps[steps.length - 1], firstNode = first.forward ? edges[first.edge].a : edges[first.edge].b, lastNode = last.forward ? edges[last.edge].b : edges[last.edge].a, closed = steps.length > 1 && firstNode === lastNode, chain = { steps, closed };
      out.push(chain);
      let stepEnd = (s) => ({ node: s.forward ? edges[s.edge].b : edges[s.edge].a, end: s.forward ? "b" : "a" }), stepStart = (s) => ({ node: s.forward ? edges[s.edge].a : edges[s.edge].b, end: s.forward ? "a" : "b" }), pairs = steps.length - (closed ? 0 : 1);
      for (let i = 0; i < pairs; i++) {
        let s = steps[i], t = steps[(i + 1) % steps.length], n = nodes[stepEnd(s).node];
        n.transitions.push({ route: rid, from: portIndex(n, s.edge, stepEnd(s).end), to: portIndex(n, t.edge, stepStart(t).end) });
      }
      closed || (chainEndPorts.push({ node: firstNode, port: portIndex(nodes[firstNode], first.edge, stepStart(first).end), chain, end: "start" }), chainEndPorts.push({ node: lastNode, port: portIndex(nodes[lastNode], last.edge, stepEnd(last).end), chain, end: "end" }));
    }
    let seen = /* @__PURE__ */ new Set();
    for (let ce of chainEndPorts) {
      let n = nodes[ce.node], own = n.ports[ce.port], arriveDir = outDir(own.edge, own.end).map((v) => -v), best = -1, bestDot = -1 / 0;
      if (n.ports.forEach((p, i) => {
        if (i === ce.port || !edges[p.edge].routes.includes(rid)) return;
        let o = outDir(p.edge, p.end), dot = o[0] * arriveDir[0] + o[1] * arriveDir[1];
        clash(flowAt(rid, own.edge, own.end), flowAt(rid, p.edge, p.end)) && (dot -= 4), dot > bestDot && (bestDot = dot, best = i);
      }), best < 0) continue;
      let key = `${ce.node}:${Math.min(ce.port, best)}:${Math.max(ce.port, best)}`;
      seen.has(key) || (seen.add(key), n.transitions.push({ route: rid, from: ce.port, to: best }), ce.end === "start" ? ce.chain.mergeStart = n.ports[best].edge : ce.chain.mergeEnd = n.ports[best].edge);
    }
    chains.set(rid, out);
  }
  return chains;
}
function filterGraph(g, visible) {
  let keepEdge = /* @__PURE__ */ new Map(), edges = [], used = /* @__PURE__ */ new Set();
  for (let e of g.edges) {
    let routes2 = e.routes.filter(visible);
    if (!routes2.length) continue;
    keepEdge.set(e.id, edges.length);
    let order = e.order.length === e.routes.length ? e.order.filter((r) => routes2.includes(r)) : [];
    edges.push({ ...e, id: edges.length, routes: routes2, order, baseline: void 0, direction: new Map([...e.direction].filter(([r]) => visible(r))) }), used.add(e.a), used.add(e.b);
  }
  let nodeId = /* @__PURE__ */ new Map(), nodes = [];
  for (let n of g.nodes) {
    if (!used.has(n.id)) continue;
    let ports = n.ports.filter((p) => keepEdge.has(p.edge)).map((p) => ({ edge: keepEdge.get(p.edge), end: p.end }));
    ports.length && (nodeId.set(n.id, nodes.length), nodes.push({ ...n, id: nodes.length, transitions: [], ports }));
  }
  for (let e of edges)
    e.a = nodeId.get(e.a), e.b = nodeId.get(e.b);
  let routes = new Map([...g.routes].filter(([r]) => visible(r))), chains = deriveChains(nodes, edges, routes);
  return { nodes, edges, routes, chains };
}

// src/core/geometry.ts
function polylineLength(p) {
  let len = 0;
  for (let i = 2; i < p.length; i += 2)
    len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return len;
}
function reversed(p) {
  let out = new Array(p.length);
  for (let i = 0, j = p.length - 2; i < p.length; i += 2, j -= 2)
    out[i] = p[j], out[i + 1] = p[j + 1];
  return out;
}
function startDirection(p) {
  for (let i = 2; i < p.length; i += 2) {
    let dx = p[i] - p[0], dy = p[i + 1] - p[1], l = Math.hypot(dx, dy);
    if (l > 0) return [dx / l, dy / l];
  }
  return [0, 0];
}
function endDirection(p) {
  let n = p.length;
  for (let i = n - 4; i >= 0; i -= 2) {
    let dx = p[n - 2] - p[i], dy = p[n - 1] - p[i + 1], l = Math.hypot(dx, dy);
    if (l > 0) return [dx / l, dy / l];
  }
  return [0, 0];
}
function startDirectionOver(p, window) {
  let at = pointAlong(p, window), dx = at[0] - p[0], dy = at[1] - p[1], l = Math.hypot(dx, dy);
  return l > 0 ? [dx / l, dy / l] : startDirection(p);
}
function endDirectionOver(p, window) {
  let n = p.length, at = pointAlong(reversed(p), window), dx = p[n - 2] - at[0], dy = p[n - 1] - at[1], l = Math.hypot(dx, dy);
  return l > 0 ? [dx / l, dy / l] : endDirection(p);
}
function pointAlong(p, dist) {
  let acc = 0;
  for (let i = 2; i < p.length; i += 2) {
    let seg = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    if (acc + seg >= dist) {
      let t = seg > 0 ? (dist - acc) / seg : 0;
      return [p[i - 2] + (p[i] - p[i - 2]) * t, p[i - 1] + (p[i + 1] - p[i - 1]) * t];
    }
    acc += seg;
  }
  return [p[p.length - 2], p[p.length - 1]];
}
function trimPolyline(p, fromStart, fromEnd, keepFraction = 0.2) {
  let n = p.length / 2, seg = new Float64Array(Math.max(0, n - 1)), total = 0;
  for (let i = 0; i < n - 1; i++)
    seg[i] = Math.hypot(p[i * 2 + 2] - p[i * 2], p[i * 2 + 3] - p[i * 2 + 1]), total += seg[i];
  if (total <= 0) return p.slice();
  let maxCut = total * (1 - keepFraction);
  if (fromStart + fromEnd > maxCut) {
    let s = maxCut / (fromStart + fromEnd);
    fromStart *= s, fromEnd *= s;
  }
  let startPt = pointAlongSegments(p, seg, fromStart), endPt = pointAlongSegments(p, seg, total - fromEnd), out = [startPt.x, startPt.y], acc = 0;
  for (let i = 0; i < n - 1; i++)
    acc += seg[i], acc > fromStart && acc < total - fromEnd && out.push(p[i * 2 + 2], p[i * 2 + 3]);
  return out.push(endPt.x, endPt.y), out;
}
function pointAlongSegments(p, seg, dist) {
  if (dist <= 0) return { x: p[0], y: p[1] };
  let acc = 0;
  for (let i = 0; i < seg.length; i++) {
    let s = seg[i];
    if (acc + s >= dist) {
      let t = s > 0 ? (dist - acc) / s : 0;
      return { x: p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t, y: p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t };
    }
    acc += s;
  }
  return { x: p[p.length - 2], y: p[p.length - 1] };
}
function simplify(p, tolerance) {
  let n = p.length / 2;
  if (n <= 2 || tolerance <= 0) return p.slice();
  let keep = new Uint8Array(n);
  keep[0] = 1, keep[n - 1] = 1;
  let tol2 = tolerance * tolerance, stack = [0, n - 1];
  for (; stack.length; ) {
    let last = stack.pop(), first = stack.pop(), maxD = 0, idx = -1, ax = p[first * 2], ay = p[first * 2 + 1], bx = p[last * 2], by = p[last * 2 + 1];
    for (let i = first + 1; i < last; i++) {
      let d = segmentDistanceSq(p[i * 2], p[i * 2 + 1], ax, ay, bx, by);
      d > maxD && (maxD = d, idx = i);
    }
    maxD > tol2 && idx > 0 && (keep[idx] = 1, stack.push(first, idx, idx, last));
  }
  let out = [];
  for (let i = 0; i < n; i++) keep[i] && out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}
function simplifyRank(p) {
  let n = p.length / 2, rank = new Float64Array(n);
  if (n === 0 || (rank[0] = 1 / 0, rank[n - 1] = 1 / 0, n <= 2)) return rank;
  let stack = [0, n - 1], cap = [1 / 0];
  for (; stack.length; ) {
    let last = stack.pop(), first = stack.pop(), above = cap.pop(), maxD = 0, idx = -1, ax = p[first * 2], ay = p[first * 2 + 1], bx = p[last * 2], by = p[last * 2 + 1];
    for (let i = first + 1; i < last; i++) {
      let d = segmentDistanceSq(p[i * 2], p[i * 2 + 1], ax, ay, bx, by);
      d > maxD && (maxD = d, idx = i);
    }
    if (maxD > 0 && idx > 0) {
      let r = maxD < above ? maxD : above;
      rank[idx] = r, stack.push(first, idx, idx, last), cap.push(r, r);
    }
  }
  return rank;
}
function simplifyRanked(p, rank, tolerance) {
  let n = p.length / 2;
  if (n <= 2 || tolerance <= 0) return p.slice();
  let tol2 = tolerance * tolerance, out = [];
  for (let i = 0; i < n; i++) rank[i] > tol2 && out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}
function segmentDistanceSq(px, py, ax, ay, bx, by) {
  let dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  if (l2 > 0) {
    let t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
    dx = ax + dx * t, dy = ay + dy * t;
  } else
    dx = ax, dy = ay;
  return (px - dx) * (px - dx) + (py - dy) * (py - dy);
}
function dedupe(p, eps = 1e-9) {
  let out = [];
  for (let i = 0; i < p.length; i += 2) {
    let n = out.length;
    n >= 2 && Math.abs(out[n - 2] - p[i]) < eps && Math.abs(out[n - 1] - p[i + 1]) < eps || out.push(p[i], p[i + 1]);
  }
  return out;
}
var LOOP_WINDOW_OFFSETS = 12, INSIDE_MITER_LIMIT = 8;
function offsetPolyline(p, d, arcStepRad = Math.PI / 9) {
  return offsetPolylineAnchored(p, d, arcStepRad).points;
}
function offsetPolylineAnchored(p, d, arcStepRad = Math.PI / 9) {
  let src = dedupe(p), n = src.length / 2;
  if (n < 2 || d === 0) return { points: src.slice(), anchors: src.slice() };
  let segs = new Float64Array((n - 1) * 4);
  for (let i = 0; i < n - 1; i++) {
    let ax = src[i * 2], ay = src[i * 2 + 1], bx = src[i * 2 + 2], by = src[i * 2 + 3], dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy), nx = dy / l, ny = -dx / l;
    segs[i * 4] = ax + nx * d, segs[i * 4 + 1] = ay + ny * d, segs[i * 4 + 2] = bx + nx * d, segs[i * 4 + 3] = by + ny * d;
  }
  let out = [segs[0], segs[1]], anchors = [src[0], src[1]];
  for (let i = 1; i < n - 1; i++) {
    let o0 = (i - 1) * 4, o1 = i * 4, s0x = segs[o0], s0y = segs[o0 + 1], s0X = segs[o0 + 2], s0Y = segs[o0 + 3], s1x = segs[o1], s1y = segs[o1 + 1], s1X = segs[o1 + 2], s1Y = segs[o1 + 3], vx = src[i * 2], vy = src[i * 2 + 1], cross = (s0X - s0x) * (s1Y - s1y) - (s0Y - s0y) * (s1X - s1x), dot = (s0X - s0x) * (s1X - s1x) + (s0Y - s0y) * (s1Y - s1y), outside = d > 0 == cross > 0;
    if (Math.abs(cross) < 1e-9 * Math.max(1, Math.abs(dot))) {
      out.push(s1x, s1y), anchors.push(vx, vy);
      continue;
    }
    if (!outside) {
      let ix = intersectLines(s0x, s0y, s0X, s0Y, s1x, s1y, s1X, s1Y);
      ix && Math.hypot(ix[0] - vx, ix[1] - vy) <= INSIDE_MITER_LIMIT * Math.abs(d) ? (out.push(ix[0], ix[1]), anchors.push(vx, vy)) : (out.push(s0X, s0Y, s1x, s1y), anchors.push(vx, vy, vx, vy));
      continue;
    }
    let a0 = Math.atan2(s0Y - vy, s0X - vx), da = Math.atan2(s1y - vy, s1x - vx) - a0;
    for (; da > Math.PI; ) da -= 2 * Math.PI;
    for (; da < -Math.PI; ) da += 2 * Math.PI;
    let steps = Math.max(1, Math.ceil(Math.abs(da) / arcStepRad)), r = Math.abs(d);
    out.push(s0X, s0Y), anchors.push(vx, vy);
    for (let k = 1; k < steps; k++) {
      let a = a0 + da * k / steps;
      out.push(vx + Math.cos(a) * r, vy + Math.sin(a) * r), anchors.push(vx, vy);
    }
    out.push(s1x, s1y), anchors.push(vx, vy);
  }
  out.push(segs[segs.length - 2], segs[segs.length - 1]), anchors.push(src[src.length - 2], src[src.length - 1]);
  let open = removeLoopsAnchored(out, anchors, Math.abs(d) * LOOP_WINDOW_OFFSETS);
  return dropEndHook(open, src[2] - src[0], src[3] - src[1], 0, 2 * Math.abs(d)), dropEndHook(open, src[src.length - 2] - src[src.length - 4], src[src.length - 1] - src[src.length - 3], 1, 2 * Math.abs(d)), open;
}
function dropEndHook(line, dx, dy, end, reach) {
  let { points, anchors } = line, e = end ? points.length - 2 : 0, step = end ? -2 : 2, hook = 0;
  for (let v = e + step; v >= 0 && v < points.length; v += step) {
    let ex = points[e] - points[v], ey = points[e + 1] - points[v + 1];
    if (Math.hypot(ex, ey) > reach || (end ? 1 : -1) * (ex * dx + ey * dy) > 0) break;
    hook++;
  }
  if (hook = Math.min(hook, points.length / 2 - 2), hook <= 0) return;
  let from = end ? e - 2 * hook : 2;
  points.splice(from, 2 * hook), anchors.splice(from, 2 * hook);
}
function offsetPolylineSlidingAnchored(p, d0, d1, stepPx = 4, via = []) {
  let src = dedupe(p), n = src.length / 2;
  if (n < 2) return { points: src.slice(), anchors: src.slice() };
  let dense = [src[0], src[1]];
  for (let i = 1; i < n; i++) {
    let ax = src[i * 2 - 2], ay = src[i * 2 - 1], bx = src[i * 2], by = src[i * 2 + 1], l = Math.hypot(bx - ax, by - ay), k = Math.max(1, Math.ceil(l / stepPx));
    for (let j = 1; j <= k; j++) dense.push(ax + (bx - ax) * j / k, ay + (by - ay) * j / k);
  }
  let m = dense.length / 2, total = polylineLength(dense), out = new Array(dense.length), s = 0;
  for (let i = 0; i < m; i++) {
    let x = dense[i * 2], y = dense[i * 2 + 1];
    i > 0 && (s += Math.hypot(x - dense[i * 2 - 2], y - dense[i * 2 - 1]));
    let d = d0;
    if (total > 0) {
      let s0 = 0, o0 = d0, s1 = total, o1 = d1;
      for (let k = 0; k < via.length; k += 2) {
        let at = via[k] * total;
        if (at <= s)
          s0 = at, o0 = via[k + 1];
        else {
          s1 = at, o1 = via[k + 1];
          break;
        }
      }
      d = s1 > s0 ? o0 + (o1 - o0) * (s - s0) / (s1 - s0) : o1;
    }
    let t0x = 0, t0y = 0, t1x = 0, t1y = 0;
    if (i > 0) {
      t0x = x - dense[i * 2 - 2], t0y = y - dense[i * 2 - 1];
      let l = Math.hypot(t0x, t0y) || 1;
      t0x /= l, t0y /= l;
    }
    if (i < m - 1) {
      t1x = dense[i * 2 + 2] - x, t1y = dense[i * 2 + 3] - y;
      let l = Math.hypot(t1x, t1y) || 1;
      t1x /= l, t1y /= l;
    }
    i === 0 && ([t0x, t0y] = [t1x, t1y]), i === m - 1 && ([t1x, t1y] = [t0x, t0y]);
    let n0x = t0y, n0y = -t0x, n1x = t1y, n1y = -t1x, mx = n0x + n1x, my = n0y + n1y, ml = Math.hypot(mx, my);
    if (ml < 1e-9)
      mx = n0x, my = n0y;
    else {
      let cosHalf = Math.min(1, Math.max(0.5, ml / 2));
      mx = mx / ml / cosHalf, my = my / ml / cosHalf;
    }
    out[i * 2] = x + mx * d, out[i * 2 + 1] = y + my * d;
  }
  let widest = Math.max(Math.abs(d0), Math.abs(d1), 1);
  for (let k = 1; k < via.length; k += 2) widest = Math.max(widest, Math.abs(via[k]));
  return removeLoopsAnchored(out, dense, widest * LOOP_WINDOW_OFFSETS);
}
function selfIntersects(p) {
  let n = p.length / 2;
  for (let i = 0; i + 1 < n; i++)
    for (let j = i + 2; j + 1 < n; j++)
      if (intersectSegments(p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3], p[j * 2], p[j * 2 + 1], p[j * 2 + 2], p[j * 2 + 3])) return !0;
  return !1;
}
function intersectLines(ax, ay, bx, by, cx, cy, dx, dy) {
  let r = [bx - ax, by - ay], s = [dx - cx, dy - cy], denom = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(denom) < 1e-12) return null;
  let t = ((cx - ax) * s[1] - (cy - ay) * s[0]) / denom;
  return [ax + r[0] * t, ay + r[1] * t];
}
function intersectSegments(ax, ay, bx, by, cx, cy, dx, dy) {
  let rX = bx - ax, rY = by - ay, sX = dx - cx, sY = dy - cy, denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-12) return null;
  let qpX = cx - ax, qpY = cy - ay, t = (qpX * sY - qpY * sX) / denom, u = (qpX * rY - qpY * rX) / denom;
  return t <= 0 || t >= 1 || u <= 0 || u >= 1 ? null : { x: ax + rX * t, y: ay + rY * t, t, u };
}
var OWN_LOOP_AREA_SHARE = 0.1;
function removeLoopsAnchored(p, anchors, window) {
  let pts = p, anc = anchors, along = new Array(p.length / 2);
  along[0] = 0;
  for (let k = 1; k < along.length; k++)
    along[k] = along[k - 1] + Math.hypot(p[k * 2] - p[k * 2 - 2], p[k * 2 + 1] - p[k * 2 - 1]);
  let guard = 0;
  for (; !(guard++ > 1e3); ) {
    let n = pts.length / 2, found = null;
    outer: for (let i = 0; i < n - 1 && !found; i++) {
      let ax = pts[i * 2], ay = pts[i * 2 + 1], bx = pts[i * 2 + 2], by = pts[i * 2 + 3], minX = ax < bx ? ax : bx, maxX = ax < bx ? bx : ax, minY = ay < by ? ay : by, maxY = ay < by ? by : ay;
      for (let j = i + 2; j < n - 1 && !(along[j] - along[i + 1] > window); j++) {
        let cx = pts[j * 2], cy = pts[j * 2 + 1], dx = pts[j * 2 + 2], dy = pts[j * 2 + 3];
        if (cx < minX && dx < minX || cx > maxX && dx > maxX || cy < minY && dy < minY || cy > maxY && dy > maxY) continue;
        let hit = intersectSegments(ax, ay, bx, by, cx, cy, dx, dy);
        if (hit && !ownLoop(pts, anc, i, j, hit)) {
          found = { i, j, x: hit.x, y: hit.y, t: hit.t, u: hit.u };
          break outer;
        }
      }
    }
    if (!found) break;
    let cut = (found.i + 1) * 2, keep = (found.j + 1) * 2;
    pts = pts.slice(0, cut).concat([found.x, found.y], pts.slice(keep));
    let ai = found.i * 2, t = found.t;
    anc = anc.slice(0, cut).concat([anc[ai] + (anc[ai + 2] - anc[ai]) * t, anc[ai + 1] + (anc[ai + 3] - anc[ai + 1]) * t], anc.slice(keep));
    let alongCut = along[found.i] + (along[found.i + 1] - along[found.i]) * t;
    along = along.slice(0, found.i + 1).concat([alongCut], along.slice(found.j + 1));
  }
  return { points: pts, anchors: anc };
}
function ownLoop(pts, anc, i, j, hit) {
  let ring = (x0, y0, xs, k0, k1, x1, y1) => {
    let a = 0, px = x0, py = y0;
    for (let k = k0; k <= k1; k++) {
      let x = xs[k * 2], y = xs[k * 2 + 1];
      a += px * y - x * py, px = x, py = y;
    }
    return a + px * y1 - x1 * py + x1 * y0 - x0 * y1;
  }, offset = ring(hit.x, hit.y, pts, i + 1, j, hit.x, hit.y), ground = ring(
    anc[i * 2] + (anc[i * 2 + 2] - anc[i * 2]) * hit.t,
    anc[i * 2 + 1] + (anc[i * 2 + 3] - anc[i * 2 + 1]) * hit.t,
    anc,
    i + 1,
    j,
    anc[j * 2] + (anc[j * 2 + 2] - anc[j * 2]) * hit.u,
    anc[j * 2 + 1] + (anc[j * 2 + 3] - anc[j * 2 + 1]) * hit.u
  );
  return offset * ground > 0 && Math.abs(ground) >= OWN_LOOP_AREA_SHARE * Math.abs(offset);
}
function sampleCubicBezier(p0, p1, p2, p3, n) {
  let out = [];
  for (let i = 0; i <= n; i++) {
    let t = i / n, mt = 1 - t, a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    out.push(a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]);
  }
  return out;
}
function connectorCurve(P, tp, Q, tq, samples, handleScale = 1) {
  let K = 0.5523 * handleScale, chord = Math.hypot(Q[0] - P[0], Q[1] - P[1]), h = K * chord, I = intersectLines(P[0], P[1], P[0] + tp[0], P[1] + tp[1], Q[0], Q[1], Q[0] + tq[0], Q[1] + tq[1]);
  if (I) {
    let t = (I[0] - P[0]) * tp[0] + (I[1] - P[1]) * tp[1], u = (I[0] - Q[0]) * tq[0] + (I[1] - Q[1]) * tq[1];
    if (t > 0 && u > 0) {
      let delta = (Math.hypot(I[0] - P[0], I[1] - P[1]) + Math.hypot(I[0] - Q[0], I[1] - Q[1])) / 2;
      h = K * Math.min(delta, chord * 1.5);
    }
  }
  let c1 = [P[0] + tp[0] * h, P[1] + tp[1] * h], c2 = [Q[0] + tq[0] * h, Q[1] + tq[1] * h];
  return sampleCubicBezier(P, c1, c2, Q, samples);
}
function ccwAngle(a, b) {
  let d = -(Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0]));
  for (; d < 0; ) d += 2 * Math.PI;
  for (; d >= 2 * Math.PI; ) d -= 2 * Math.PI;
  return d;
}
function arcFillet(sx, sy, ex, ey, cx, cy, stepRad = Math.PI / 12) {
  let ux = sx - cx, uy = sy - cy, vx = ex - cx, vy = ey - cy, lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
  if (lu < 1e-6 || lv < 1e-6) return [sx, sy, ex, ey];
  let r = (lu + lv) / 2, cosLegs = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / (lu * lv))), half = Math.sqrt(Math.max(1e-9, (1 + cosLegs) / 2)), bx = ux / lu + vx / lv, by = uy / lu + vy / lv, bl = Math.hypot(bx, by);
  if (bl < 1e-9) return [sx, sy, ex, ey];
  bx /= bl, by /= bl;
  let ox = cx + bx * r / half, oy = cy + by * r / half, R = Math.hypot(sx - ox, sy - oy), a0 = Math.atan2(sy - oy, sx - ox), da = Math.atan2(ey - oy, ex - ox) - a0;
  for (; da > Math.PI; ) da -= 2 * Math.PI;
  for (; da <= -Math.PI; ) da += 2 * Math.PI;
  let fine = Math.max(stepRad, Math.sqrt(0.4 / Math.max(R, 0.02))), steps = Math.max(4, Math.min(32, Math.ceil(Math.abs(da) / fine))), out = [sx, sy];
  for (let i = 1; i < steps; i++) {
    let a = a0 + da * i / steps;
    out.push(ox + Math.cos(a) * R, oy + Math.sin(a) * R);
  }
  return out.push(ex, ey), out;
}
function roundBends(p, deviationPx, minBendDeg = 3, cornerBendDeg = 180, cornerPx = 0, minRadiusPx = 0) {
  let n = p.length / 2;
  if (n < 3) return p.slice();
  if (cornerBendDeg < 180) {
    let cosCorner = Math.cos(cornerBendDeg * Math.PI / 180), corners = null;
    for (let i = 1; i < n - 1; i++) bendAt(p, i) < cosCorner && (corners ?? (corners = [])).push(i);
    if (corners) {
      let out2 = [], from = 0;
      for (let c of [...corners, n - 1]) {
        let run = roundBends(p.slice(from * 2, (c + 1) * 2), deviationPx, minBendDeg);
        for (let k = out2.length ? 2 : 0; k < run.length; k += 2) out2.push(run[k], run[k + 1]);
        from = c;
      }
      return cornerPx > 0 ? roundCorners(out2, p, corners, cornerPx) : out2;
    }
  }
  let cosMin = Math.cos(minBendDeg * Math.PI / 180), bends = [], reach = [];
  for (let i = 1; i < n - 1; i++) {
    let c = bendAt(p, i);
    if (c >= cosMin) continue;
    bends.push(i);
    let deviationReach = 4 * deviationPx / Math.sqrt(Math.max(0, 1 - c * c)), radiusReach = minRadiusPx * Math.sqrt(Math.max(0, 1 - c) / (1 + c));
    reach.push(Math.max(deviationReach, radiusReach));
  }
  if (!bends.length) return p.slice();
  let cum = new Float64Array(n);
  for (let i = 1; i < n; i++)
    cum[i] = cum[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
  let out = [p[0], p[1]], done = 0;
  for (let bi = 0; bi < bends.length; bi++) {
    let c = bends[bi], prev = bi > 0 ? bends[bi - 1] : 0, next = bi + 1 < bends.length ? bends[bi + 1] : n - 1, cx = p[c * 2], cy = p[c * 2 + 1], ax = p[c * 2 - 2] - cx, ay = p[c * 2 - 1] - cy, la = Math.hypot(ax, ay), bx = p[c * 2 + 2] - cx, by = p[c * 2 + 3] - cy, lb = Math.hypot(bx, by), r = Math.min(reach[bi], 0.4 * (cum[c] - cum[prev]), 0.4 * (cum[next] - cum[c]), la, lb);
    for (let i = done + 1; i < c; i++) out.push(p[i * 2], p[i * 2 + 1]);
    if (done = c, r < 0.05) {
      out.push(cx, cy);
      continue;
    }
    let sx = cx + ax / la * r, sy = cy + ay / la * r, ex = cx + bx / lb * r, ey = cy + by / lb * r, arc = arcFillet(sx, sy, ex, ey, cx, cy);
    for (let i = 0; i < arc.length; i += 2)
      out.length >= 2 && Math.abs(out[out.length - 2] - arc[i]) < 1e-9 && Math.abs(out[out.length - 1] - arc[i + 1]) < 1e-9 || out.push(arc[i], arc[i + 1]);
    r >= lb && (done = c + 1);
  }
  for (let i = done + 1; i < n; i++) out.push(p[i * 2], p[i * 2 + 1]);
  return out;
}
function roundCorners(out, src, corners, radiusPx) {
  let n = src.length / 2, cum = new Float64Array(n);
  for (let i = 1; i < n; i++)
    cum[i] = cum[i - 1] + Math.hypot(src[i * 2] - src[i * 2 - 2], src[i * 2 + 1] - src[i * 2 - 1]);
  let consumed = new Uint8Array(out.length), arcs = /* @__PURE__ */ new Map(), lastFwd = null;
  for (let ci = 0; ci < corners.length; ci++) {
    let c = corners[ci], prev = ci > 0 ? corners[ci - 1] : 0, next = ci + 1 < corners.length ? corners[ci + 1] : n - 1, cx = src[c * 2], cy = src[c * 2 + 1], aX = src[c * 2 - 2] - cx, aY = src[c * 2 - 1] - cy, bX = src[c * 2 + 2] - cx, bY = src[c * 2 + 3] - cy, aLen = Math.hypot(aX, aY) || 1, bLen = Math.hypot(bX, bY) || 1, cosLegs = Math.max(-0.999999, Math.min(0.999999, (aX * bX + aY * bY) / (aLen * bLen))), tangent = Math.sqrt((1 + cosLegs) / (1 - cosLegs)), r = Math.min(radiusPx * tangent, 0.4 * (cum[c] - cum[prev]), 0.4 * (cum[next] - cum[c]));
    if (r < 0.05) continue;
    let at = -1;
    for (let i = 0; i < out.length; i += 2)
      if (!consumed[i] && Math.abs(out[i] - cx) < 1e-6 && Math.abs(out[i + 1] - cy) < 1e-6) {
        at = i;
        break;
      }
    if (at <= 0 || at >= out.length - 2) continue;
    let back = walkAlong(out, at, -2, r, lastFwd), fwd = walkAlong(out, at, 2, r, null);
    if (r = Math.min(r, back.got, fwd.got), r < 0.05) continue;
    let arc = arcFillet(back.x, back.y, fwd.x, fwd.y, cx, cy);
    for (let i = back.idx + 2; i < fwd.idx; i += 2) consumed[i] = 1;
    arcs.set(back.idx + 2, arc), lastFwd = { idx: fwd.idx, x: fwd.x, y: fwd.y };
  }
  if (!arcs.size) return out;
  let done = [];
  for (let i = 0; i < out.length; i += 2) {
    let arc = arcs.get(i);
    if (arc) for (let k = 0; k < arc.length; k++) done.push(arc[k]);
    consumed[i] || done.push(out[i], out[i + 1]);
  }
  return done;
}
function walkAlong(p, at, step, dist, spliced) {
  let acc = 0, i = at;
  for (; ; ) {
    let j = i + step;
    if (j < 0 || j + 1 >= p.length) return { x: p[i], y: p[i + 1], idx: i, got: acc };
    let stand = spliced !== null && step < 0 && i === spliced.idx, jx = stand ? spliced.x : p[j], jy = stand ? spliced.y : p[j + 1], seg = Math.hypot(jx - p[i], jy - p[i + 1]);
    if (acc + seg >= dist) {
      let t = seg > 1e-12 ? (dist - acc) / seg : 0;
      return { x: p[i] + (jx - p[i]) * t, y: p[i + 1] + (jy - p[i + 1]) * t, idx: j, got: dist };
    }
    acc += seg, i = j;
  }
}
function bendAt(p, k) {
  let ax = p[k * 2] - p[k * 2 - 2], ay = p[k * 2 + 1] - p[k * 2 - 1], bx = p[k * 2 + 2] - p[k * 2], by = p[k * 2 + 3] - p[k * 2 + 1];
  return (ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1));
}
function polylineBounds(p) {
  let minX = 1 / 0, minY = 1 / 0, maxX = -1 / 0, maxY = -1 / 0;
  for (let i = 0; i < p.length; i += 2)
    p[i] < minX && (minX = p[i]), p[i] > maxX && (maxX = p[i]), p[i + 1] < minY && (minY = p[i + 1]), p[i + 1] > maxY && (maxY = p[i + 1]);
  return { minX, minY, maxX, maxY };
}
function boundsIntersect(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

// src/core/order.ts
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    return t = Math.imul(t ^ t >>> 15, t | 1), t ^= t + Math.imul(t ^ t >>> 7, t | 61), ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var SAME_NEXT = 0, DIFF_NEXT = 1, PERIPHERY = 2, LANE_CHANGE = 3, ONE_WAY_SHARE = 0.3, ONE_WAY_STOP = 0.15, SECOND_PASS_STABILITY = 0.25, ALIGN_STABILITY = 0.1, ALIGN_DEPTHS = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 1 / 0], permTables = [];
function permTable(k) {
  let t = permTables[k];
  if (t) return t;
  t = [];
  let rec = (rest, m) => {
    if (!rest.length) {
      t.push(m);
      return;
    }
    for (let i = 0; i < rest.length; i++) rec(rest.slice(0, i).concat(rest.slice(i + 1)), m.concat(rest[i]));
  };
  return rec(Array.from({ length: k }, (_, i) => i), []), permTables[k] = t, t;
}
var LaneOrderer = class {
  constructor(g, opts = {}) {
    __publicField(this, "g");
    __publicField(this, "w");
    __publicField(this, "opts");
    /** Route indices follow sorted ids, so comparing indices breaks ties as ids would. */
    __publicField(this, "routeIds");
    __publicField(this, "routeIndex");
    /**
     * Every edge's lanes and lane positions live in two flat arrays, `lanes[e]` and `pos[e]` being
     * views into them, so the cost evaluation can index by edge and route without a pointer chase.
     */
    __publicField(this, "laneBuf");
    __publicField(this, "laneStart");
    __publicField(this, "laneCount");
    __publicField(this, "posBuf");
    __publicField(this, "lanes");
    __publicField(this, "pos");
    /** Port index of edge e at its a node (2e) and b node (2e + 1). */
    __publicField(this, "portAt");
    /** Per node and port, per route index: the ports the route continues to. */
    __publicField(this, "next");
    /**
     * The same continuations flat, for the swap walk: the ports of node n start at `portBase[n]`,
     * a port's edge is `portEdge`, and the ports route r continues to from port q are
     * `nextList[nextStart[q * R + r] .. nextStart[q * R + r + 1])`, in the order `next` lists them.
     */
    __publicField(this, "portBase");
    __publicField(this, "portEdge");
    __publicField(this, "nextStart");
    __publicField(this, "nextList");
    __publicField(this, "terms");
    /** Per seeded edge: lane position of each route index in the initial order (-1 when unseeded). */
    __publicField(this, "seedPos", []);
    __publicField(this, "stability", 0);
    __publicField(this, "stack", []);
    __publicField(this, "edgeStamp", new Uint32Array(0));
    __publicField(this, "nodeStamp", new Uint32Array(0));
    __publicField(this, "stamp", 0);
    __publicField(this, "nodeCache", new Float64Array(0));
    __publicField(this, "nodeFresh", new Float64Array(0));
    /** Timing of the last solve, ms, both passes together, for diagnostics. */
    __publicField(this, "timings", { greedy: 0, anneal: 0, align: 0, polish: 0, descend: 0, exact: 0, moves: 0, candidates: 0, exactComponents: 0 });
    this.g = g, this.opts = opts, this.w = {
      sameSegmentCrossing: opts.sameSegmentCrossing ?? 4,
      diffSegmentCrossing: opts.diffSegmentCrossing ?? 1,
      separation: opts.separation ?? 3,
      periphery: opts.periphery ?? 0.5,
      laneChange: opts.laneChange ?? 5
    };
    let ids = /* @__PURE__ */ new Set();
    for (let e of g.edges) for (let r of e.routes) ids.add(r);
    this.routeIds = [...ids].sort(), this.routeIndex = new Map(this.routeIds.map((r, i) => [r, i]));
    let R = this.routeIds.length, E = g.edges.length;
    this.laneStart = new Int32Array(E + 1), this.laneCount = new Int32Array(E);
    for (let e = 0; e < E; e++)
      this.laneCount[e] = g.edges[e].routes.length, this.laneStart[e + 1] = this.laneStart[e] + this.laneCount[e];
    this.laneBuf = new Int32Array(this.laneStart[E]), this.posBuf = new Int32Array(E * R).fill(-1), this.lanes = g.edges.map((e) => this.laneBuf.subarray(this.laneStart[e.id], this.laneStart[e.id + 1])), this.pos = g.edges.map((e) => e.routes.length > 1 ? this.posBuf.subarray(e.id * R, (e.id + 1) * R) : null), this.portAt = new Int32Array(2 * g.edges.length).fill(-1);
    for (let n of g.nodes) n.ports.forEach((p, i) => this.portAt[2 * p.edge + (p.end === "a" ? 0 : 1)] = i);
    this.next = g.nodes.map((node) => {
      let next = node.ports.map(() => []);
      for (let t of node.transitions) {
        if (t.from < 0 || t.to < 0 || t.from === t.to) continue;
        let r = this.routeIndex.get(t.route);
        if (r !== void 0)
          for (let [a, b] of [[t.from, t.to], [t.to, t.from]]) {
            let l = next[a][r] ?? (next[a][r] = []);
            l.includes(b) || l.push(b);
          }
      }
      return next;
    }), this.portBase = new Int32Array(g.nodes.length + 1);
    for (let n = 0; n < g.nodes.length; n++) this.portBase[n + 1] = this.portBase[n] + g.nodes[n].ports.length;
    let P = this.portBase[g.nodes.length];
    this.portEdge = new Int32Array(P), this.nextStart = new Int32Array(P * R + 1);
    let list = [];
    for (let n = 0; n < g.nodes.length; n++)
      for (let pi = 0; pi < g.nodes[n].ports.length; pi++) {
        let q = this.portBase[n] + pi;
        this.portEdge[q] = g.nodes[n].ports[pi].edge;
        for (let r = 0; r < R; r++) {
          let l = this.next[n][pi][r];
          if (l) for (let p of l) list.push(p);
          this.nextStart[q * R + r + 1] = list.length;
        }
      }
    this.nextList = Int32Array.from(list), this.terms = this.buildTerms(), this.load();
  }
  buildTerms() {
    let g = this.g, buf = { kind: [], edge: [], out: [], a: [], b: [], next: [], nextOut: [], aLeft: [] }, start = new Int32Array(g.nodes.length + 1);
    g.nodes.forEach((node, n) => {
      start[n] = buf.kind.length;
      let np = node.ports.length, dirs = node.ports.map((p) => {
        let e = g.edges[p.edge];
        return p.end === "a" ? startDirection(e.coords) : endDirection(e.coords).map((v) => -v);
      }), ccw = new Float64Array(np * np);
      for (let i = 0; i < np; i++) for (let j = 0; j < np; j++) ccw[i * np + j] = ccwAngle(dirs[i], dirs[j]);
      for (let pi = 0; pi < np; pi++) {
        let port = node.ports[pi], e = g.edges[port.edge], k = e.routes.length;
        if (k < 2) continue;
        let out = port.end === "a" ? 1 : 0, nextOf = this.next[n][pi], routes = e.routes.map((r) => this.routeIndex.get(r));
        for (let i = 0; i < k; i++) {
          let a = routes[i], aNexts = nextOf[a];
          if (!aNexts || !aNexts.length) {
            push(buf, PERIPHERY, e.id, out, a, -1, -1, 0, 0);
            continue;
          }
          for (let j = i + 1; j < k; j++) {
            let b = routes[j], bNexts = nextOf[b];
            if (!(!bNexts || !bNexts.length))
              for (let aNext of aNexts)
                for (let bNext of bNexts)
                  if (aNext === bNext) {
                    if (aNext < pi) continue;
                    let f = node.ports[aNext];
                    push(buf, SAME_NEXT, e.id, out, a, b, f.edge, f.end === "a" ? 1 : 0, 0);
                  } else {
                    let aLeft = ccw[pi * np + aNext] < ccw[pi * np + bNext] ? 1 : 0;
                    push(buf, DIFF_NEXT, e.id, out, a, b, -1, 0, aLeft);
                  }
          }
        }
        for (let r of routes) {
          let rNexts = nextOf[r];
          if (rNexts)
            for (let aNext of rNexts) {
              let f = node.ports[aNext];
              push(buf, LANE_CHANGE, e.id, out, r, -1, f.edge, f.end === "a" ? 1 : 0, 0);
            }
        }
      }
    }), start[g.nodes.length] = buf.kind.length;
    let R = this.routeIds.length, T = buf.kind.length, posA = new Int32Array(T), posB = new Int32Array(T), nextA = new Int32Array(T), nextB = new Int32Array(T);
    for (let i = 0; i < T; i++)
      posA[i] = buf.edge[i] * R + buf.a[i], posB[i] = buf.edge[i] * R + Math.max(0, buf.b[i]), nextA[i] = Math.max(0, buf.next[i]) * R + buf.a[i], nextB[i] = Math.max(0, buf.next[i]) * R + Math.max(0, buf.b[i]);
    return {
      start,
      kind: Uint8Array.from(buf.kind),
      edge: Int32Array.from(buf.edge),
      out: Uint8Array.from(buf.out),
      a: Int32Array.from(buf.a),
      b: Int32Array.from(buf.b),
      next: Int32Array.from(buf.next),
      nextOut: Uint8Array.from(buf.nextOut),
      aLeft: Uint8Array.from(buf.aLeft),
      posA,
      posB,
      nextA,
      nextB
    };
  }
  /** Read every edge's `order` into the solver state (sorted route ids where it is unusable). */
  load() {
    this.g.edges.forEach((e, i) => {
      let order = e.order.length === e.routes.length && sameSet(e.order, e.routes) ? e.order : e.routes.slice().sort();
      this.setLanes(i, order.map((r) => this.routeIndex.get(r)));
    });
  }
  store() {
    this.g.edges.forEach((e, i) => e.order = Array.from(this.lanes[i], (r) => this.routeIds[r]));
  }
  setLanes(e, routes) {
    let lanes = this.lanes[e];
    lanes.set(routes);
    let pos = this.pos[e];
    if (pos) for (let i = 0; i < lanes.length; i++) pos[lanes[i]] = i;
  }
  /** Cost contributed by one node under the current edge orders. */
  nodeCost(nodeId) {
    return this.load(), this.evalNode(nodeId);
  }
  totalCost() {
    return this.load(), this.evalAll();
  }
  evalAll() {
    let c = 0;
    for (let i = 0; i < this.g.nodes.length; i++) c += this.evalNode(i);
    return c;
  }
  evalNode(n) {
    let t = this.terms, tEdge = t.edge, tOut = t.out, tKind = t.kind, tNext = t.next, tNextOut = t.nextOut, tALeft = t.aLeft, tPosA = t.posA, tPosB = t.posB, tNextA = t.nextA, tNextB = t.nextB, pos = this.posBuf, count = this.laneCount, wPeriphery = this.w.periphery, wDiff = this.w.diffSegmentCrossing, wSame = this.w.sameSegmentCrossing, wSep = this.w.separation, wTurn = this.w.laneChange, cost = 0;
    for (let i = t.start[n], end = t.start[n + 1]; i < end; i++) {
      let k = count[tEdge[i]], pa = pos[tPosA[i]];
      tOut[i] || (pa = k - 1 - pa);
      let kind = tKind[i];
      if (kind === PERIPHERY) {
        pa !== 0 && pa !== k - 1 && (cost += wPeriphery);
        continue;
      }
      if (kind === LANE_CHANGE) {
        let kf = count[tNext[i]], fa2 = pos[tNextA[i]];
        tNextOut[i] || (fa2 = kf - 1 - fa2), pa >= 0 && fa2 >= 0 && (cost += wTurn * Math.abs(pa - fa2) / Math.max(1, k - 1));
        continue;
      }
      let pb = pos[tPosB[i]];
      tOut[i] || (pb = k - 1 - pb);
      let aLeft = pa < pb;
      if (kind === DIFF_NEXT) {
        tALeft[i] === 1 !== aLeft && (cost += wDiff);
        continue;
      }
      let fa = pos[tNextA[i]], fb = pos[tNextB[i]];
      if (!tNextOut[i]) {
        let kf = count[tNext[i]];
        fa = kf - 1 - fa, fb = kf - 1 - fb;
      }
      fa < fb === aLeft ? cost += wSame : Math.abs(pa - pb) === 1 && Math.abs(fa - fb) !== 1 && (cost += wSep);
    }
    return cost;
  }
  edgeLocalCost(e) {
    let edge = this.g.edges[e];
    return (edge.a === edge.b ? this.evalNode(edge.a) : this.evalNode(edge.a) + this.evalNode(edge.b)) + this.edgePenalty(e);
  }
  edgePenalty(e) {
    let sp = this.seedPos[e];
    if (!sp) return 0;
    let lanes = this.lanes[e], inversions = 0;
    for (let i = 0; i < lanes.length; i++) {
      let sa = sp[lanes[i]];
      if (!(sa < 0))
        for (let j = i + 1; j < lanes.length; j++) {
          let sb = sp[lanes[j]];
          sb >= 0 && sb < sa && inversions++;
        }
    }
    return inversions * this.stability;
  }
  /** Try every permutation (k <= 6) or pairwise swaps (larger k) of one edge; keep the best. */
  optimizeEdge(e) {
    let lanes = this.lanes[e], k = lanes.length;
    if (k < 2) return !1;
    let startCost = this.edgeLocalCost(e), best = lanes.slice(), bestCost = startCost;
    if (k <= 6) {
      let base = lanes.slice(), scratch = new Int32Array(k);
      for (let p of permTable(k)) {
        for (let i = 0; i < k; i++) scratch[i] = base[p[i]];
        this.setLanes(e, scratch);
        let c = this.edgeLocalCost(e);
        (c < bestCost - 1e-9 || Math.abs(c - bestCost) < 1e-9 && lexLess(scratch, best)) && (bestCost = c, best = scratch.slice());
      }
    } else {
      let improved = !0;
      for (; improved; ) {
        improved = !1;
        for (let i = 0; i < k; i++)
          for (let j = i + 1; j < k; j++) {
            let a = lanes[i], b = lanes[j];
            this.swapPair(e, a, b);
            let c = this.edgeLocalCost(e);
            c < bestCost - 1e-9 ? (bestCost = c, best = lanes.slice(), improved = !0) : this.swapPair(e, a, b);
          }
      }
    }
    return this.setLanes(e, best), bestCost < startCost - 1e-9;
  }
  descend(comp) {
    let changed = !0, rounds = 0;
    for (; changed && rounds++ < 100; ) {
      changed = !1;
      for (let e of comp.edges) this.optimizeEdge(e) && (changed = !0);
    }
    return this.componentCost(comp);
  }
  componentCost(comp) {
    let c = 0;
    for (let n of comp.nodes) c += this.evalNode(n);
    if (this.seedPos.length) for (let e of comp.edges) c += this.edgePenalty(e);
    return c;
  }
  /**
   * Swap along every connected edge where the pair stays adjacent, so a crossing moves as a whole.
   * That alone cannot remove a pair's crossing between two edges it shares, because both sides of
   * it flip together. A one-way swap (`end` 0 or 1) leaves the start edge through that end only,
   * and with `stop` may halt at any further edge, so such a crossing slides along the pair's run
   * until it leaves it or reaches a junction where it costs less.
   */
  swapAlong(e, i, touched, stamp, end = -1, stop = null) {
    let g = this.g, a = this.lanes[e][i], b = this.lanes[e][i + 1], stack = this.stack, edgeStamp = this.edgeStamp, { portBase, portEdge, nextStart, nextList } = this, R = this.routeIds.length;
    for (stack.length = 0, stack.push(e); stack.length; ) {
      let cur = stack.pop(), pos = this.pos[cur];
      if (!pos || edgeStamp[cur] === stamp) continue;
      edgeStamp[cur] = stamp;
      let ia = pos[a], ib = pos[b];
      if (ia < 0 || ib < 0 || Math.abs(ia - ib) !== 1) continue;
      touched.push(cur), this.swapPair(cur, a, b);
      let edge = g.edges[cur];
      for (let side = 0; side < 2; side++) {
        if (cur === e && end >= 0 && side !== end || cur !== e && stop && stop() < ONE_WAY_STOP) continue;
        let nodeId = side === 0 ? edge.a : edge.b, pi = this.portAt[2 * cur + side];
        if (pi < 0) continue;
        let q = portBase[nodeId] + pi, a0 = nextStart[q * R + a], a1 = nextStart[q * R + a + 1], b0 = nextStart[q * R + b], b1 = nextStart[q * R + b + 1];
        if (!(a0 === a1 || b0 === b1))
          for (let x = a0; x < a1; x++) {
            let p = nextList[x];
            for (let y = b0; y < b1; y++)
              if (nextList[y] === p) {
                stack.push(portEdge[portBase[nodeId] + p]);
                break;
              }
          }
      }
    }
  }
  /**
   * Make edge `to` agree with edge `from` across `node`, so that no pair swaps sides between
   * them, and carry that along `to`'s run for `depth` further edges. The routes keep the places
   * they hold as a group, so the lanes around them do not move.
   */
  alignRun(from, to, node, depth, touched, saved, stamp) {
    let g = this.g, edgeStamp = this.edgeStamp;
    edgeStamp[from] = stamp;
    let frontier = [[to, from, node]];
    for (let d = 0; frontier.length; d++) {
      let next = [];
      for (let [h, x, n] of frontier) {
        let posX = this.pos[x], posH = this.pos[h];
        if (edgeStamp[h] === stamp || !posX || !posH || g.edges[h].a === g.edges[h].b || g.edges[x].a === g.edges[x].b) continue;
        edgeStamp[h] = stamp;
        let xOut = g.edges[x].a === n, hOut = g.edges[h].a === n, portH = this.portAt[2 * h + (hOut ? 0 : 1)], nextOf = this.next[n][this.portAt[2 * x + (xOut ? 0 : 1)]], lx = this.lanes[x], lh = this.lanes[h], group = [];
        for (let i = 0; i < lx.length; i++) {
          let r = lx[xOut ? i : lx.length - 1 - i];
          posH[r] >= 0 && nextOf[r]?.includes(portH) && group.push(r);
        }
        if (group.length < 2) continue;
        group.reverse();
        let slots = [];
        for (let i = 0; i < lh.length; i++) {
          let at = hOut ? i : lh.length - 1 - i;
          group.includes(lh[at]) && slots.push(at);
        }
        if (slots.every((at, i) => lh[at] === group[i])) continue;
        touched.push(h), saved.push(lh.slice());
        let aligned = lh.slice();
        if (slots.forEach((at, i) => aligned[at] = group[i]), this.setLanes(h, aligned), d >= depth) continue;
        let far = hOut ? g.edges[h].b : g.edges[h].a;
        for (let p of g.nodes[far].ports) p.edge !== h && edgeStamp[p.edge] !== stamp && next.push([p.edge, h, far]);
      }
      frontier = next;
    }
  }
  /**
   * Go to each node where a pair swaps sides between two edges it shares, and align one side's
   * run to the other wherever that lowers the cost, best first. A search by random swaps finds
   * the same orders and takes as long again as the first pass.
   */
  alignSwaps(comp, changed) {
    let g = this.g, t = this.terms, cache2 = this.nodeCache, nodeStamp = this.nodeStamp;
    for (let n of comp.nodes) cache2[n] = this.evalNode(n);
    let touched = [], saved = [], nodes = [], costs = [], attempt = (from, to, node, depth, keep) => {
      let stamp = ++this.stamp;
      if (touched.length = 0, saved.length = 0, this.alignRun(from, to, node, depth, touched, saved, stamp), !touched.length) return 0;
      nodes.length = 0, costs.length = 0;
      for (let e of touched)
        for (let n of [g.edges[e].a, g.edges[e].b])
          nodeStamp[n] !== stamp && (nodeStamp[n] = stamp, nodes.push(n));
      let delta = 0;
      for (let n of nodes) {
        let c = this.evalNode(n);
        costs.push(c), delta += c - cache2[n];
      }
      if (this.stability > 0) {
        let aligned = touched.map((e) => this.lanes[e].slice());
        for (let e of touched) delta += this.edgePenalty(e);
        touched.forEach((e, i) => this.setLanes(e, saved[i]));
        for (let e of touched) delta -= this.edgePenalty(e);
        touched.forEach((e, i) => this.setLanes(e, aligned[i]));
      }
      return keep ? nodes.forEach((n, i) => cache2[n] = costs[i]) : touched.forEach((e, i) => this.setLanes(e, saved[i])), delta;
    };
    for (let round = 0; round < 100; round++) {
      let moved = !1, tried = /* @__PURE__ */ new Set();
      for (let n of comp.nodes)
        for (let k = t.start[n]; k < t.start[n + 1]; k++) {
          if (t.kind[k] !== SAME_NEXT) continue;
          let e = t.edge[k], f = t.next[k], key = `${n}:${e}:${f}`;
          if (tried.has(key)) continue;
          let pe = this.pos[e], pf = this.pos[f], left = pe[t.a[k]] < pe[t.b[k]] == (t.out[k] === 1), leftNext = pf[t.a[k]] < pf[t.b[k]] == (t.nextOut[k] === 1);
          if (left !== leftNext) continue;
          tried.add(key);
          let best = -1e-9, move = null;
          for (let [from, to] of [[e, f], [f, e]]) {
            let reach = -1;
            for (let depth of ALIGN_DEPTHS) {
              let delta = attempt(from, to, n, depth, !1);
              if (touched.length === reach) break;
              reach = touched.length, delta < best && (best = delta, move = [from, to, n, depth]);
            }
          }
          if (move) {
            attempt(move[0], move[1], move[2], move[3], !0);
            for (let edge of touched) changed.push(edge);
            moved = !0;
          }
        }
      if (!moved) return;
    }
  }
  /** Apply one swap and return what it changes the cost by; `touched` and `nodes` say where. */
  swapDelta(e, i, end, stop, touched, nodes) {
    let g = this.g, a = this.lanes[e][i], b = this.lanes[e][i + 1], stamp = ++this.stamp, nodeStamp = this.nodeStamp;
    touched.length = 0, this.swapAlong(e, i, touched, stamp, end, stop), nodes.length = 0;
    for (let t of touched) {
      let edge = g.edges[t];
      nodeStamp[edge.a] !== stamp && (nodeStamp[edge.a] = stamp, nodes.push(edge.a)), nodeStamp[edge.b] !== stamp && (nodeStamp[edge.b] = stamp, nodes.push(edge.b));
    }
    let delta = 0;
    for (let n of nodes)
      this.nodeFresh[n] = this.evalNode(n), delta += this.nodeFresh[n] - this.nodeCache[n];
    if (this.stability > 0)
      for (let t of touched) {
        let sp = this.seedPos[t];
        if (!sp || sp[a] < 0 || sp[b] < 0) continue;
        let pos = this.pos[t];
        delta += pos[a] < pos[b] == sp[a] < sp[b] ? -this.stability : this.stability;
      }
    return delta;
  }
  swapPair(e, a, b) {
    let pos = this.pos[e], lanes = this.lanes[e], ia = pos[a], ib = pos[b];
    lanes[ia] = b, lanes[ib] = a, pos[a] = ib, pos[b] = ia;
  }
  /**
   * `oneWay` adds the one-way swaps, and keeps the best order the walk passes through rather
   * than the one it ends on. The first pass of an unseeded solve runs without it.
   */
  anneal(comp, moves, rand, oneWay) {
    let candidates = comp.edges;
    if (moves <= 0) return;
    let T0 = 5, decay = Math.pow(0.3 / T0, 1 / moves), cache2 = this.nodeCache, fresh = this.nodeFresh;
    for (let n of comp.nodes) cache2[n] = this.evalNode(n);
    let touched = [], touchedNodes = [], running = 0, lowest = 0, kept = null, T = T0;
    for (let m = 0; m < moves; m++, T *= decay) {
      let e = candidates[Math.floor(rand() * candidates.length)], i = Math.floor(rand() * (this.lanes[e].length - 1)), a = this.lanes[e][i], b = this.lanes[e][i + 1], end = oneWay && rand() < ONE_WAY_SHARE ? rand() < 0.5 ? 0 : 1 : -1, delta = this.swapDelta(e, i, end, end >= 0 ? rand : null, touched, touchedNodes);
      if (delta <= 0 || rand() < Math.exp(-delta / T)) {
        for (let n of touchedNodes) cache2[n] = fresh[n];
        if (running += delta, oneWay && running < lowest - 1e-9)
          if (lowest = running, !kept) kept = candidates.map((c) => this.lanes[c].slice());
          else for (let c = 0; c < candidates.length; c++) kept[c].set(this.lanes[candidates[c]]);
      } else
        for (let t of touched) this.swapPair(t, a, b);
    }
    kept && lowest < running - 1e-9 && candidates.forEach((c, k) => this.setLanes(c, kept[k]));
  }
  /**
   * One scan of a hill climb on the annealing's own swaps, over every edge or over those marked
   * in `only`. The edges it changes are added to `changed`.
   */
  descendSwaps(comp, only, changed) {
    let cache2 = this.nodeCache, fresh = this.nodeFresh;
    for (let n of comp.nodes) cache2[n] = this.evalNode(n);
    let touched = [], touchedNodes = [];
    for (let e of comp.edges)
      if (!(only && !only[e]))
        for (let i = 0; i + 1 < this.lanes[e].length; i++) {
          let a = this.lanes[e][i], b = this.lanes[e][i + 1];
          if (this.swapDelta(e, i, -1, null, touched, touchedNodes) < -1e-9) {
            for (let n of touchedNodes) cache2[n] = fresh[n];
            for (let t of touched) changed.push(t);
          } else
            for (let t of touched) this.swapPair(t, a, b);
        }
  }
  /**
   * Both descents, each over the edges that share a node with one that just changed, until
   * nothing changes. A change can only open a gain next to itself, so scanning the whole group
   * again after each one costs several times as much and finds the same order. The first scan
   * of swaps covers the whole group when `wholeFirst`, since no pass before it tried them.
   */
  polish(comp, from, wholeFirst) {
    let near = from ? this.beside(from) : null, whole = wholeFirst;
    for (let round = 0; round < 200; round++) {
      let changed = [];
      for (let e of comp.edges) (!near || near[e]) && this.optimizeEdge(e) && changed.push(e);
      if (this.descendSwaps(comp, whole ? null : near, changed), whole = !1, !changed.length) return;
      near = this.beside(changed);
    }
  }
  /** Marks the edges that share a node with any of `edges`, themselves included. */
  beside(edges) {
    let g = this.g, mark = new Uint8Array(g.edges.length);
    for (let e of edges)
      for (let n of [g.edges[e].a, g.edges[e].b]) for (let p of g.nodes[n].ports) mark[p.edge] = 1;
    return mark;
  }
  /** Enumerate every lane order of a small component; null when it is too large to try. */
  solveExact(comp, limit) {
    let perms = [], combos = 1;
    for (let e of comp.edges) {
      let k = this.lanes[e].length;
      if (k < 2 || k > 6) return null;
      let table = permTable(k);
      if (combos > limit / table.length) return null;
      combos *= table.length, perms.push(table);
    }
    if (combos < 2) return null;
    let base = comp.edges.map((e) => this.lanes[e].slice()), best = base.map((lanes) => lanes.slice()), bestCost = 1 / 0, assign = (index) => {
      if (index === comp.edges.length) {
        let cost = this.componentCost(comp);
        if (cost < bestCost - 1e-12) {
          bestCost = cost;
          for (let i = 0; i < base.length; i++) best[i].set(this.lanes[comp.edges[i]]);
        }
        return;
      }
      let e = comp.edges[index], lanes = base[index], scratch = new Int32Array(lanes.length);
      for (let p of perms[index]) {
        for (let i = 0; i < lanes.length; i++) scratch[i] = lanes[p[i]];
        this.setLanes(e, scratch), assign(index + 1);
      }
    };
    assign(0);
    for (let i = 0; i < base.length; i++) this.setLanes(comp.edges[i], best[i]);
    return bestCost;
  }
  /** Multi-route edges in groups that share no node, each an independent problem; sorted for determinism. */
  components() {
    let g = this.g, E = g.edges.length, parent = new Int32Array(E);
    for (let e = 0; e < E; e++) parent[e] = e;
    let find = (x) => {
      for (; parent[x] !== x; ) x = parent[x] = parent[parent[x]];
      return x;
    };
    for (let node of g.nodes) {
      let first = -1;
      for (let p of node.ports)
        this.lanes[p.edge].length < 2 || (first < 0 ? first = p.edge : parent[find(p.edge)] = find(first));
    }
    let byRoot = /* @__PURE__ */ new Map();
    for (let e = 0; e < E; e++) {
      if (this.lanes[e].length < 2) continue;
      let r = find(e), c = byRoot.get(r);
      c || byRoot.set(r, c = { edges: [], nodes: [] }), c.edges.push(e);
    }
    let comps = [...byRoot.values()];
    for (let c of comps) {
      let nodes = /* @__PURE__ */ new Set();
      for (let e of c.edges)
        nodes.add(g.edges[e].a), nodes.add(g.edges[e].b);
      c.nodes = [...nodes].sort((x, y) => x - y);
    }
    return comps.sort((x, y) => y.edges.length - x.edges.length || x.edges[0] - y.edges[0]);
  }
  /**
   * Assign orders on all edges. Returns the final cost.
   *
   * An unseeded solve runs two passes. The first is greedy propagation and annealing with whole
   * swaps. The second starts from the first's order and does no annealing: it aligns the runs
   * across every pair the first left swapping sides, then descends, and charges each pair that
   * leaves the first pass's order. A seeded solve is one pass from the caller's seed, annealed
   * with the one-way swaps as well, at the caller's `stability`.
   */
  solve() {
    if (this.timings = { greedy: 0, anneal: 0, align: 0, polish: 0, descend: 0, exact: 0, moves: 0, candidates: 0, exactComponents: 0 }, this.opts.greedyOnly) return this.pass(null, 0, "first", !0);
    let seed = this.opts.initial;
    if (seed && seed.size > 0) return this.pass(seed, this.opts.stability ?? 1, "seeded");
    this.pass(null, 0, "first");
    let first = /* @__PURE__ */ new Map();
    for (let e of this.g.edges) e.routes.length > 1 && first.set(e.id, e.order.slice());
    return this.pass(first, SECOND_PASS_STABILITY, "second");
  }
  pass(initial, stability, kind, greedyOnly = !1) {
    let tStart = performance.now(), g = this.g, rand = mulberry32(this.opts.seed ?? 42), seeded = !!initial;
    this.seedPos = g.edges.map(() => null), this.stability = seeded ? stability : 0;
    for (let e of g.edges) {
      let init = initial?.get(e.id)?.filter((r) => e.routes.includes(r));
      if (!init || !init.length) {
        e.order = e.routes.slice().sort();
        continue;
      }
      if (e.order = init.concat(e.routes.filter((r) => !init.includes(r)).sort()), e.routes.length > 1) {
        let sp = new Int32Array(this.routeIds.length).fill(-1);
        init.forEach((r, i) => sp[this.routeIndex.get(r)] = i), this.seedPos[e.id] = sp;
      }
    }
    this.load(), this.edgeStamp = new Uint32Array(g.edges.length), this.nodeStamp = new Uint32Array(g.nodes.length), this.nodeCache = new Float64Array(g.nodes.length), this.nodeFresh = new Float64Array(g.nodes.length), this.stamp = 0;
    let seen = new Set(seeded ? g.edges.map((e) => e.id) : []), queue = g.edges.slice().sort((x, y) => y.routes.length - x.routes.length || x.id - y.id), frontier = [];
    for (let start of queue)
      if (!seen.has(start.id))
        for (frontier.push(start.id); frontier.length; ) {
          let id = frontier.shift();
          if (seen.has(id)) continue;
          seen.add(id), this.optimizeEdge(id);
          let e = g.edges[id];
          for (let n of [e.a, e.b]) for (let p of g.nodes[n].ports) seen.has(p.edge) || frontier.push(p.edge);
        }
    let timings = this.timings;
    if (timings.greedy += performance.now() - tStart, greedyOnly)
      return this.store(), this.evalAll();
    let comps = this.components(), candidates = comps.reduce((s, c) => s + c.edges.length, 0), totalMoves = this.opts.annealMoves ?? Math.max(1e4, 50 * candidates);
    kind !== "second" && (timings.candidates += candidates);
    let exactLimit = this.opts.exactComponents ?? 0;
    for (let comp of comps) {
      if (kind === "first" && !seeded && exactLimit > 0) {
        let tExact = performance.now(), exact = this.solveExact(comp, exactLimit);
        if (timings.exact += performance.now() - tExact, exact !== null) {
          timings.exactComponents++;
          continue;
        }
      }
      let t = performance.now(), bestCost = 1 / 0, best = [];
      seeded && (bestCost = kind === "second" ? this.componentCost(comp) : this.descend(comp), best = comp.edges.map((e) => this.lanes[e].slice())), timings.descend += performance.now() - t, t = performance.now();
      let aligned = [];
      if (kind === "second")
        this.stability = ALIGN_STABILITY, this.alignSwaps(comp, aligned), this.stability = stability, timings.align += performance.now() - t;
      else {
        if (bestCost > 0) {
          let moves = Math.ceil(totalMoves * comp.edges.length / candidates);
          timings.moves += moves, this.anneal(comp, moves, rand, kind === "seeded");
        }
        timings.anneal += performance.now() - t;
      }
      t = performance.now(), kind === "second" ? (this.polish(comp, aligned, !0), timings.polish += performance.now() - t) : kind === "seeded" && (this.polish(comp, null, !0), timings.polish += performance.now() - t), t = performance.now();
      let c = kind === "second" ? this.componentCost(comp) : this.descend(comp);
      c < bestCost - 1e-9 ? (bestCost = c, best = comp.edges.map((e) => this.lanes[e].slice())) : best.forEach((l, i) => this.setLanes(comp.edges[i], l)), timings.descend += performance.now() - t;
    }
    return this.store(), this.evalAll();
  }
};
function push(buf, kind, edge, out, a, b, next, nextOut, aLeft) {
  buf.kind.push(kind), buf.edge.push(edge), buf.out.push(out), buf.a.push(a), buf.b.push(b), buf.next.push(next), buf.nextOut.push(nextOut), buf.aLeft.push(aLeft);
}
function sameSet(a, b) {
  if (a.length !== b.length) return !1;
  let s = new Set(a);
  return b.every((x) => s.has(x));
}
function lexLess(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return !0;
    if (a[i] > b[i]) return !1;
  }
  return !1;
}
function orderLanes(g, opts) {
  return new LaneOrderer(g, opts).solve();
}
function snapshotKey(e) {
  let c = e.coords, n = c.length / 2, cmp = (i, j) => c[2 * i] - c[2 * j] || c[2 * i + 1] - c[2 * j + 1], flipped = (cmp(0, n - 1) || (n > 2 ? cmp(1, n - 2) : 0)) > 0, v = (i) => {
    let k = flipped ? n - 1 - i : i;
    return `${c[2 * k].toFixed(9)},${c[2 * k + 1].toFixed(9)}`;
  };
  return { key: `${v(0)}|${v(Math.floor(n / 2))}|${v(n - 1)}`, flipped };
}
function snapshotLaneOrders(g) {
  let edges = {};
  for (let e of g.edges) {
    let { key, flipped } = snapshotKey(e), baseline = e.baseline === void 0 ? void 0 : flipped ? -e.baseline : e.baseline;
    edges[key] = { order: flipped ? e.order.slice().reverse() : e.order.slice(), baseline };
  }
  return { version: 3, edges };
}
function snapshotEntry(snap, e) {
  let edges = snap?.version === 3 ? snap.edges : null;
  if (!edges || typeof edges != "object") return null;
  let { key, flipped } = snapshotKey(e), hit = Object.hasOwn(edges, key) ? edges[key] : null, order = hit?.order;
  if (!Array.isArray(order) || !order.every((r) => typeof r == "string") || new Set(order).size !== order.length) return null;
  let b = hit.baseline, baseline = typeof b == "number" && Number.isFinite(b) ? flipped ? -b : b : void 0;
  return { order: flipped ? order.slice().reverse() : order, baseline };
}
function applyLaneOrders(g, snap) {
  let n = 0;
  for (let e of g.edges) {
    let hit = snapshotEntry(snap, e), kept = hit ? hit.order.filter((r) => e.routes.includes(r)) : [];
    e.order = kept.concat(e.routes.filter((r) => !kept.includes(r)).sort());
    let exact = kept.length === e.routes.length && kept.length === hit?.order.length;
    e.baseline = exact ? hit.baseline : void 0, exact && n++;
  }
  return n;
}
function seedFromSnapshot(g, snap) {
  let initial = /* @__PURE__ */ new Map();
  for (let e of g.edges) {
    let hit = snapshotEntry(snap, e);
    if (!hit) continue;
    let kept = hit.order.filter((r) => e.routes.includes(r));
    kept.length && initial.set(e.id, kept);
  }
  return initial;
}

// src/core/baselines.ts
function centeredPos(order, r) {
  return (order.length - 1) / 2 - order.indexOf(r);
}
function stabilizeLanes(g, opts = {}) {
  let maxDrift = opts.maxDrift ?? 0.5, driftWeight = opts.driftWeight ?? 1e-3, iterations = opts.iterations ?? 60, E = g.edges.length, b = new Float64Array(E), terms = g.edges.map(() => []);
  for (let node of g.nodes)
    for (let t of node.transitions) {
      if (t.from < 0 || t.to < 0) continue;
      let pu = node.ports[t.from], pv = node.ports[t.to], u = g.edges[pu.edge], v = g.edges[pv.edge];
      if (u === v) continue;
      let su = pu.end === "b" ? 1 : -1, sv = pv.end === "a" ? 1 : -1, posU = centeredPos(u.order, t.route), posV = centeredPos(v.order, t.route);
      terms[u.id].push({ other: v.id, coef: sv / su, constant: (sv * posV - su * posU) / su }), terms[v.id].push({ other: u.id, coef: su / sv, constant: (su * posU - sv * posV) / sv });
    }
  let clamp = (x) => Math.max(-maxDrift, Math.min(maxDrift, x)), seen = new Uint8Array(E), queue = [], starts = Array.from({ length: E }, (_, i) => i).sort(
    (a, c) => g.edges[c].routes.length - g.edges[a].routes.length
  );
  for (let start of starts)
    if (!(seen[start] || !terms[start].length)) {
      seen[start] = 1, b[start] = 0, queue.length = 0, queue.push(start);
      for (let head = 0; head < queue.length; head++) {
        let e = queue[head];
        for (let t of terms[e])
          seen[t.other] || (seen[t.other] = 1, b[t.other] = clamp((b[e] - t.constant) / t.coef), queue.push(t.other));
      }
    }
  for (let it = 0; it < iterations; it++) {
    let moved = 0;
    for (let e = 0; e < E; e++) {
      let ts = terms[e];
      if (!ts.length) {
        b[e] = 0;
        continue;
      }
      let targets = ts.map((t) => ({ v: t.coef * b[t.other] + t.constant, w: 1 }));
      targets.push({ v: 0, w: driftWeight }), targets.sort((x, y) => x.v - y.v);
      let total = targets.reduce((s, t) => s + t.w, 0), acc = 0, median = 0;
      for (let t of targets)
        if (acc += t.w, acc >= total / 2) {
          median = t.v;
          break;
        }
      let next = clamp(median);
      moved += Math.abs(next - b[e]), b[e] = next;
    }
    if (moved < 1e-9) break;
  }
  g.edges.forEach((e, i) => e.baseline = b[i]);
}

// src/core/serialize.ts
function toTransfer(g) {
  return {
    nodes: g.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, ports: n.ports, transitions: n.transitions })),
    edges: g.edges.map((e) => ({ id: e.id, a: e.a, b: e.b, coords: e.coords, routes: e.routes, order: e.order, direction: [...e.direction], baseline: e.baseline })),
    routeIds: [...g.routes.keys()],
    routes: [...g.routes.values()],
    chains: [...g.chains]
  };
}
function unpackPaths(t) {
  let n = t.route.length, paths = new Array(n);
  for (let i = 0; i < n; i++) {
    let from = t.offsets[i], to = t.offsets[i + 1], coords = new Array(to - from), anchors = new Array(to - from);
    for (let k = from; k < to; k++)
      coords[k - from] = t.coords[k], anchors[k - from] = t.anchors[k];
    paths[i] = {
      route: t.routeIds[t.route[i]],
      look: t.looks[t.look[i]],
      coords,
      anchors,
      kind: t.kind[i] === 0 ? "lane" : "connector",
      travel: t.travel[i],
      startDistance: t.startDistance[i],
      edge: t.edge[i],
      node: t.node[i] >= 0 ? t.node[i] : void 0,
      between: t.betweenU[i] >= 0 ? [t.betweenU[i], t.betweenV[i]] : void 0
    };
  }
  return paths;
}

// src/core/worker-client.ts
var workers = { order: null, layout: null }, failed = { order: !1, layout: !1 }, blobUrl = null, nextId = 1, pending = /* @__PURE__ */ new Map(), kindOf = (req) => req.kind === "layout" || req.kind === "dispose" ? "layout" : "order";
function settle(p, error) {
  let { req } = p;
  if (req.kind === "layout") {
    let base = { kind: "layout", id: req.id, session: req.session };
    p.resolve(error === null ? { ...base, needGraph: !0 } : { ...base, error });
  } else if (req.kind === "dispose")
    p.resolve({ kind: "dispose", id: req.id });
  else {
    let base = { kind: "order", id: req.id };
    p.resolve(error === null ? { ...base, disposed: !0 } : { ...base, error });
  }
}
function settleAll(kind, error) {
  for (let [id, p] of pending)
    kind !== null && p.worker !== kind || (pending.delete(id), settle(p, error));
}
function getWorker(kind) {
  let have = workers[kind];
  if (have) return have;
  if (failed[kind] || typeof Worker > "u") return null;
  let worker;
  try {
    blobUrl || (blobUrl = URL.createObjectURL(new Blob(['(()=>{var Jn=Object.defineProperty;var Hn=(e,n,t)=>n in e?Jn(e,n,{enumerable:!0,configurable:!0,writable:!0,value:t}):e[n]=t;var D=(e,n,t)=>Hn(e,typeof n!="symbol"?n+"":n,t);function Ne(e){let n=e.edges.map(o=>({...o,direction:new Map(o.direction??[]),order:o.order.slice()})),t=e.routes?new Map(e.routes.map(o=>[o.id,o])):new Map(e.routeIds.map(o=>[o,{id:o,color:"#000"}]));return{nodes:e.nodes,edges:n,routes:t,chains:new Map(e.chains)}}function _e(e){let n=e.length,t=new Uint32Array(n+1),o=0;for(let l=0;l<n;l++)o+=e[l].coords.length,t[l+1]=o;let i={coords:new Float64Array(o),anchors:new Float64Array(o),offsets:t,routeIds:[],route:new Uint32Array(n),looks:[],look:new Uint32Array(n),kind:new Uint8Array(n),travel:new Int8Array(n),startDistance:new Float64Array(n),edge:new Int32Array(n),node:new Int32Array(n),betweenU:new Int32Array(n),betweenV:new Int32Array(n)},r=new Map,u=new Map;for(let l=0;l<n;l++){let s=e[l],a=t[l];for(let m=0;m<s.coords.length;m++)i.coords[a+m]=s.coords[m],i.anchors[a+m]=s.anchors[m];let c=r.get(s.route);c===void 0&&(c=i.routeIds.push(s.route)-1,r.set(s.route,c));let f=u.get(s.look);f===void 0&&(f=i.looks.push(s.look)-1,u.set(s.look,f)),i.route[l]=c,i.look[l]=f,i.kind[l]=s.kind==="lane"?0:1,i.travel[l]=s.travel,i.startDistance[l]=s.startDistance,i.edge[l]=s.edge,i.node[l]=s.node??-1,i.betweenU[l]=s.between?s.between[0]:-1,i.betweenV[l]=s.between?s.between[1]:-1}return i}function He(e){return[e.coords.buffer,e.anchors.buffer,e.offsets.buffer,e.route.buffer,e.look.buffer,e.kind.buffer,e.travel.buffer,e.startDistance.buffer,e.edge.buffer,e.node.buffer,e.betweenU.buffer,e.betweenV.buffer]}function H(e){let n=0;for(let t=2;t<e.length;t+=2)n+=Math.hypot(e[t]-e[t-2],e[t+1]-e[t-1]);return n}function J(e){let n=new Array(e.length);for(let t=0,o=e.length-2;t<e.length;t+=2,o-=2)n[t]=e[o],n[t+1]=e[o+1];return n}function te(e){for(let n=2;n<e.length;n+=2){let t=e[n]-e[0],o=e[n+1]-e[1],i=Math.hypot(t,o);if(i>0)return[t/i,o/i]}return[0,0]}function oe(e){let n=e.length;for(let t=n-4;t>=0;t-=2){let o=e[n-2]-e[t],i=e[n-1]-e[t+1],r=Math.hypot(o,i);if(r>0)return[o/r,i/r]}return[0,0]}function Ue(e,n){let t=nn(e,n),o=t[0]-e[0],i=t[1]-e[1],r=Math.hypot(o,i);return r>0?[o/r,i/r]:te(e)}function Me(e,n){let t=e.length,o=nn(J(e),n),i=e[t-2]-o[0],r=e[t-1]-o[1],u=Math.hypot(i,r);return u>0?[i/u,r/u]:oe(e)}function nn(e,n){let t=0;for(let o=2;o<e.length;o+=2){let i=Math.hypot(e[o]-e[o-2],e[o+1]-e[o-1]);if(t+i>=n){let r=i>0?(n-t)/i:0;return[e[o-2]+(e[o]-e[o-2])*r,e[o-1]+(e[o+1]-e[o-1])*r]}t+=i}return[e[e.length-2],e[e.length-1]]}function he(e,n,t,o=.2){let i=e.length/2,r=new Float64Array(Math.max(0,i-1)),u=0;for(let m=0;m<i-1;m++)r[m]=Math.hypot(e[m*2+2]-e[m*2],e[m*2+3]-e[m*2+1]),u+=r[m];if(u<=0)return e.slice();let l=u*(1-o);if(n+t>l){let m=l/(n+t);n*=m,t*=m}let s=Ke(e,r,n),a=Ke(e,r,u-t),c=[s.x,s.y],f=0;for(let m=0;m<i-1;m++)f+=r[m],f>n&&f<u-t&&c.push(e[m*2+2],e[m*2+3]);return c.push(a.x,a.y),c}function Ke(e,n,t){if(t<=0)return{x:e[0],y:e[1]};let o=0;for(let i=0;i<n.length;i++){let r=n[i];if(o+r>=t){let u=r>0?(t-o)/r:0;return{x:e[i*2]+(e[i*2+2]-e[i*2])*u,y:e[i*2+1]+(e[i*2+3]-e[i*2+1])*u}}o+=r}return{x:e[e.length-2],y:e[e.length-1]}}function we(e,n){let t=e.length/2;if(t<=2||n<=0)return e.slice();let o=new Uint8Array(t);o[0]=1,o[t-1]=1;let i=n*n,r=[0,t-1];for(;r.length;){let l=r.pop(),s=r.pop(),a=0,c=-1,f=e[s*2],m=e[s*2+1],g=e[l*2],h=e[l*2+1];for(let d=s+1;d<l;d++){let w=sn(e[d*2],e[d*2+1],f,m,g,h);w>a&&(a=w,c=d)}a>i&&c>0&&(o[c]=1,r.push(s,c,c,l))}let u=[];for(let l=0;l<t;l++)o[l]&&u.push(e[l*2],e[l*2+1]);return u}function tn(e){let n=e.length/2,t=new Float64Array(n);if(n===0||(t[0]=1/0,t[n-1]=1/0,n<=2))return t;let o=[0,n-1],i=[1/0];for(;o.length;){let r=o.pop(),u=o.pop(),l=i.pop(),s=0,a=-1,c=e[u*2],f=e[u*2+1],m=e[r*2],g=e[r*2+1];for(let h=u+1;h<r;h++){let d=sn(e[h*2],e[h*2+1],c,f,m,g);d>s&&(s=d,a=h)}if(s>0&&a>0){let h=s<l?s:l;t[a]=h,o.push(u,a,a,r),i.push(h,h)}}return t}function on(e,n,t){let o=e.length/2;if(o<=2||t<=0)return e.slice();let i=t*t,r=[];for(let u=0;u<o;u++)n[u]>i&&r.push(e[u*2],e[u*2+1]);return r}function sn(e,n,t,o,i,r){let u=i-t,l=r-o,s=u*u+l*l;if(s>0){let a=Math.max(0,Math.min(1,((e-t)*u+(n-o)*l)/s));u=t+u*a,l=o+l*a}else u=t,l=o;return(e-u)*(e-u)+(n-l)*(n-l)}function rn(e,n=1e-9){let t=[];for(let o=0;o<e.length;o+=2){let i=t.length;i>=2&&Math.abs(t[i-2]-e[o])<n&&Math.abs(t[i-1]-e[o+1])<n||t.push(e[o],e[o+1])}return t}var an=12,Kn=8;function cn(e,n,t=Math.PI/9){return Q(e,n,t).points}function Q(e,n,t=Math.PI/9){let o=rn(e),i=o.length/2;if(i<2||n===0)return{points:o.slice(),anchors:o.slice()};let r=new Float64Array((i-1)*4);for(let a=0;a<i-1;a++){let c=o[a*2],f=o[a*2+1],m=o[a*2+2],g=o[a*2+3],h=m-c,d=g-f,w=Math.hypot(h,d),M=d/w,k=-h/w;r[a*4]=c+M*n,r[a*4+1]=f+k*n,r[a*4+2]=m+M*n,r[a*4+3]=g+k*n}let u=[r[0],r[1]],l=[o[0],o[1]];for(let a=1;a<i-1;a++){let c=(a-1)*4,f=a*4,m=r[c],g=r[c+1],h=r[c+2],d=r[c+3],w=r[f],M=r[f+1],k=r[f+2],x=r[f+3],p=o[a*2],P=o[a*2+1],y=(h-m)*(x-M)-(d-g)*(k-w),b=(h-m)*(k-w)+(d-g)*(x-M),A=n>0==y>0;if(Math.abs(y)<1e-9*Math.max(1,Math.abs(b))){u.push(w,M),l.push(p,P);continue}if(!A){let U=xe(m,g,h,d,w,M,k,x);U&&Math.hypot(U[0]-p,U[1]-P)<=Kn*Math.abs(n)?(u.push(U[0],U[1]),l.push(p,P)):(u.push(h,d,w,M),l.push(p,P,p,P));continue}let v=Math.atan2(d-P,h-p),I=Math.atan2(M-P,w-p)-v;for(;I>Math.PI;)I-=2*Math.PI;for(;I<-Math.PI;)I+=2*Math.PI;let C=Math.max(1,Math.ceil(Math.abs(I)/t)),_=Math.abs(n);u.push(h,d),l.push(p,P);for(let U=1;U<C;U++){let B=v+I*U/C;u.push(p+Math.cos(B)*_,P+Math.sin(B)*_),l.push(p,P)}u.push(w,M),l.push(p,P)}u.push(r[r.length-2],r[r.length-1]),l.push(o[o.length-2],o[o.length-1]);let s=de(u,l,Math.abs(n)*an);return qe(s,o[2]-o[0],o[3]-o[1],0,2*Math.abs(n)),qe(s,o[o.length-2]-o[o.length-4],o[o.length-1]-o[o.length-3],1,2*Math.abs(n)),s}function qe(e,n,t,o,i){let{points:r,anchors:u}=e,l=o?r.length-2:0,s=o?-2:2,a=0;for(let f=l+s;f>=0&&f<r.length;f+=s){let m=r[l]-r[f],g=r[l+1]-r[f+1];if(Math.hypot(m,g)>i||(o?1:-1)*(m*n+g*t)>0)break;a++}if(a=Math.min(a,r.length/2-2),a<=0)return;let c=o?l-2*a:2;r.splice(c,2*a),u.splice(c,2*a)}function ce(e,n,t,o=4,i=[]){let r=rn(e),u=r.length/2;if(u<2)return{points:r.slice(),anchors:r.slice()};let l=[r[0],r[1]];for(let g=1;g<u;g++){let h=r[g*2-2],d=r[g*2-1],w=r[g*2],M=r[g*2+1],k=Math.hypot(w-h,M-d),x=Math.max(1,Math.ceil(k/o));for(let p=1;p<=x;p++)l.push(h+(w-h)*p/x,d+(M-d)*p/x)}let s=l.length/2,a=H(l),c=new Array(l.length),f=0;for(let g=0;g<s;g++){let h=l[g*2],d=l[g*2+1];g>0&&(f+=Math.hypot(h-l[g*2-2],d-l[g*2-1]));let w=n;if(a>0){let I=0,C=n,_=a,U=t;for(let B=0;B<i.length;B+=2){let L=i[B]*a;if(L<=f)I=L,C=i[B+1];else{_=L,U=i[B+1];break}}w=_>I?C+(U-C)*(f-I)/(_-I):U}let M=0,k=0,x=0,p=0;if(g>0){M=h-l[g*2-2],k=d-l[g*2-1];let I=Math.hypot(M,k)||1;M/=I,k/=I}if(g<s-1){x=l[g*2+2]-h,p=l[g*2+3]-d;let I=Math.hypot(x,p)||1;x/=I,p/=I}g===0&&([M,k]=[x,p]),g===s-1&&([x,p]=[M,k]);let P=k,y=-M,b=p,A=-x,S=P+b,v=y+A,O=Math.hypot(S,v);if(O<1e-9)S=P,v=y;else{let I=Math.min(1,Math.max(.5,O/2));S=S/O/I,v=v/O/I}c[g*2]=h+S*w,c[g*2+1]=d+v*w}let m=Math.max(Math.abs(n),Math.abs(t),1);for(let g=1;g<i.length;g+=2)m=Math.max(m,Math.abs(i[g]));return de(c,l,m*an)}function ln(e){let n=e.length/2;for(let t=0;t+1<n;t++)for(let o=t+2;o+1<n;o++)if(un(e[t*2],e[t*2+1],e[t*2+2],e[t*2+3],e[o*2],e[o*2+1],e[o*2+2],e[o*2+3]))return!0;return!1}function xe(e,n,t,o,i,r,u,l){let s=[t-e,o-n],a=[u-i,l-r],c=s[0]*a[1]-s[1]*a[0];if(Math.abs(c)<1e-12)return null;let f=((i-e)*a[1]-(r-n)*a[0])/c;return[e+s[0]*f,n+s[1]*f]}function un(e,n,t,o,i,r,u,l){let s=t-e,a=o-n,c=u-i,f=l-r,m=s*f-a*c;if(Math.abs(m)<1e-12)return null;let g=i-e,h=r-n,d=(g*f-h*c)/m,w=(g*a-h*s)/m;return d<=0||d>=1||w<=0||w>=1?null:{x:e+s*d,y:n+a*d,t:d,u:w}}var qn=.1;function de(e,n,t){let o=e,i=n,r=new Array(e.length/2);r[0]=0;for(let l=1;l<r.length;l++)r[l]=r[l-1]+Math.hypot(e[l*2]-e[l*2-2],e[l*2+1]-e[l*2-1]);let u=0;for(;!(u++>1e3);){let l=o.length/2,s=null;e:for(let h=0;h<l-1&&!s;h++){let d=o[h*2],w=o[h*2+1],M=o[h*2+2],k=o[h*2+3],x=d<M?d:M,p=d<M?M:d,P=w<k?w:k,y=w<k?k:w;for(let b=h+2;b<l-1&&!(r[b]-r[h+1]>t);b++){let A=o[b*2],S=o[b*2+1],v=o[b*2+2],O=o[b*2+3];if(A<x&&v<x||A>p&&v>p||S<P&&O<P||S>y&&O>y)continue;let I=un(d,w,M,k,A,S,v,O);if(I&&!Qn(o,i,h,b,I)){s={i:h,j:b,x:I.x,y:I.y,t:I.t,u:I.u};break e}}}if(!s)break;let a=(s.i+1)*2,c=(s.j+1)*2;o=o.slice(0,a).concat([s.x,s.y],o.slice(c));let f=s.i*2,m=s.t;i=i.slice(0,a).concat([i[f]+(i[f+2]-i[f])*m,i[f+1]+(i[f+3]-i[f+1])*m],i.slice(c));let g=r[s.i]+(r[s.i+1]-r[s.i])*m;r=r.slice(0,s.i+1).concat([g],r.slice(s.j+1))}return{points:o,anchors:i}}function Qn(e,n,t,o,i){let r=(s,a,c,f,m,g,h)=>{let d=0,w=s,M=a;for(let k=f;k<=m;k++){let x=c[k*2],p=c[k*2+1];d+=w*p-x*M,w=x,M=p}return d+w*h-g*M+g*a-s*h},u=r(i.x,i.y,e,t+1,o,i.x,i.y),l=r(n[t*2]+(n[t*2+2]-n[t*2])*i.t,n[t*2+1]+(n[t*2+3]-n[t*2+1])*i.t,n,t+1,o,n[o*2]+(n[o*2+2]-n[o*2])*i.u,n[o*2+1]+(n[o*2+3]-n[o*2+1])*i.u);return u*l>0&&Math.abs(l)>=qn*Math.abs(u)}function et(e,n,t,o,i){let r=[];for(let u=0;u<=i;u++){let l=u/i,s=1-l,a=s*s*s,c=3*s*s*l,f=3*s*l*l,m=l*l*l;r.push(a*e[0]+c*n[0]+f*t[0]+m*o[0],a*e[1]+c*n[1]+f*t[1]+m*o[1])}return r}function Be(e,n,t,o,i,r=1){let u=.5523*r,l=Math.hypot(t[0]-e[0],t[1]-e[1]),s=u*l,a=xe(e[0],e[1],e[0]+n[0],e[1]+n[1],t[0],t[1],t[0]+o[0],t[1]+o[1]);if(a){let m=(a[0]-e[0])*n[0]+(a[1]-e[1])*n[1],g=(a[0]-t[0])*o[0]+(a[1]-t[1])*o[1];if(m>0&&g>0){let h=(Math.hypot(a[0]-e[0],a[1]-e[1])+Math.hypot(a[0]-t[0],a[1]-t[1]))/2;s=u*Math.min(h,l*1.5)}}let c=[e[0]+n[0]*s,e[1]+n[1]*s],f=[t[0]+o[0]*s,t[1]+o[1]*s];return et(e,c,f,t,i)}function Pe(e,n){let t=-(Math.atan2(n[1],n[0])-Math.atan2(e[1],e[0]));for(;t<0;)t+=2*Math.PI;for(;t>=2*Math.PI;)t-=2*Math.PI;return t}function ve(e,n,t,o,i,r,u=Math.PI/12){let l=e-i,s=n-r,a=t-i,c=o-r,f=Math.hypot(l,s),m=Math.hypot(a,c);if(f<1e-6||m<1e-6)return[e,n,t,o];let g=(f+m)/2,h=Math.max(-1,Math.min(1,(l*a+s*c)/(f*m))),d=Math.sqrt(Math.max(1e-9,(1+h)/2)),w=l/f+a/m,M=s/f+c/m,k=Math.hypot(w,M);if(k<1e-9)return[e,n,t,o];w/=k,M/=k;let x=i+w*g/d,p=r+M*g/d,P=Math.hypot(e-x,n-p),y=Math.atan2(n-p,e-x),b=Math.atan2(o-p,t-x)-y;for(;b>Math.PI;)b-=2*Math.PI;for(;b<=-Math.PI;)b+=2*Math.PI;let A=Math.max(u,Math.sqrt(.4/Math.max(P,.02))),S=Math.max(4,Math.min(32,Math.ceil(Math.abs(b)/A))),v=[e,n];for(let O=1;O<S;O++){let I=y+b*O/S;v.push(x+Math.cos(I)*P,p+Math.sin(I)*P)}return v.push(t,o),v}function Ve(e,n,t=3,o=180,i=0,r=0){let u=e.length/2;if(u<3)return e.slice();if(o<180){let g=Math.cos(o*Math.PI/180),h=null;for(let d=1;d<u-1;d++)en(e,d)<g&&(h??(h=[])).push(d);if(h){let d=[],w=0;for(let M of[...h,u-1]){let k=Ve(e.slice(w*2,(M+1)*2),n,t);for(let x=d.length?2:0;x<k.length;x+=2)d.push(k[x],k[x+1]);w=M}return i>0?nt(d,e,h,i):d}}let l=Math.cos(t*Math.PI/180),s=[],a=[];for(let g=1;g<u-1;g++){let h=en(e,g);if(h>=l)continue;s.push(g);let d=4*n/Math.sqrt(Math.max(0,1-h*h)),w=r*Math.sqrt(Math.max(0,1-h)/(1+h));a.push(Math.max(d,w))}if(!s.length)return e.slice();let c=new Float64Array(u);for(let g=1;g<u;g++)c[g]=c[g-1]+Math.hypot(e[g*2]-e[g*2-2],e[g*2+1]-e[g*2-1]);let f=[e[0],e[1]],m=0;for(let g=0;g<s.length;g++){let h=s[g],d=g>0?s[g-1]:0,w=g+1<s.length?s[g+1]:u-1,M=e[h*2],k=e[h*2+1],x=e[h*2-2]-M,p=e[h*2-1]-k,P=Math.hypot(x,p),y=e[h*2+2]-M,b=e[h*2+3]-k,A=Math.hypot(y,b),S=Math.min(a[g],.4*(c[h]-c[d]),.4*(c[w]-c[h]),P,A);for(let U=m+1;U<h;U++)f.push(e[U*2],e[U*2+1]);if(m=h,S<.05){f.push(M,k);continue}let v=M+x/P*S,O=k+p/P*S,I=M+y/A*S,C=k+b/A*S,_=ve(v,O,I,C,M,k);for(let U=0;U<_.length;U+=2)f.length>=2&&Math.abs(f[f.length-2]-_[U])<1e-9&&Math.abs(f[f.length-1]-_[U+1])<1e-9||f.push(_[U],_[U+1]);S>=A&&(m=h+1)}for(let g=m+1;g<u;g++)f.push(e[g*2],e[g*2+1]);return f}function nt(e,n,t,o){let i=n.length/2,r=new Float64Array(i);for(let c=1;c<i;c++)r[c]=r[c-1]+Math.hypot(n[c*2]-n[c*2-2],n[c*2+1]-n[c*2-1]);let u=new Uint8Array(e.length),l=new Map,s=null;for(let c=0;c<t.length;c++){let f=t[c],m=c>0?t[c-1]:0,g=c+1<t.length?t[c+1]:i-1,h=n[f*2],d=n[f*2+1],w=n[f*2-2]-h,M=n[f*2-1]-d,k=n[f*2+2]-h,x=n[f*2+3]-d,p=Math.hypot(w,M)||1,P=Math.hypot(k,x)||1,y=Math.max(-.999999,Math.min(.999999,(w*k+M*x)/(p*P))),b=Math.sqrt((1+y)/(1-y)),A=Math.min(o*b,.4*(r[f]-r[m]),.4*(r[g]-r[f]));if(A<.05)continue;let S=-1;for(let C=0;C<e.length;C+=2)if(!u[C]&&Math.abs(e[C]-h)<1e-6&&Math.abs(e[C+1]-d)<1e-6){S=C;break}if(S<=0||S>=e.length-2)continue;let v=Qe(e,S,-2,A,s),O=Qe(e,S,2,A,null);if(A=Math.min(A,v.got,O.got),A<.05)continue;let I=ve(v.x,v.y,O.x,O.y,h,d);for(let C=v.idx+2;C<O.idx;C+=2)u[C]=1;l.set(v.idx+2,I),s={idx:O.idx,x:O.x,y:O.y}}if(!l.size)return e;let a=[];for(let c=0;c<e.length;c+=2){let f=l.get(c);if(f)for(let m=0;m<f.length;m++)a.push(f[m]);u[c]||a.push(e[c],e[c+1])}return a}function Qe(e,n,t,o,i){let r=0,u=n;for(;;){let l=u+t;if(l<0||l+1>=e.length)return{x:e[u],y:e[u+1],idx:u,got:r};let s=i!==null&&t<0&&u===i.idx,a=s?i.x:e[l],c=s?i.y:e[l+1],f=Math.hypot(a-e[u],c-e[u+1]);if(r+f>=o){let m=f>1e-12?(o-r)/f:0;return{x:e[u]+(a-e[u])*m,y:e[u+1]+(c-e[u+1])*m,idx:l,got:o}}r+=f,u=l}}function en(e,n){let t=e[n*2]-e[n*2-2],o=e[n*2+1]-e[n*2-1],i=e[n*2+2]-e[n*2],r=e[n*2+3]-e[n*2+1];return(t*i+o*r)/((Math.hypot(t,o)||1)*(Math.hypot(i,r)||1))}function fn(e){let n=1/0,t=1/0,o=-1/0,i=-1/0;for(let r=0;r<e.length;r+=2)e[r]<n&&(n=e[r]),e[r]>o&&(o=e[r]),e[r+1]<t&&(t=e[r+1]),e[r+1]>i&&(i=e[r+1]);return{minX:n,minY:t,maxX:o,maxY:i}}function hn(e,n){return e.minX<=n.maxX&&e.maxX>=n.minX&&e.minY<=n.maxY&&e.maxY>=n.minY}function tt(e){let n=e>>>0;return()=>{n=n+1831565813>>>0;let t=n;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296}}var dn=0,gn=1,mn=2,pn=3,ot=.3,st=.15,rt=.25,it=.1,at=[0,1,2,3,4,6,8,12,16,24,1/0],bn=[];function yn(e){let n=bn[e];if(n)return n;n=[];let t=(o,i)=>{if(!o.length){n.push(i);return}for(let r=0;r<o.length;r++)t(o.slice(0,r).concat(o.slice(r+1)),i.concat(o[r]))};return t(Array.from({length:e},(o,i)=>i),[]),bn[e]=n,n}var ke=class{constructor(n,t={}){D(this,"g");D(this,"w");D(this,"opts");D(this,"routeIds");D(this,"routeIndex");D(this,"laneBuf");D(this,"laneStart");D(this,"laneCount");D(this,"posBuf");D(this,"lanes");D(this,"pos");D(this,"portAt");D(this,"next");D(this,"portBase");D(this,"portEdge");D(this,"nextStart");D(this,"nextList");D(this,"terms");D(this,"seedPos",[]);D(this,"stability",0);D(this,"stack",[]);D(this,"edgeStamp",new Uint32Array(0));D(this,"nodeStamp",new Uint32Array(0));D(this,"stamp",0);D(this,"nodeCache",new Float64Array(0));D(this,"nodeFresh",new Float64Array(0));D(this,"timings",{greedy:0,anneal:0,align:0,polish:0,descend:0,exact:0,moves:0,candidates:0,exactComponents:0});this.g=n,this.opts=t,this.w={sameSegmentCrossing:t.sameSegmentCrossing??4,diffSegmentCrossing:t.diffSegmentCrossing??1,separation:t.separation??3,periphery:t.periphery??.5,laneChange:t.laneChange??5};let o=new Set;for(let s of n.edges)for(let a of s.routes)o.add(a);this.routeIds=[...o].sort(),this.routeIndex=new Map(this.routeIds.map((s,a)=>[s,a]));let i=this.routeIds.length,r=n.edges.length;this.laneStart=new Int32Array(r+1),this.laneCount=new Int32Array(r);for(let s=0;s<r;s++)this.laneCount[s]=n.edges[s].routes.length,this.laneStart[s+1]=this.laneStart[s]+this.laneCount[s];this.laneBuf=new Int32Array(this.laneStart[r]),this.posBuf=new Int32Array(r*i).fill(-1),this.lanes=n.edges.map(s=>this.laneBuf.subarray(this.laneStart[s.id],this.laneStart[s.id+1])),this.pos=n.edges.map(s=>s.routes.length>1?this.posBuf.subarray(s.id*i,(s.id+1)*i):null),this.portAt=new Int32Array(2*n.edges.length).fill(-1);for(let s of n.nodes)s.ports.forEach((a,c)=>this.portAt[2*a.edge+(a.end==="a"?0:1)]=c);this.next=n.nodes.map(s=>{let a=s.ports.map(()=>[]);for(let c of s.transitions){if(c.from<0||c.to<0||c.from===c.to)continue;let f=this.routeIndex.get(c.route);if(f!==void 0)for(let[m,g]of[[c.from,c.to],[c.to,c.from]]){let h=a[m][f]??(a[m][f]=[]);h.includes(g)||h.push(g)}}return a}),this.portBase=new Int32Array(n.nodes.length+1);for(let s=0;s<n.nodes.length;s++)this.portBase[s+1]=this.portBase[s]+n.nodes[s].ports.length;let u=this.portBase[n.nodes.length];this.portEdge=new Int32Array(u),this.nextStart=new Int32Array(u*i+1);let l=[];for(let s=0;s<n.nodes.length;s++)for(let a=0;a<n.nodes[s].ports.length;a++){let c=this.portBase[s]+a;this.portEdge[c]=n.nodes[s].ports[a].edge;for(let f=0;f<i;f++){let m=this.next[s][a][f];if(m)for(let g of m)l.push(g);this.nextStart[c*i+f+1]=l.length}}this.nextList=Int32Array.from(l),this.terms=this.buildTerms(),this.load()}buildTerms(){let n=this.g,t={kind:[],edge:[],out:[],a:[],b:[],next:[],nextOut:[],aLeft:[]},o=new Int32Array(n.nodes.length+1);n.nodes.forEach((c,f)=>{o[f]=t.kind.length;let m=c.ports.length,g=c.ports.map(d=>{let w=n.edges[d.edge];return d.end==="a"?te(w.coords):oe(w.coords).map(M=>-M)}),h=new Float64Array(m*m);for(let d=0;d<m;d++)for(let w=0;w<m;w++)h[d*m+w]=Pe(g[d],g[w]);for(let d=0;d<m;d++){let w=c.ports[d],M=n.edges[w.edge],k=M.routes.length;if(k<2)continue;let x=w.end==="a"?1:0,p=this.next[f][d],P=M.routes.map(y=>this.routeIndex.get(y));for(let y=0;y<k;y++){let b=P[y],A=p[b];if(!A||!A.length){Ae(t,mn,M.id,x,b,-1,-1,0,0);continue}for(let S=y+1;S<k;S++){let v=P[S],O=p[v];if(!(!O||!O.length))for(let I of A)for(let C of O)if(I===C){if(I<d)continue;let _=c.ports[I];Ae(t,dn,M.id,x,b,v,_.edge,_.end==="a"?1:0,0)}else{let _=h[d*m+I]<h[d*m+C]?1:0;Ae(t,gn,M.id,x,b,v,-1,0,_)}}}for(let y of P){let b=p[y];if(b)for(let A of b){let S=c.ports[A];Ae(t,pn,M.id,x,y,-1,S.edge,S.end==="a"?1:0,0)}}}}),o[n.nodes.length]=t.kind.length;let i=this.routeIds.length,r=t.kind.length,u=new Int32Array(r),l=new Int32Array(r),s=new Int32Array(r),a=new Int32Array(r);for(let c=0;c<r;c++)u[c]=t.edge[c]*i+t.a[c],l[c]=t.edge[c]*i+Math.max(0,t.b[c]),s[c]=Math.max(0,t.next[c])*i+t.a[c],a[c]=Math.max(0,t.next[c])*i+Math.max(0,t.b[c]);return{start:o,kind:Uint8Array.from(t.kind),edge:Int32Array.from(t.edge),out:Uint8Array.from(t.out),a:Int32Array.from(t.a),b:Int32Array.from(t.b),next:Int32Array.from(t.next),nextOut:Uint8Array.from(t.nextOut),aLeft:Uint8Array.from(t.aLeft),posA:u,posB:l,nextA:s,nextB:a}}load(){this.g.edges.forEach((n,t)=>{let o=n.order.length===n.routes.length&&ct(n.order,n.routes)?n.order:n.routes.slice().sort();this.setLanes(t,o.map(i=>this.routeIndex.get(i)))})}store(){this.g.edges.forEach((n,t)=>n.order=Array.from(this.lanes[t],o=>this.routeIds[o]))}setLanes(n,t){let o=this.lanes[n];o.set(t);let i=this.pos[n];if(i)for(let r=0;r<o.length;r++)i[o[r]]=r}nodeCost(n){return this.load(),this.evalNode(n)}totalCost(){return this.load(),this.evalAll()}evalAll(){let n=0;for(let t=0;t<this.g.nodes.length;t++)n+=this.evalNode(t);return n}evalNode(n){let t=this.terms,o=t.edge,i=t.out,r=t.kind,u=t.next,l=t.nextOut,s=t.aLeft,a=t.posA,c=t.posB,f=t.nextA,m=t.nextB,g=this.posBuf,h=this.laneCount,d=this.w.periphery,w=this.w.diffSegmentCrossing,M=this.w.sameSegmentCrossing,k=this.w.separation,x=this.w.laneChange,p=0;for(let P=t.start[n],y=t.start[n+1];P<y;P++){let b=h[o[P]],A=g[a[P]];i[P]||(A=b-1-A);let S=r[P];if(S===mn){A!==0&&A!==b-1&&(p+=d);continue}if(S===pn){let _=h[u[P]],U=g[f[P]];l[P]||(U=_-1-U),A>=0&&U>=0&&(p+=x*Math.abs(A-U)/Math.max(1,b-1));continue}let v=g[c[P]];i[P]||(v=b-1-v);let O=A<v;if(S===gn){s[P]===1!==O&&(p+=w);continue}let I=g[f[P]],C=g[m[P]];if(!l[P]){let _=h[u[P]];I=_-1-I,C=_-1-C}I<C===O?p+=M:Math.abs(A-v)===1&&Math.abs(I-C)!==1&&(p+=k)}return p}edgeLocalCost(n){let t=this.g.edges[n];return(t.a===t.b?this.evalNode(t.a):this.evalNode(t.a)+this.evalNode(t.b))+this.edgePenalty(n)}edgePenalty(n){let t=this.seedPos[n];if(!t)return 0;let o=this.lanes[n],i=0;for(let r=0;r<o.length;r++){let u=t[o[r]];if(!(u<0))for(let l=r+1;l<o.length;l++){let s=t[o[l]];s>=0&&s<u&&i++}}return i*this.stability}optimizeEdge(n){let t=this.lanes[n],o=t.length;if(o<2)return!1;let i=this.edgeLocalCost(n),r=t.slice(),u=i;if(o<=6){let l=t.slice(),s=new Int32Array(o);for(let a of yn(o)){for(let f=0;f<o;f++)s[f]=l[a[f]];this.setLanes(n,s);let c=this.edgeLocalCost(n);(c<u-1e-9||Math.abs(c-u)<1e-9&&lt(s,r))&&(u=c,r=s.slice())}}else{let l=!0;for(;l;){l=!1;for(let s=0;s<o;s++)for(let a=s+1;a<o;a++){let c=t[s],f=t[a];this.swapPair(n,c,f);let m=this.edgeLocalCost(n);m<u-1e-9?(u=m,r=t.slice(),l=!0):this.swapPair(n,c,f)}}}return this.setLanes(n,r),u<i-1e-9}descend(n){let t=!0,o=0;for(;t&&o++<100;){t=!1;for(let i of n.edges)this.optimizeEdge(i)&&(t=!0)}return this.componentCost(n)}componentCost(n){let t=0;for(let o of n.nodes)t+=this.evalNode(o);if(this.seedPos.length)for(let o of n.edges)t+=this.edgePenalty(o);return t}swapAlong(n,t,o,i,r=-1,u=null){let l=this.g,s=this.lanes[n][t],a=this.lanes[n][t+1],c=this.stack,f=this.edgeStamp,{portBase:m,portEdge:g,nextStart:h,nextList:d}=this,w=this.routeIds.length;for(c.length=0,c.push(n);c.length;){let M=c.pop(),k=this.pos[M];if(!k||f[M]===i)continue;f[M]=i;let x=k[s],p=k[a];if(x<0||p<0||Math.abs(x-p)!==1)continue;o.push(M),this.swapPair(M,s,a);let P=l.edges[M];for(let y=0;y<2;y++){if(M===n&&r>=0&&y!==r||M!==n&&u&&u()<st)continue;let b=y===0?P.a:P.b,A=this.portAt[2*M+y];if(A<0)continue;let S=m[b]+A,v=h[S*w+s],O=h[S*w+s+1],I=h[S*w+a],C=h[S*w+a+1];if(!(v===O||I===C))for(let _=v;_<O;_++){let U=d[_];for(let B=I;B<C;B++)if(d[B]===U){c.push(g[m[b]+U]);break}}}}}alignRun(n,t,o,i,r,u,l){let s=this.g,a=this.edgeStamp;a[n]=l;let c=[[t,n,o]];for(let f=0;c.length;f++){let m=[];for(let[g,h,d]of c){let w=this.pos[h],M=this.pos[g];if(a[g]===l||!w||!M||s.edges[g].a===s.edges[g].b||s.edges[h].a===s.edges[h].b)continue;a[g]=l;let k=s.edges[h].a===d,x=s.edges[g].a===d,p=this.portAt[2*g+(x?0:1)],P=this.next[d][this.portAt[2*h+(k?0:1)]],y=this.lanes[h],b=this.lanes[g],A=[];for(let I=0;I<y.length;I++){let C=y[k?I:y.length-1-I];M[C]>=0&&P[C]?.includes(p)&&A.push(C)}if(A.length<2)continue;A.reverse();let S=[];for(let I=0;I<b.length;I++){let C=x?I:b.length-1-I;A.includes(b[C])&&S.push(C)}if(S.every((I,C)=>b[I]===A[C]))continue;r.push(g),u.push(b.slice());let v=b.slice();if(S.forEach((I,C)=>v[I]=A[C]),this.setLanes(g,v),f>=i)continue;let O=x?s.edges[g].b:s.edges[g].a;for(let I of s.nodes[O].ports)I.edge!==g&&a[I.edge]!==l&&m.push([I.edge,g,O])}c=m}}alignSwaps(n,t){let o=this.g,i=this.terms,r=this.nodeCache,u=this.nodeStamp;for(let m of n.nodes)r[m]=this.evalNode(m);let l=[],s=[],a=[],c=[],f=(m,g,h,d,w)=>{let M=++this.stamp;if(l.length=0,s.length=0,this.alignRun(m,g,h,d,l,s,M),!l.length)return 0;a.length=0,c.length=0;for(let x of l)for(let p of[o.edges[x].a,o.edges[x].b])u[p]!==M&&(u[p]=M,a.push(p));let k=0;for(let x of a){let p=this.evalNode(x);c.push(p),k+=p-r[x]}if(this.stability>0){let x=l.map(p=>this.lanes[p].slice());for(let p of l)k+=this.edgePenalty(p);l.forEach((p,P)=>this.setLanes(p,s[P]));for(let p of l)k-=this.edgePenalty(p);l.forEach((p,P)=>this.setLanes(p,x[P]))}return w?a.forEach((x,p)=>r[x]=c[p]):l.forEach((x,p)=>this.setLanes(x,s[p])),k};for(let m=0;m<100;m++){let g=!1,h=new Set;for(let d of n.nodes)for(let w=i.start[d];w<i.start[d+1];w++){if(i.kind[w]!==dn)continue;let M=i.edge[w],k=i.next[w],x=`${d}:${M}:${k}`;if(h.has(x))continue;let p=this.pos[M],P=this.pos[k],y=p[i.a[w]]<p[i.b[w]]==(i.out[w]===1),b=P[i.a[w]]<P[i.b[w]]==(i.nextOut[w]===1);if(y!==b)continue;h.add(x);let A=-1e-9,S=null;for(let[v,O]of[[M,k],[k,M]]){let I=-1;for(let C of at){let _=f(v,O,d,C,!1);if(l.length===I)break;I=l.length,_<A&&(A=_,S=[v,O,d,C])}}if(S){f(S[0],S[1],S[2],S[3],!0);for(let v of l)t.push(v);g=!0}}if(!g)return}}swapDelta(n,t,o,i,r,u){let l=this.g,s=this.lanes[n][t],a=this.lanes[n][t+1],c=++this.stamp,f=this.nodeStamp;r.length=0,this.swapAlong(n,t,r,c,o,i),u.length=0;for(let g of r){let h=l.edges[g];f[h.a]!==c&&(f[h.a]=c,u.push(h.a)),f[h.b]!==c&&(f[h.b]=c,u.push(h.b))}let m=0;for(let g of u)this.nodeFresh[g]=this.evalNode(g),m+=this.nodeFresh[g]-this.nodeCache[g];if(this.stability>0)for(let g of r){let h=this.seedPos[g];if(!h||h[s]<0||h[a]<0)continue;let d=this.pos[g];m+=d[s]<d[a]==h[s]<h[a]?-this.stability:this.stability}return m}swapPair(n,t,o){let i=this.pos[n],r=this.lanes[n],u=i[t],l=i[o];r[u]=o,r[l]=t,i[t]=l,i[o]=u}anneal(n,t,o,i){let r=n.edges;if(t<=0)return;let u=5,s=Math.pow(.3/u,1/t),a=this.nodeCache,c=this.nodeFresh;for(let M of n.nodes)a[M]=this.evalNode(M);let f=[],m=[],g=0,h=0,d=null,w=u;for(let M=0;M<t;M++,w*=s){let k=r[Math.floor(o()*r.length)],x=Math.floor(o()*(this.lanes[k].length-1)),p=this.lanes[k][x],P=this.lanes[k][x+1],y=i&&o()<ot?o()<.5?0:1:-1,b=this.swapDelta(k,x,y,y>=0?o:null,f,m);if(b<=0||o()<Math.exp(-b/w)){for(let A of m)a[A]=c[A];if(g+=b,i&&g<h-1e-9)if(h=g,!d)d=r.map(A=>this.lanes[A].slice());else for(let A=0;A<r.length;A++)d[A].set(this.lanes[r[A]])}else for(let A of f)this.swapPair(A,p,P)}d&&h<g-1e-9&&r.forEach((M,k)=>this.setLanes(M,d[k]))}descendSwaps(n,t,o){let i=this.nodeCache,r=this.nodeFresh;for(let s of n.nodes)i[s]=this.evalNode(s);let u=[],l=[];for(let s of n.edges)if(!(t&&!t[s]))for(let a=0;a+1<this.lanes[s].length;a++){let c=this.lanes[s][a],f=this.lanes[s][a+1];if(this.swapDelta(s,a,-1,null,u,l)<-1e-9){for(let g of l)i[g]=r[g];for(let g of u)o.push(g)}else for(let g of u)this.swapPair(g,c,f)}}polish(n,t,o){let i=t?this.beside(t):null,r=o;for(let u=0;u<200;u++){let l=[];for(let s of n.edges)(!i||i[s])&&this.optimizeEdge(s)&&l.push(s);if(this.descendSwaps(n,r?null:i,l),r=!1,!l.length)return;i=this.beside(l)}}beside(n){let t=this.g,o=new Uint8Array(t.edges.length);for(let i of n)for(let r of[t.edges[i].a,t.edges[i].b])for(let u of t.nodes[r].ports)o[u.edge]=1;return o}solveExact(n,t){let o=[],i=1;for(let a of n.edges){let c=this.lanes[a].length;if(c<2||c>6)return null;let f=yn(c);if(i>t/f.length)return null;i*=f.length,o.push(f)}if(i<2)return null;let r=n.edges.map(a=>this.lanes[a].slice()),u=r.map(a=>a.slice()),l=1/0,s=a=>{if(a===n.edges.length){let g=this.componentCost(n);if(g<l-1e-12){l=g;for(let h=0;h<r.length;h++)u[h].set(this.lanes[n.edges[h]])}return}let c=n.edges[a],f=r[a],m=new Int32Array(f.length);for(let g of o[a]){for(let h=0;h<f.length;h++)m[h]=f[g[h]];this.setLanes(c,m),s(a+1)}};s(0);for(let a=0;a<r.length;a++)this.setLanes(n.edges[a],u[a]);return l}components(){let n=this.g,t=n.edges.length,o=new Int32Array(t);for(let l=0;l<t;l++)o[l]=l;let i=l=>{for(;o[l]!==l;)l=o[l]=o[o[l]];return l};for(let l of n.nodes){let s=-1;for(let a of l.ports)this.lanes[a.edge].length<2||(s<0?s=a.edge:o[i(a.edge)]=i(s))}let r=new Map;for(let l=0;l<t;l++){if(this.lanes[l].length<2)continue;let s=i(l),a=r.get(s);a||r.set(s,a={edges:[],nodes:[]}),a.edges.push(l)}let u=[...r.values()];for(let l of u){let s=new Set;for(let a of l.edges)s.add(n.edges[a].a),s.add(n.edges[a].b);l.nodes=[...s].sort((a,c)=>a-c)}return u.sort((l,s)=>s.edges.length-l.edges.length||l.edges[0]-s.edges[0])}solve(){if(this.timings={greedy:0,anneal:0,align:0,polish:0,descend:0,exact:0,moves:0,candidates:0,exactComponents:0},this.opts.greedyOnly)return this.pass(null,0,"first",!0);let n=this.opts.initial;if(n&&n.size>0)return this.pass(n,this.opts.stability??1,"seeded");this.pass(null,0,"first");let t=new Map;for(let o of this.g.edges)o.routes.length>1&&t.set(o.id,o.order.slice());return this.pass(t,rt,"second")}pass(n,t,o,i=!1){let r=performance.now(),u=this.g,l=tt(this.opts.seed??42),s=!!n;this.seedPos=u.edges.map(()=>null),this.stability=s?t:0;for(let M of u.edges){let k=n?.get(M.id)?.filter(x=>M.routes.includes(x));if(!k||!k.length){M.order=M.routes.slice().sort();continue}if(M.order=k.concat(M.routes.filter(x=>!k.includes(x)).sort()),M.routes.length>1){let x=new Int32Array(this.routeIds.length).fill(-1);k.forEach((p,P)=>x[this.routeIndex.get(p)]=P),this.seedPos[M.id]=x}}this.load(),this.edgeStamp=new Uint32Array(u.edges.length),this.nodeStamp=new Uint32Array(u.nodes.length),this.nodeCache=new Float64Array(u.nodes.length),this.nodeFresh=new Float64Array(u.nodes.length),this.stamp=0;let a=new Set(s?u.edges.map(M=>M.id):[]),c=u.edges.slice().sort((M,k)=>k.routes.length-M.routes.length||M.id-k.id),f=[];for(let M of c)if(!a.has(M.id))for(f.push(M.id);f.length;){let k=f.shift();if(a.has(k))continue;a.add(k),this.optimizeEdge(k);let x=u.edges[k];for(let p of[x.a,x.b])for(let P of u.nodes[p].ports)a.has(P.edge)||f.push(P.edge)}let m=this.timings;if(m.greedy+=performance.now()-r,i)return this.store(),this.evalAll();let g=this.components(),h=g.reduce((M,k)=>M+k.edges.length,0),d=this.opts.annealMoves??Math.max(1e4,50*h);o!=="second"&&(m.candidates+=h);let w=this.opts.exactComponents??0;for(let M of g){if(o==="first"&&!s&&w>0){let b=performance.now(),A=this.solveExact(M,w);if(m.exact+=performance.now()-b,A!==null){m.exactComponents++;continue}}let k=performance.now(),x=1/0,p=[];s&&(x=o==="second"?this.componentCost(M):this.descend(M),p=M.edges.map(b=>this.lanes[b].slice())),m.descend+=performance.now()-k,k=performance.now();let P=[];if(o==="second")this.stability=it,this.alignSwaps(M,P),this.stability=t,m.align+=performance.now()-k;else{if(x>0){let b=Math.ceil(d*M.edges.length/h);m.moves+=b,this.anneal(M,b,l,o==="seeded")}m.anneal+=performance.now()-k}k=performance.now(),o==="second"?(this.polish(M,P,!0),m.polish+=performance.now()-k):o==="seeded"&&(this.polish(M,null,!0),m.polish+=performance.now()-k),k=performance.now();let y=o==="second"?this.componentCost(M):this.descend(M);y<x-1e-9?(x=y,p=M.edges.map(b=>this.lanes[b].slice())):p.forEach((b,A)=>this.setLanes(M.edges[A],b)),m.descend+=performance.now()-k}return this.store(),this.evalAll()}};function Ae(e,n,t,o,i,r,u,l,s){e.kind.push(n),e.edge.push(t),e.out.push(o),e.a.push(i),e.b.push(r),e.next.push(u),e.nextOut.push(l),e.aLeft.push(s)}function ct(e,n){if(e.length!==n.length)return!1;let t=new Set(e);return n.every(o=>t.has(o))}function lt(e,n){for(let t=0;t<e.length;t++){if(e[t]<n[t])return!0;if(e[t]>n[t])return!1}return!1}function Mn(e,n){return(e.length-1)/2-e.indexOf(n)}function wn(e,n={}){let t=n.maxDrift??.5,o=n.driftWeight??.001,i=n.iterations??60,r=e.edges.length,u=new Float64Array(r),l=e.edges.map(()=>[]);for(let m of e.nodes)for(let g of m.transitions){if(g.from<0||g.to<0)continue;let h=m.ports[g.from],d=m.ports[g.to],w=e.edges[h.edge],M=e.edges[d.edge];if(w===M)continue;let k=h.end==="b"?1:-1,x=d.end==="a"?1:-1,p=Mn(w.order,g.route),P=Mn(M.order,g.route);l[w.id].push({other:M.id,coef:x/k,constant:(x*P-k*p)/k}),l[M.id].push({other:w.id,coef:k/x,constant:(k*p-x*P)/x})}let s=m=>Math.max(-t,Math.min(t,m)),a=new Uint8Array(r),c=[],f=Array.from({length:r},(m,g)=>g).sort((m,g)=>e.edges[g].routes.length-e.edges[m].routes.length);for(let m of f)if(!(a[m]||!l[m].length)){a[m]=1,u[m]=0,c.length=0,c.push(m);for(let g=0;g<c.length;g++){let h=c[g];for(let d of l[h])a[d.other]||(a[d.other]=1,u[d.other]=s((u[h]-d.constant)/d.coef),c.push(d.other))}}for(let m=0;m<i;m++){let g=0;for(let h=0;h<r;h++){let d=l[h];if(!d.length){u[h]=0;continue}let w=d.map(P=>({v:P.coef*u[P.other]+P.constant,w:1}));w.push({v:0,w:o}),w.sort((P,y)=>P.v-y.v);let M=w.reduce((P,y)=>P+y.w,0),k=0,x=0;for(let P of w)if(k+=P.w,k>=M/2){x=P.v;break}let p=s(x);g+=Math.abs(p-u[h]),u[h]=p}if(g<1e-9)break}e.edges.forEach((m,g)=>m.baseline=u[g])}var ut=1/5,xn=-.5,Le=2,ft=.15,ht=.1,Pn=.01;function dt(e,n,t,o,i){let r=e.length,u=16;for(;u<2*r;)u*=2;let l=(h,d)=>(Math.imul(h,73856093)^Math.imul(d,19349663))&u-1,s=new Int32Array(r),a=new Int32Array(u+1);for(let h=0;h<r;h++)s[h]=l(Math.floor(e[h]/t),Math.floor(n[h]/t)),a[s[h]+1]++;for(let h=0;h<u;h++)a[h+1]+=a[h];let c=new Int32Array(r),f=a.slice(0,u);for(let h=0;h<r;h++)c[f[s[h]]++]=h;let m=t*t,g=new Int32Array(9);for(let h=0;h<r-o;h++){let d=Math.floor(e[h]/t),w=Math.floor(n[h]/t),M=0;for(let k=w-1;k<=w+1;k++)for(let x=d-1;x<=d+1;x++){let p=l(x,k),P=!1;for(let y=0;y<M;y++)g[y]===p&&(P=!0);if(!P){g[M++]=p;for(let y=a[p+1]-1;y>=a[p];y--){let b=c[y];if(b-h<o)break;let A=e[b]-e[h],S=n[b]-n[h],v=A*A+S*S;v<m&&i(h,b,v)}}}}}var gt=1;function vn(e,n,t,o){let i=e.length/2;if(i<3||!(n>=gt))return e;let r=Math.PI/2*n,u=0;for(let L=2;L<e.length;L+=2)u+=Math.hypot(e[L]-e[L-2],e[L+1]-e[L-1]);if(u-t-o<=r)return e;{let L=0,F=0,R=0,V=Math.atan2(e[3]-e[1],e[2]-e[0]);for(let E=4;E<e.length;E+=2){let T=Math.atan2(e[E+1]-e[E-1],e[E]-e[E-2]),N=T-V;N>Math.PI?N-=2*Math.PI:N<-Math.PI&&(N+=2*Math.PI),L+=N,L<F&&(F=L),L>R&&(R=L),V=T}if(R-F<Math.acos(xn))return e}let l=Math.max(2,Math.ceil(u/(n*ut))),s=u/l,a=l+1,c=new Float64Array(a),f=new Float64Array(a);{let L=1,F=0,R=Math.hypot(e[2]-e[0],e[3]-e[1]);for(let V=0;V<a;V++){let E=V===l?u:V*s;for(;L<i-1&&E>F+R;)F+=R,L++,R=Math.hypot(e[L*2]-e[L*2-2],e[L*2+1]-e[L*2-1]);let T=R>0?Math.min(1,(E-F)/R):0;c[V]=e[L*2-2]+(e[L*2]-e[L*2-2])*T,f[V]=e[L*2-1]+(e[L*2+1]-e[L*2-1])*T}}let m=new Uint8Array(a),g=[];if(dt(c,f,n,Math.floor(r/s)+1,(L,F,R)=>{let V=Math.max(0,L-Le),E=Math.min(a-1,L+Le),T=Math.max(0,F-Le),N=Math.min(a-1,F+Le),G=c[E]-c[V],j=f[E]-f[V],X=c[N]-c[T],z=f[N]-f[T];if(G*X+j*z>xn*Math.hypot(G,j)*Math.hypot(X,z))return;let W=c[F]-c[L],$=f[F]-f[L];g.push(L,F,R),m[L]|=G*$-j*W>0?1:2,m[F]|=z*W-X*$>0?1:2}),!g.length)return e;let h=[];for(let L=0;L<g.length;L+=3)h.push(L);h.sort((L,F)=>g[L+2]-g[F+2]);let d=n*n,w=(L,F)=>(c[L]-c[F])*(c[L]-c[F])+(f[L]-f[F])*(f[L]-f[F]),M=new Uint8Array(a),k=[];for(let L of h){let F=g[L],R=g[L+1];if(M[F]===1||M[R]===1||M[F]&&M[R])continue;let V=F,E=R,T=-1;for(;;){if(R-F<=2){T=F+R>>1;break}let z=w(F+1,R-1),W=w(F+1,R),$=w(F,R-1),Z=Math.min(z,W,$);if(Z>=d)break;z===Z?(F++,R--):W===Z?F++:R--}T>=0&&(F=T-1,R=T+1);let N={ai:[],bi:[],tip:T},G=F<0||R>a-1;for(;!G;){if(M[F]===1||M[R]===1){G=!0;break}N.ai.push(F),N.bi.push(R);let z=F>0&&R<a-1?w(F-1,R+1):1/0,W=F>0?w(F-1,R):1/0,$=R<a-1?w(F,R+1):1/0,Z=Math.min(z,W,$);if(Z>=d)break;z===Z?(F--,R++):W===Z?F--:R++}if(G||!N.ai.length){M[V]||(M[V]=2),M[E]||(M[E]=2);continue}let j=N.ai[N.ai.length-1],X=N.bi[N.bi.length-1];T>=0?M.fill(1,j,X+1):(M.fill(1,j,N.ai[0]+1),M.fill(1,N.bi[0],X+1)),k.push(N)}let x=n/2,p=L=>{let F=L*s,R=Math.min((F-t)/n,(u-F-o)/n);return R<=0?0:R>=1?1:R*R*(3-2*R)},P=new Float64Array(a),y=new Float64Array(a),b=new Uint8Array(a),A=!1;for(let L of k){let F=!1;for(let V=0;V<L.ai.length&&!F;V++)F=m[L.ai[V]]===3||m[L.bi[V]]===3;if(F)continue;let R=0;if(L.tip>=0){let V=c[L.tip],E=f[L.tip],T=0,N=V,G=E,j=0;for(;T<L.ai.length;T++){let Y=(c[L.ai[T]]+c[L.bi[T]])/2,q=(f[L.ai[T]]+f[L.bi[T]])/2,ae=Math.hypot(Y-V,q-E);if(ae>=x){let fe=(x-j)/(ae-j);N+=(Y-N)*fe,G+=(q-G)*fe;break}N=Y,G=q,j=ae}if(T>=L.ai.length||p(L.ai[T])<1||p(L.bi[T])<1)continue;let X=L.ai[T],z=L.bi[T],W=Math.hypot(c[X]-c[z],f[X]-f[z])/2;if(W<1e-6)continue;let $=(c[X]-c[z])/(2*W),Z=(f[X]-f[z])/(2*W),be=($*(E-G)-Z*(V-N)>0?1:-1)*Math.PI,Te=Math.atan2(Z,$);for(let Y=X;Y<=z;Y++){let q=Te+be*(Y-X)/(z-X);P[Y]=N+Math.cos(q)*x-c[Y],y[Y]=G+Math.sin(q)*x-f[Y],b[Y]=1}A=!0,R=T+1}for(let V=R;V<L.ai.length;V++){let E=L.ai[V],T=L.bi[V],N=Math.hypot(c[E]-c[T],f[E]-f[T]);if(N>=n||N<1e-6)continue;let G=(n-N)/2,j=(c[E]-c[T])/N,X=(f[E]-f[T])/N;!b[E]&&Math.hypot(P[E],y[E])<G&&(P[E]=j*G,y[E]=X*G),!b[T]&&Math.hypot(P[T],y[T])<G&&(P[T]=-j*G,y[T]=-X*G),A=!0}}if(!A)return e;let S=Math.max(1,Math.round(ft*n/s)),v=Float64Array.from(P),O=Float64Array.from(y);for(let L of[v,O])for(let F=0;F<2;F++){let R=Float64Array.from(L),V=0;for(let E=-S;E<=S;E++)V+=R[Math.min(a-1,Math.max(0,E))];for(let E=0;E<a;E++)L[E]=V/(2*S+1),V+=R[Math.min(a-1,E+S+1)]-R[Math.max(0,E-S)]}for(let L=0;L<a;L++){if(b[L])continue;let F=Math.hypot(P[L],y[L]),R=Math.hypot(v[L],O[L]),V=R>1e-9?Math.max(F,R)/R:0;P[L]=v[L]*V,y[L]=O[L]*V}let I=new Uint8Array(a);for(let L=0;L<a;L++){let F=p(L);if(Math.abs(P[L]*F)<Pn&&Math.abs(y[L]*F)<Pn){P[L]=y[L]=0;continue}P[L]*=F,y[L]*=F,I.fill(1,Math.max(0,L-1),Math.min(a,L+2))}let C=[],_=0,U=0,B=L=>{for(;_<i;_++){if(_>0){let R=Math.hypot(e[_*2]-e[_*2-2],e[_*2+1]-e[_*2-1]);if(U+R>L)return;U+=R}let F=Math.min(a-1,Math.floor(U/s));!I[F]&&!I[Math.min(a-1,F+1)]&&C.push(e[_*2],e[_*2+1])}};for(let L=0;L<a;L++){if(!I[L])continue;B(L*s);let F=[];for(;L<a&&I[L];L++)F.push(c[L]+P[L],f[L]+y[L]);for(let R of we(F,ht))C.push(R)}return B(1/0),C}var mt=16,pt=1e3,bt=1,yt=.001,An=new WeakMap;function kn(e,n){let t=Mt(e).order;if(!t.length)return n;let o=new Set(t),i=0;return n.map(r=>o.has(r)?t[i++]:r)}function Mt(e){let n="";for(let i of e.edges)i.order.length>1&&(n+=`${i.id}:${i.order.join(",")};`);let t=An.get(e);if(t&&t.signature===n)return t;let o={signature:n,order:wt(e)};return An.set(e,o),o}function wt(e){let n=[],t=[],o=new Map;for(let h of e.nodes){if(h.ports.length<2)continue;let w=h.ports.map(y=>{let b=e.edges[y.edge];return y.end==="a"?te(b.coords):oe(b.coords).map(A=>-A)}),M=(y,b)=>Pe(w[y],w[b]),k=(y,b)=>{let A=h.ports[y],S=e.edges[A.edge].order,v=S.indexOf(b);return A.end==="a"?v:S.length-1-v},x=h.transitions.filter(y=>y.from>=0&&y.to>=0&&y.from!==y.to),p=new Map;for(let y of x){let b=Math.min(y.from,y.to),A=Math.max(y.from,y.to),S=`${b}:${A}`,v=p.get(S);v||p.set(S,v={u:b,v:A,routes:[]}),v.routes.includes(y.route)||v.routes.push(y.route)}for(let y of p.values())if(!(y.routes.length<2))for(let b of x){if(y.routes.includes(b.route))continue;let A=[b.from,b.to].filter(v=>v===y.u||v===y.v),S=[];if(A.length){if(A.length===1){let v=A[0],O=b.from===v?b.to:b.from,I=y.u===v?y.v:y.u,C=M(v,O)<M(v,I),_=k(v,b.route);S=y.routes.filter(U=>_<k(v,U)!==C)}}else{let v=M(y.u,y.v);M(y.u,b.from)<v!=M(y.u,b.to)<v&&(S=y.routes)}S.length>1&&n.push({group:S,across:b.route})}let P=new Set(x.map(y=>y.route));h.ports.forEach((y,b)=>{for(let A of e.edges[y.edge].routes){if(x.some(v=>v.route===A&&(v.from===b||v.to===b)))continue;let S=!1;for(let v of P)v===A||!h.ports.some((O,I)=>I!==b&&e.edges[O.edge].routes.includes(v))||(t.push([A,v]),S=!0);S&&o.set(A,(o.get(A)??0)+1)}})}if(!n.length)return[];let i=new Set;for(let h of n){i.add(h.across);for(let d of h.group)i.add(d)}if(i.size>mt)return[];let r=[...i].sort((h,d)=>(o.get(d)??0)-(o.get(h)??0)||(h<d?-1:h>d?1:0)),u=new Map(r.map((h,d)=>[h,d])),l=r.length,s=r.map(()=>[]);for(let h of n){let d=0;for(let M of h.group)d|=1<<u.get(M);let w=s[u.get(h.across)];w.includes(d)||w.push(d)}let a=r.map(()=>0);for(let[h,d]of t){let w=u.get(h),M=u.get(d);w!==void 0&&M!==void 0&&(a[w]|=1<<M)}let c=(1<<l)-1,f=new Float64Array(c+1).fill(1/0),m=new Int8Array(c+1).fill(-1);f[0]=0;for(let h=0;h<c;h++){if(f[h]===1/0)continue;let d=0;for(let w=h;w;w&=w-1)d++;for(let w=0;w<l;w++){if(h&1<<w)continue;let M=f[h]+Math.abs(w-d)*yt;for(let x of s[w]){let p=h&x;p&&p!==x&&(M+=pt)}for(let x=h&a[w];x;x&=x-1)M+=bt;let k=h|1<<w;M<f[k]-1e-12&&(f[k]=M,m[k]=w)}}let g=[];for(let h=c;h;h^=1<<m[h])g.push(r[m[h]]);return g.reverse()}var En=.25,On=.25,Ln=.6,xt=.001,Pt=.42,vt=1.5,Sn=.4,At=12,kt=6;var Lt=96,St=4,It=1.5,Ct=60,Fn=1.5,Et=60,Ot=1.5,Ft=1,Rn=3,me=class{constructor(){D(this,"state",null)}clear(){this.state=null}stateFor(n,t,o,i,r,u,l,s,a){let c=this.state;return c&&c.graph===n&&c.zoom===t&&c.spacing===o.spacing&&c.width===o.width&&c.casing===o.casingWidth&&c.smooth===i&&c.openFolds===r&&c.laneStyle===u&&c.mergeBelow===l&&c.mergeChange===s&&c.mergeMax===a?c:this.state=Nn(n,t,o,i,r,u,l,s,a)}};function Rt(e,n){Tt(e);let t=e(n),o=(i,r)=>typeof i=="number"&&Number.isFinite(i)&&i>=r;if(!t||!o(t.spacing,0)||!o(t.width,0)||!o(t.casingWidth,0)||t.spacing===0||t.width===0){let i=t&&typeof t=="object"?JSON.stringify({spacing:t.spacing,width:t.width,casingWidth:t.casingWidth},(r,u)=>u===void 0?"undefined":typeof u=="number"&&!Number.isFinite(u)?String(u):u):String(t);throw new TypeError(`maplibre-gl-lanes: \\`sizes(${n})\\` must return {spacing, width, casingWidth} as finite numbers in px, with spacing and width above 0; got ${i}`)}return t}function Tt(e){if(typeof e!="function")throw new TypeError("maplibre-gl-lanes: `sizes` must be a function of the zoom that returns {spacing, width, casingWidth}")}function Nt(e,n){if(e.length<4)return null;let t=.01,o=-.25,i=!1;for(let s=2;s<e.length;s+=2)if(Math.hypot(e[s]-e[s-2],e[s+1]-e[s-1])<t){i=!0;break}if(!i)for(let s=2;s<e.length-2;s+=2){let a=e[s]-e[s-2],c=e[s+1]-e[s-1],f=e[s+2]-e[s],m=e[s+3]-e[s+1],g=Math.hypot(a,c),h=Math.hypot(f,m);if(!(g<t||h<t)&&(a*f+c*m)/(g*h)<o){i=!0;break}}if(!i)return null;let r=[],u=[],l=!1;for(let s=0;s<e.length;s+=2){let a=e[s],c=e[s+1],f=s+1<n.length?n[s]:a,m=s+1<n.length?n[s+1]:c;if(r.length>=2){let h=r[r.length-2],d=r[r.length-1];if(Math.hypot(a-h,c-d)<t){l=!0;continue}}let g=!1;for(;r.length>=4;){let h=r.length,d=r[h-4],w=r[h-3],M=r[h-2],k=r[h-1],x=M-d,p=k-w,P=a-M,y=c-k,b=Math.hypot(x,p),A=Math.hypot(P,y);if(b<t||A<t)break;if((x*P+p*y)/(b*A)<o){if(r.length-=2,u.length-=2,l=!0,r.length>=2){let v=r[r.length-2],O=r[r.length-1];if(Math.hypot(a-v,c-O)<t){l=!0,g=!0;break}}continue}break}g||(r.push(a,c),u.push(f,m))}return l?[r,u]:null}function Tn(e,n,t,o={}){let i=performance.now(),r=o.smooth??!0,u=o.openFolds??!0,l=o.laneStyle??null,s=o.mergeBelowBundleWidths??1,a=o.mergeLaneChangeFactor??1,c=o.mergeMaxEdgePx??Lt,f=Rt(t,n),m=o.cache?o.cache.stateFor(e,n,f,r,u,l,s,a,c):Nn(e,n,f,r,u,l,s,a,c),g=o.bounds??null,h=o.routes?new Set(o.routes):null,d=new Uint8Array(e.edges.length);for(let p of e.edges){if(!g){d[p.id]=1;continue}p.bounds||(p.bounds=fn(p.coords)),d[p.id]=hn(p.bounds,g)?1:0}let w=[],M=new Map,k=0,x=0;for(let p of e.edges)if(!(!d[p.id]||m.short[p.id])){x++;for(let P of p.routes){if(h&&!h.has(P))continue;let y=Ee(m,p.id,P);y&&(M.set(re(m,p.id,P),y),k+=y.coords.length/2,w.push(y))}}for(let p=0;p<m.junctions.length;p++){if(!In(m.junctions[p],d))continue;let P=Ge(m,p).tails;for(let y of P){let b=y.tail;if(!(!d[y.port.edge]&&!b.edges.some(A=>d[A.edge]))&&($e(m,y),!(y.mode!==1||h&&!h.has(b.route))))for(let A of y.slide)k+=A.coords.length/2,w.push(A)}for(let y of P)if(!(y.mode===1||h&&!h.has(y.tail.route)))for(let{edge:b}of y.tail.edges){let A=re(m,b,y.tail.route);if(!d[b]||M.has(A))continue;let S=Ee(m,b,y.tail.route);S&&(M.set(A,S),k+=S.coords.length/2,w.push(S))}for(let y of m.junctions[p].islands)if(!(h&&!h.has(y.route)||!y.steps.some(b=>d[b.edge])))for(let b of Un(m,y)){if(b.kind==="lane"){let A=re(m,b.edge,y.route);if(M.has(A))continue;M.set(A,b)}k+=b.coords.length/2,w.push(b)}}for(let p=0;p<m.junctions.length;p++)if(In(m.junctions[p],d)){for(let P of Ge(m,p).groups)if(!(!d[P.edgeU]||!d[P.edgeV])){Bn(m,P);for(let y of P.members)if(!(y.plan?.mode===1||h&&!h.has(y.route)))for(let b of m.connPaths.get(y.key)??[])k+=b.coords.length/2,w.push(b)}}for(let p=w.length-1;p>=0;p--){let P=w[p],y=Nt(P.coords,P.anchors);if(y){if(y[0].length<4){w.splice(p,1);continue}P.coords=y[0],P.anchors=y[1]}}k=w.reduce((p,P)=>p+P.coords.length/2,0);for(let p of w)p.look.dash&&!m.phased.has(p.route)&&(Bt(m,p.route),m.phased.add(p.route));return{zoom:n,scale:m.scale,paths:w,drawOrder:m.drawOrder,bounds:g,mergedEdges:m.mergedEdges,stats:{edges:e.edges.length,edgesBuilt:x,edgesMerged:m.mergedEdges.length,nodes:e.nodes.length,vertices:k,ms:performance.now()-i}}}function Nn(e,n,t,o,i,r,u,l,s){let{spacing:a,width:c,casingWidth:f}=t,m=512*Math.pow(2,n),g=e.edges.length,h=new Map;for(let E of e.routes.keys())h.set(E,h.size);for(let E of e.edges)for(let T of E.routes)h.has(T)||h.set(T,h.size);let d=Math.max(1,h.size),w=new Float64Array(g*d);for(let E of e.edges){let T=E.order.length;for(let N=0;N<T;N++){let G=h.get(E.order[N]);G!==void 0&&(w[E.id*d+G]=((T-1)/2-N+(E.baseline??0))*a)}}let M=new Array(g),k=new Float64Array(g),x=new Array(g),p=new Array(g);for(let E of e.edges){let T=((E.routes.length-1)/2+Math.abs(E.baseline??0))*a;E.simplifyRank||(E.simplifyRank=tn(E.coords));let N=on(E.coords,E.simplifyRank,Math.max(En,On*T)/m);for(let G=0;G<N.length;G++)N[G]*=m;M[E.id]=N,k[E.id]=H(N),x[E.id]=te(N),p[E.id]=oe(N).map(G=>-G)}let P=E=>(E.routes.length-1)/2*a+c/2+f,y=(E,T,N)=>{let G=w[E.id*d+h.get(T)];return N?G:-G},b=new Uint8Array(g),A=E=>e.nodes[E].ports.length,S=new Float64Array(e.nodes.length);for(let E of e.nodes){let T=0;for(let N of E.ports)T=Math.max(T,e.edges[N.edge].routes.length);S[E.id]=T*a}let v=[],O=new Float64Array(2*g),I=new Float64Array(2*g),C=new Uint8Array(2*g*d);for(let E=0;E<St;E++){v=Xt(e,b,k,x,p,P),{need:O,change:I,continues:C}=Wt(e,v,y,a,h,d);let T=!1;for(let N of e.edges){if(b[N.id]||N.a===N.b||A(N.a)<2||A(N.b)<2)continue;let G=k[N.id];G>s||(G<u*Math.max(S[N.a],S[N.b])||G<l*(I[2*N.id]+I[2*N.id+1]))&&(b[N.id]=1,T=!0)}if(!T)break}let _=new Float64Array(g),U=new Float64Array(g),B=[];for(let E of e.edges){if(b[E.id]){B.push(E.id);continue}let T=k[E.id]*Pt;_[E.id]=Math.min(O[2*E.id],T),U[E.id]=Math.min(O[2*E.id+1],T)}let L=new Map,F=(E,T,N)=>{for(let G of E.ports)if(G.edge!==T){for(let j of e.edges[G.edge].routes)if(j!==N)return!0}return!1};for(let E of e.edges)if(!b[E.id])for(let T of E.routes){let N=h.get(T);for(let G=0;G<2;G++){let j=e.nodes[G===0?E.a:E.b];!C[(2*E.id+G)*d+N]&&F(j,E.id,T)&&L.set(T,(L.get(T)??0)+1)}}let R=kn(e,[...e.routes.keys()].sort((E,T)=>(L.get(T)??0)-(L.get(E)??0)||(E<T?-1:E>T?1:0)));return{graph:e,zoom:n,scale:m,spacing:a,width:c,casing:f,smooth:o,openFolds:i,laneStyle:r,mergeBelow:u,mergeChange:l,mergeMax:s,looks:new Map,routeIndex:h,routeCount:d,offsets:w,simplePx:M,edgeLen:k,dirA:x,dirB:p,short:b,junctions:v,groups:new Array(v.length),tails:new Array(v.length),continues:C,frontA:_,frontB:U,mergedEdges:B,drawOrder:R,preparedPx:new Array(g),lanes:new Array(g*d),lanePaths:new Array(g*d),connPaths:new Map,phased:new Set}}function In(e,n){for(let t of e.edges)if(n[t])return!0;return!1}function Ge(e,n){let t=e.groups[n];if(t)return{groups:t,tails:e.tails[n]};let o=e.junctions[n],i=new Map,r=[];for(let s of o.transitions){let a=o.ports[s.u],c=o.ports[s.v],f=ie(e,a.edge,s.route,a.end==="b"),m=ie(e,c.edge,s.route,c.end==="a"),g=`${a.edge}:${c.edge}:${(f-m).toFixed(3)}`,h=i.get(g);h||(h={edgeU:a.edge,edgeV:c.edge,members:[]},i.set(g,h),r.push(h)),h.members.push({route:s.route,key:ge(e,s.route,a.edge,a.end,c.edge,c.end),pu:a,pv:c,lateral:f,lateralOut:m,via:s.via})}let u=new Map;for(let s of r)for(let a of s.members)for(let c of a.via){let f=`${a.route}|${c.edge}`,m=u.get(f);m?m.push(a):u.set(f,[a])}for(let s of u.values())if(s.length>1)for(let a of s)a.forked=!0;let l=[];for(let s of o.tails){let a=o.ports[s.port],c=s.edges[s.side==="end"?s.edges.length-1:0],f=s.edges[s.side==="end"?0:s.edges.length-1],m={tail:s,port:a,mode:0,key:s.side==="end"?ge(e,s.route,a.edge,a.end,c.edge,c.forward?"b":"a"):ge(e,s.route,c.edge,c.forward?"a":"b",a.edge,a.end)};l.push(m);let g=s.side==="end"?a.edge:f.edge,h=s.side==="end"?f.edge:a.edge;r.push({edgeU:g,edgeV:h,members:[{route:s.route,pu:a,pv:a,lateral:0,lateralOut:0,via:[],plan:m,key:s.side==="end"?ge(e,s.route,g,a.end,h,f.forward?"a":"b"):ge(e,s.route,g,f.forward?"b":"a",h,a.end)}]})}return e.groups[n]=r,e.tails[n]=l,{groups:r,tails:l}}function re(e,n,t){return n*e.routeCount+e.routeIndex.get(t)}function ge(e,n,t,o,i,r){let u=2*e.graph.edges.length;return((t*2+(o==="b"?1:0))*u+i*2+(r==="b"?1:0))*e.routeCount+e.routeIndex.get(n)}function ie(e,n,t,o){let i=e.offsets[re(e,n,t)];return o?i:-i}function Se(e,n,t,o){return e.continues[(2*n+t)*e.routeCount+e.routeIndex.get(o)]!==0}function _n(e,n,t){let o=e.graph.routes.get(t),i=e.laneStyle?e.laneStyle(n,t):null,r=i?.color||o?.color||"#888",u=i?.dash??o?.dash,l=i?.dashColor??o?.dashColor,s=i?.dashCap??o?.dashCap,a=`${r}|${u?u[0]+","+u[1]:""}|${l??""}|${s??""}`,c=e.looks.get(a);return c||e.looks.set(a,c={color:r,dash:u,dashColor:l,dashCap:s}),c}function Xe(e,n){let t=e.graph.edges[n];return((t.routes.length-1)/2+Math.abs(t.baseline??0))*e.spacing}function _t(e,n){let t=0;for(let o of n)t=Math.max(t,Xe(e,o));return Math.max(It,On*t)}function Ce(e,n){let t=0;for(let o of n)t=Math.max(t,Xe(e,o));return Math.max(Fn*e.spacing,t+2*e.spacing)}function We(e,n,t){let o=Ce(e,t);return we(Ve(n,_t(e,t),3,Ct,o,o),En)}function ee(e,n){let t=e.preparedPx[n];if(!t){let o=e.simplePx[n];t=e.smooth?We(e,o,[n]):o;let i=e.graph.edges[n];if(e.openFolds&&i.routes.length>1&&!e.short[n]){let r=Xe(e,n);t=vn(t,2*r+e.width+2*e.casing,e.frontA[n]+e.spacing,e.frontB[n]+e.spacing)}e.preparedPx[n]=t}return t}function se(e,n,t){let o=ee(e,n);return t?o:J(o)}function le(e,n,t){let o=re(e,n,t),i=e.lanes[o];if(i!==void 0)return i;let r=e.graph,u=r.edges[n],l=ee(e,n),s;if(e.short[n])s=Q(l,e.offsets[o]);else{let a=Se(e,n,0,t)?e.frontA[n]:0,c=Se(e,n,1,t)?e.frontB[n]:0,f=a>0||c>0?he(l,a,c):l;s=u.order.length===1&&e.offsets[o]!==0?Ut(f,e.offsets[o],Se(e,n,0,t),Se(e,n,1,t),At*e.spacing,e.spacing):Q(f,e.offsets[o]);let m=r.nodes[u.a],g=r.nodes[u.b];a>0&&(s.anchors[0]=m.x*e.scale,s.anchors[1]=m.y*e.scale),c>0&&(s.anchors[s.anchors.length-2]=g.x*e.scale,s.anchors[s.anchors.length-1]=g.y*e.scale)}return e.lanes[o]=s,s}function Ut(e,n,t,o,i,r){if(!t&&!o)return Q(e,0);let u=t?r:0,l=o?r:0,s=H(e)-u-l;if(s<1)return Q(e,n);let a=he(e,u,l,0),c=o?i:Math.min(i,s),f=t?i:Math.min(i,s),m=p=>1-p*p*(3-2*p),g=p=>n*Math.max(t?m(Math.min(1,p/c)):0,o?m(Math.min(1,(s-p)/f)):0),h=(p,P,y)=>{let b=Math.max(1,Math.ceil((y-P)/i*kt)),A=[];for(let S=1;S<b;S++)A.push(S/b,g(P+(y-P)*S/b));return ce(p,g(P),g(y),4,A)},d=[];u>0&&d.push(Q(pe(e,u),n));let w=t?c:0,M=o?f:0;w+M>s-1?d.push(h(a,0,s)):(w>0&&d.push(h(pe(a,w),0,w)),d.push(Q(he(a,w,M,0),0)),M>0&&d.push(h(ue(a,M),s-M,s))),l>0&&d.push(Q(ue(e,l),n));let k=[],x=[];return d.forEach((p,P)=>{for(let y=P>0?2:0;y<p.points.length;y++)k.push(p.points[y]),x.push(p.anchors[y])}),{points:k,anchors:x}}function Ee(e,n,t){let o=re(e,n,t),i=e.lanePaths[o];if(i!==void 0)return i;let r=le(e,n,t);if(r.points.length<4)return e.lanePaths[o]=null,null;let u=e.graph.edges[n],l={route:t,look:_n(e,u,t),coords:r.points,anchors:r.anchors,kind:"lane",travel:Gn(u.direction.get(t)),startDistance:0,edge:n};return e.lanePaths[o]=l,l}function De(e,n,t){let o=[];for(let i of n)for(let r=0;r<i.length;r+=2)o.length&&Math.abs(o[o.length-2]-i[r])<1e-6&&Math.abs(o[o.length-1]-i[r+1])<1e-6||o.push(i[r],i[r+1]);return e.smooth?We(e,o,t):o}function $e(e,n){if(n.mode)return;n.mode=2;let t=n.tail,o=n.port,i=le(e,o.edge,t.route),r=t.edges.map(x=>se(e,x.edge,x.forward)),u=t.edges[t.side==="end"?t.edges.length-1:0],l=ie(e,u.edge,t.route,u.forward),s=ie(e,o.edge,t.route,t.side==="end"?o.end==="b":o.end==="a"),a=ee(e,o.edge),c=t.side==="end"?ue(o.end==="b"?a:J(a),o.end==="b"?e.frontB[o.edge]:e.frontA[o.edge]):pe(o.end==="a"?a:J(a),o.end==="a"?e.frontA[o.edge]:e.frontB[o.edge]),f=[o.edge,...t.edges.map(x=>x.edge)],m=t.side==="end"?De(e,[c,...r],f):De(e,[...r,c],f),g=t.side==="end"?ce(m,s,l):ce(m,l,s);if(g.points.length<4)return;let h=t.side==="end"?o.end==="b"?i.points:J(i.points):o.end==="a"?i.points:J(i.points);t.side==="end"?(g.points[0]=h[h.length-2],g.points[1]=h[h.length-1]):(g.points[g.points.length-2]=h[0],g.points[g.points.length-1]=h[1]);let{points:d,anchors:w}=de(g.points,g.anchors,Rn*e.spacing);if(d.length<4)return;let M=t.side==="end"?[o.edge,u.edge]:[u.edge,o.edge],k=t.side==="end"?[{edge:o.edge,forward:o.end==="b"},...t.edges]:[...t.edges,{edge:o.edge,forward:o.end==="a"}];n.slide=Oe(e,t.route,d,w,k,o.node,M,!0),e.connPaths.set(n.key,n.slide),n.mode=1}function Un(e,n){if(n.paths)return n.paths;let t=e.graph,o=n.steps[0],i=n.steps[n.steps.length-1],r=De(e,n.steps.map(c=>se(e,c.edge,c.forward)),n.steps.map(c=>c.edge)),u=ie(e,o.edge,n.route,o.forward),l=ie(e,i.edge,n.route,i.forward),s=ce(r,u,l);if(s.points.length>=4){let c=t.edges[o.edge];return n.paths=Oe(e,n.route,s.points,s.anchors,n.steps,o.forward?c.a:c.b,[o.edge,i.edge],!0)}let a=[];for(let c of n.steps){let f=Ee(e,c.edge,n.route);f&&a.push(f)}return n.paths=a}function Bt(e,n){let t=e.graph,o=new Map;for(let x of t.chains.get(n)??[])for(let p of x.steps)o.set(p.edge,p.forward);let i=x=>o.get(x)===!1?"a":"b",r=[],u=new Map,l=[],s=(x,p)=>{let P=x?Array.isArray(x)?x:[x]:[];if(P.length&&!u.has(P[0])){for(let y of P)u.set(y,r.length);r.push(P),l.push(p)}},a=x=>s(Ee(e,x,n),o.get(x)!==!1);for(let x of t.edges)!e.short[x.id]&&x.routes.includes(n)&&a(x.id);for(let x=0;x<e.junctions.length;x++){let{groups:p,tails:P}=Ge(e,x);for(let y of P)if(y.tail.route===n)if($e(e,y),y.mode===1)s(y.slide,!0);else for(let{edge:b}of y.tail.edges)a(b);for(let y of p)if(y.members.some(b=>b.route===n)){Bn(e,y);for(let b of y.members){if(b.route!==n||b.plan?.mode===1)continue;let A=!!b.plan||b.pu.end===i(b.pu.edge);s(e.connPaths.get(b.key),A)}}for(let y of e.junctions[x].islands){if(y.route!==n)continue;let b=Un(e,y);if(b[0]?.kind==="connector")s(b,!0);else for(let A of b)s(A,!0)}}if(!r.length)return;let c=r.length,f=new Map,m=new Array(2*c);for(let x=0;x<c;x++){let p=r[x][0].coords,P=r[x][r[x].length-1].coords;for(let y=0;y<2;y++){let b=y?P[P.length-2]:p[0],A=y?P[P.length-1]:p[1],S=f.get(b);S||f.set(b,S=new Map);let v=S.get(A);v||S.set(A,v=[]),v.push(x*2+y),m[x*2+y]=v}}let g=new Float64Array(c).fill(-1),h=new Float64Array(2*c),d=new Uint8Array(c),w=(x,p,P)=>{let y=g[x];if(y<0){y=0;for(let A of r[x])y+=H(A.coords);g[x]=y}let b=l[x]?p?P-y:P:p?P+y:P;h[x*2]=b,h[x*2+1]=l[x]?p?P:P+y:p?P:P-y,d[x]=1},M=0;e:for(let x of t.chains.get(n)??[])for(let p of x.steps){let P=e.lanePaths[re(e,p.edge,n)];if(P){M=u.get(P);break e}}let k=[];for(let x=-1;x<c;x++){if(x>=0){if(d[x])continue;M=x}w(M,0,0),k.length=0,k.push(M);for(let P=0;P<k.length;P++){let y=k[P];for(let b=0;b<2;b++){let A=h[y*2+b];for(let S of m[y*2+b]){let v=S>>1;d[v]||(w(v,S&1,A),k.push(v))}}}let p=0;for(let P of k)p=Math.min(p,h[P*2],h[P*2+1]);for(let P of k){let y=h[P*2]-p;for(let b of r[P]){b.startDistance=l[P]?y:-y;let A=r[P].length>1?H(b.coords):0;y=l[P]?y+A:y-A}}}}function Bn(e,n){let t=n.members[0].plan;if(t&&($e(e,t),t.mode===1))return;let o=!1;for(let a of n.members)e.connPaths.has(a.key)||(o=!0);if(!o)return;let i=e.graph,r=[],u=new Map,l=!1;for(let a of n.members){if(e.connPaths.set(a.key,null),a.plan)continue;let c=le(e,a.pu.edge,a.route),f=le(e,a.pv.edge,a.route),m=a.pu.end==="b"?c.points:J(c.points),g=a.pv.end==="a"?f.points:J(f.points),h=a.via.length?null:je(m,g,e.spacing,Ie(e,a.pu.edge,a.pu.end),Ie(e,a.pv.edge,a.pv.end,!0),Ce(e,[a.pu.edge,a.pv.edge]));u.set(a,{from:m,to:g,made:h}),h&&h.coords.length>=4&&Vt(e,a,h.coords)&&(l=!0)}for(let a of n.members){if(a.plan){Dt(e,a,r);continue}let{from:c,to:f,made:m}=u.get(a);if((a.via.length||l)&&zt(e,a,c,f))continue;let g=m??je(c,f,e.spacing,Ie(e,a.pu.edge,a.pu.end),Ie(e,a.pv.edge,a.pv.end,!0),Ce(e,[a.pu.edge,a.pv.edge]));g.coords.length<4||r.push({member:a,lateral:a.lateral,own:g.coords,coords:g.coords,corner:g.corner})}let s=r.filter(a=>!a.corner);s.length>1&&$t(s,e.spacing);for(let a of r){let c=a.member,f=a.coords,m=i.nodes[c.pu.node],g=new Array(f.length);for(let h=0;h<f.length;h+=2)g[h]=m.x*e.scale,g[h+1]=m.y*e.scale;e.connPaths.set(c.key,Oe(e,c.route,f,g,Vn(c),c.pu.node,[n.edgeU,n.edgeV],!1))}}function Ie(e,n,t,o=!1){let i=t==="b"?e.frontB[n]:e.frontA[n];if(i<=0)return null;let r=ee(e,n),u=he(t==="b"?r:J(r),0,i);if(u.length<4)return null;let l=Me(u,e.spacing/2);return l[0]===0&&l[1]===0?null:o?[-l[0],-l[1]]:l}function Vt(e,n,t){let o=ee(e,n.pu.edge),i=ee(e,n.pv.edge),r=ue(n.pu.end==="b"?o:J(o),n.pu.end==="b"?e.frontB[n.pu.edge]:e.frontA[n.pu.edge]).concat(pe(n.pv.end==="a"?i:J(i),n.pv.end==="a"?e.frontA[n.pv.edge]:e.frontB[n.pv.edge])),u=Math.max(Math.abs(n.lateral),Math.abs(n.lateralOut))+Ft*e.spacing,l=e.graph;if(l.edges[n.pu.edge].order.length===1&&l.edges[n.pv.edge].order.length===1){let s=l.nodes[n.pu.node],a=Math.max(Math.abs(n.lateral),Math.abs(n.lateralOut))+e.width/2+e.casing;if(Gt(s.x*e.scale,s.y*e.scale,t)>a)return!0}for(let s=0;s<t.length;s+=2){let a=!1;for(let c=2;c<r.length&&!a;c+=2){let f=r[c-2],m=r[c-1],g=r[c]-f,h=r[c+1]-m,d=g*g+h*h,w=d?Math.max(0,Math.min(1,((t[s]-f)*g+(t[s+1]-m)*h)/d)):0;a=Math.hypot(t[s]-f-w*g,t[s+1]-m-w*h)<=u}if(!a)return!0}return!1}function Gt(e,n,t){let o=1/0;for(let i=2;i<t.length;i+=2){let r=t[i-2],u=t[i-1],l=t[i]-r,s=t[i+1]-u,a=l*l+s*s,c=a?Math.max(0,Math.min(1,((e-r)*l+(n-u)*s)/a)):0;o=Math.min(o,Math.hypot(e-r-c*l,n-u-c*s))}return o}function Dt(e,n,t){let o=n.plan.tail,i=n.pu,r=o.edges[o.side==="end"?0:o.edges.length-1],u=le(e,i.edge,o.route),l=le(e,r.edge,o.route),s=r.forward?l.points:J(l.points),a=o.side==="end"?i.end==="b"?u.points:J(u.points):s,c=o.side==="end"?s:i.end==="a"?u.points:J(u.points),f=je(a,c,e.spacing,null,null,Ce(e,[i.edge,...o.edges.map(m=>m.edge)]));f.coords.length<4||t.push({member:n,lateral:0,own:f.coords,coords:f.coords,corner:f.corner})}function zt(e,n,t,o){let i=[],r=0,u=d=>{for(let w=0;w<d.length;w+=2){let M=i.length;M&&Math.abs(i[M-2]-d[w])<1e-6&&Math.abs(i[M-1]-d[w+1])<1e-6||(M&&(r+=Math.hypot(d[w]-i[M-2],d[w+1]-i[M-1])),i.push(d[w],d[w+1]))}},l=ee(e,n.pu.edge),s=ee(e,n.pv.edge),a=[];u(ue(n.pu.end==="b"?l:J(l),n.pu.end==="b"?e.frontB[n.pu.edge]:e.frontA[n.pu.edge]));for(let d of n.via){let w=r;u(se(e,d.edge,d.forward)),a.push((w+r)/2)}u(pe(n.pv.end==="a"?s:J(s),n.pv.end==="a"?e.frontA[n.pv.edge]:e.frontB[n.pv.edge]));let c=[];if(n.forked){let d=r;n.via.forEach((x,p)=>c.push(a[p]/d,ie(e,x.edge,n.route,x.forward)));let w=x=>n.lateral+(n.lateralOut-n.lateral)*x,M=x=>{let p=0,P=n.lateral,y=0;for(let b=0;b<=c.length;b+=2){let A=b<c.length?c[b]:1,S=b<c.length?w(A)+(c[b+1]-w(A))*x:n.lateralOut;A>p&&(y=Math.max(y,Math.abs(S-P)/((A-p)*d))),p=A,P=S}return y},k=1;if(M(1)>Sn){let x=0,p=1;for(let P=0;P<12;P++){let y=(x+p)/2;M(y)>Sn?p=y:x=y}k=x}for(let x=0;x<c.length;x+=2)c[x+1]=w(c[x])+(c[x+1]-w(c[x]))*k}let f=e.smooth?We(e,i,[n.pu.edge,n.pv.edge,...n.via.map(d=>d.edge)]):i,m=ce(f,n.lateral,n.lateralOut,4,c);if(m.points.length<4)return!1;m.points[0]=t[t.length-2],m.points[1]=t[t.length-1],m.points[m.points.length-2]=o[0],m.points[m.points.length-1]=o[1];let{points:g,anchors:h}=de(m.points,m.anchors,Rn*e.spacing);return g.length<4?!1:(e.connPaths.set(n.key,Oe(e,n.route,g,h,Vn(n),n.pu.node,[n.pu.edge,n.pv.edge],!0)),!0)}function Vn(e){let n=e.plan?.tail;if(n){let t=e.pu,o=n.edges[n.side==="end"?0:n.edges.length-1];return n.side==="end"?[{edge:t.edge,forward:t.end==="b"},o]:[o,{edge:t.edge,forward:t.end==="a"}]}return[{edge:e.pu.edge,forward:e.pu.end==="b"},...e.via,{edge:e.pv.edge,forward:e.pv.end==="a"}]}function Oe(e,n,t,o,i,r,u,l){let s=e.graph,a=[],c=t,f=o;for(let d=0;d+1<i.length;d++){let[w,M]=jt(e,c,f,i[d],i[d+1],l),k,x;if(M<=0||M>=1){let p=M<=0?w:w+2;k=c.slice(0,p+2),x=f.slice(0,p+2),c=c.slice(p),f=f.slice(p)}else{let p=c[w]+(c[w+2]-c[w])*M,P=c[w+1]+(c[w+3]-c[w+1])*M,y=f[w]+(f[w+2]-f[w])*M,b=f[w+1]+(f[w+3]-f[w+1])*M;k=c.slice(0,w+2).concat(p,P),x=f.slice(0,w+2).concat(y,b),c=[p,P,...c.slice(w+2)],f=[y,b,...f.slice(w+2)]}a.push({c:k,a:x,step:i[d],length:H(k)})}a.push({c,a:f,step:i[i.length-1],length:H(c)});let m=[],g=[];for(let d of a){if(d.length<xt){g.push(d);continue}for(let w of g.reverse())d.c=w.c.concat(d.c.slice(2)),d.a=w.a.concat(d.a.slice(2));g=[],m.push(d)}if(m.length){let d=m[m.length-1];for(let w of g)d.c=d.c.concat(w.c.slice(2)),d.a=d.a.concat(w.a.slice(2))}else{let d=a.reduce((w,M)=>M.length>w.length?M:w);m.push({...d,c:t,a:o})}let h=(d,w)=>{let M=[],k=[];for(let x=0;x<d.length;x+=2){let p=M.length;p>=2&&Math.abs(M[p-2]-d[x])<1e-6&&Math.abs(M[p-1]-d[x+1])<1e-6||(M.push(d[x],d[x+1]),x+1<w.length&&k.push(w[x],w[x+1]))}return[M,k]};return m.map(({c:d,a:w,step:M})=>{let k=s.edges[M.edge],[x,p]=h(d,w);return{route:n,look:_n(e,k,n),coords:x,anchors:p,kind:"connector",travel:Gn(k.direction.get(n))*(M.forward?1:-1),startDistance:0,edge:M.edge,node:r,between:u}})}function Cn(e,n,t){let o=1/0,i=0;for(let r=0;r+3<e.length;r+=2){let u=e[r],l=e[r+1],s=e[r+2]-u,a=e[r+3]-l,c=s*s+a*a;if(!c)continue;let f=Math.max(0,Math.min(1,((n-u)*s+(t-l)*a)/c)),m=Math.hypot(n-u-f*s,t-l-f*a);m<o&&(o=m,i=(s*(t-l)-a*(n-u))/Math.sqrt(c))}return i}function jt(e,n,t,o,i,r){let u=e.graph.edges[o.edge],l=e.graph.nodes[o.forward?u.b:u.a],s=l.x*e.scale,a=l.y*e.scale,c=Me(se(e,o.edge,o.forward),e.spacing),f=Ue(se(e,i.edge,i.forward),e.spacing),m=c[0]+f[0],g=c[1]+f[1],h=Math.hypot(m,g),d=r?t:n,w=p=>{let P=1/0,y=0,b=0;for(let A=0;A+3<d.length;A+=2){let S=(d[A]-s)*m+(d[A+1]-a)*g-p,v=(d[A+2]-s)*m+(d[A+3]-a)*g-p;if(S<0==v<0)continue;let O=S/(S-v),I=Math.hypot(n[A]+(n[A+2]-n[A])*O-s,n[A+1]+(n[A+3]-n[A+1])*O-a);I<P&&([P,y,b]=[I,A,O])}return P<1/0?[y,b]:null};if(h>1e-6){let p=0;if(!r){let y=n.length,b=Cn(se(e,o.edge,o.forward),n[0],n[1]),A=Cn(se(e,i.edge,i.forward),n[y-2],n[y-1]),S=c[0]*f[1]-c[1]*f[0],v=c[0]*f[0]+c[1]*f[1],O=b-A;Math.abs(S)>1e-9&&(p=Math.max(-Math.abs(O)*h,Math.min(Math.abs(O)*h,O*(1+v)/S)))}let P=w(p)??(p?w(0):null);if(P)return P}let M=1/0,k=0,x=0;for(let p=0;p+3<n.length;p+=2){let P=n[p+2]-n[p],y=n[p+3]-n[p+1],b=P*P+y*y,A=b?Math.max(0,Math.min(1,((s-n[p])*P+(a-n[p+1])*y)/b)):0,S=Math.hypot(n[p]+P*A-s,n[p+1]+y*A-a);S<M&&([M,k,x]=[S,p,A])}return[k,x]}function Xt(e,n,t,o,i,r){let u=e.nodes.length,l=new Int32Array(u);for(let b=0;b<u;b++)l[b]=b;let s=b=>{for(;l[b]!==b;)b=l[b]=l[l[b]];return b};for(let b of e.edges)n[b.id]&&(l[s(b.a)]=s(b.b));let a=new Map,c=new Array(u),f=new Int32Array(2*e.edges.length).fill(-1);for(let b=0;b<u;b++){let A=s(b),S=a.get(A);S||a.set(A,S={ports:[],transitions:[],tails:[],islands:[],edges:[]}),c[b]=S;for(let v of e.nodes[b].ports)S.edges.push(v.edge),!n[v.edge]&&(f[v.edge*2+(v.end==="a"?0:1)]=S.ports.length,S.ports.push({edge:v.edge,end:v.end,node:b,dir:v.end==="a"?o[v.edge]:i[v.edge],hw:r(e.edges[v.edge])}))}let m=[],g=new Uint8Array(e.edges.length),h=(b,A,S)=>{let v=[],O=(I,C)=>{m.push({edge:I,entryNode:C}),g[I]++;let _=e.edges[I],U=_.a===C?_.b:_.a,B=e.nodes[U],L=!1,F=null;for(let R of B.transitions){if(R.route!==b||R.from<0||R.to<0)continue;let V=B.ports[R.from],E=B.ports[R.to],T=V.edge===I&&E.edge!==I?E:E.edge===I&&V.edge!==I?V:null;T&&(n[T.edge]&&g[T.edge]||(L=!0,n[T.edge]?O(T.edge,U):v.push({edge:T.edge,end:T.end,node:U,walked:F??(F=m.slice())})))}L||v.push({edge:-1,end:"a",node:U,walked:F??(F=m.slice())}),g[I]--,m.pop()};return O(A,S),v},d=new Map,w=new Set;for(let b of e.nodes){let A=c[b.id],S=s(b.id);for(let v of b.transitions){if(v.from<0||v.to<0)continue;let O=b.ports[v.from],I=b.ports[v.to];if(!n[O.edge]&&!n[I.edge]){let B=f[O.edge*2+(O.end==="a"?0:1)],L=f[I.edge*2+(I.end==="a"?0:1)];B>=0&&L>=0&&A.transitions.push({route:v.route,u:B,v:L,via:[]});continue}if(n[O.edge]&&n[I.edge])continue;let C=!n[O.edge],_=C?O:I,U=f[_.edge*2+(_.end==="a"?0:1)];if(!(U<0))for(let B of h(v.route,(C?I:O).edge,b.id)){let L=B.walked.map(G=>({edge:G.edge,forward:e.edges[G.edge].a===G.entryNode})),F=C?L:L.reverse().map(G=>({edge:G.edge,forward:!G.forward}));if(B.edge<0){let G=`${S}|${v.route}|${U}|${F.map(j=>j.edge).join(",")}`;if(w.has(G))continue;w.add(G),A.tails.push({route:v.route,port:U,side:C?"end":"start",edges:F});continue}let R=f[B.edge*2+(B.end==="a"?0:1)];if(R<0||c[B.node]!==A)continue;let V=`${S}|${v.route}|${Math.min(U,R)}|${Math.max(U,R)}`,E=F.reduce((G,j)=>G+t[j.edge],0),T=C?{route:v.route,u:U,v:R,via:F}:{route:v.route,u:R,v:U,via:F},N=d.get(V);if(N){E<N.length&&(A.transitions[N.index]=T,N.length=E);continue}d.set(V,{index:A.transitions.length,length:E}),A.transitions.push(T)}}}let M=new Map,k=b=>{let A=M.get(b);return A===void 0&&M.set(b,A=M.size),A};for(let b of e.routes.keys())k(b);for(let b of e.chains.keys())k(b);for(let b of a.values()){for(let A of b.transitions)k(A.route);for(let A of b.tails)k(A.route)}let x=M.size,p=new Uint8Array(e.edges.length*x);for(let b of a.values()){for(let A of b.transitions){let S=M.get(A.route);for(let v of A.via)p[v.edge*x+S]=1}for(let A of b.tails){let S=M.get(A.route);for(let v of A.edges)p[v.edge*x+S]=1}}let P=(b,A)=>b.forward===A?e.edges[b.edge].a:e.edges[b.edge].b,y=(b,A,S,v)=>{let O=new Set,I=e.nodes[S];for(let C of I.transitions){if(C.route!==A||C.from<0||C.to<0)continue;let _=I.ports[C.from],U=I.ports[C.to];_.edge===v&&n[U.edge]&&O.add(U.edge),U.edge===v&&n[_.edge]&&O.add(_.edge)}if(!O.size)return-1;for(let C of I.transitions){if(C.route!==A||C.from<0||C.to<0)continue;let _=I.ports[C.from],U=I.ports[C.to],B=O.has(U.edge)&&!n[_.edge]?_:O.has(_.edge)&&!n[U.edge]?U:null;if(B&&B.edge!==v)return f[B.edge*2+(B.end==="a"?0:1)]}return-1};for(let[b,A]of e.chains){let S=M.get(b);for(let v of A){let O=v.steps;for(let I=0;I<O.length;I++){if(!n[O[I].edge]||p[O[I].edge*x+S])continue;let C=I;for(;C<O.length&&n[O[C].edge]&&!p[O[C].edge*x+S];)C++;let _=O.slice(I,C).map(V=>({edge:V.edge,forward:V.forward}));for(let V of _)p[V.edge*x+S]=1;let U=_[0],B=_[_.length-1],L=c[P(U,!0)],F=y(L,b,P(U,!0),U.edge),R=y(L,b,P(B,!1),B.edge);F>=0&&R>=0&&F!==R?L.transitions.push({route:b,u:F,v:R,via:_}):F>=0?L.tails.push({route:b,port:F,side:"end",edges:_}):R>=0?L.tails.push({route:b,port:R,side:"start",edges:_}):L.islands.push({route:b,steps:_}),I=C-1}}}return[...a.values()]}function Wt(e,n,t,o,i,r){let u=new Float64Array(2*e.edges.length),l=new Float64Array(2*e.edges.length),s=new Uint8Array(2*e.edges.length*r),a=(c,f)=>{s[(2*c.edge+(c.end==="a"?0:1))*r+i.get(f)]=1};for(let c of n){let f=c.ports,m=new Float64Array(f.length),g=new Uint8Array(f.length);for(let d of c.transitions)g[d.u]=1,g[d.v]=1,a(f[d.u],d.route),a(f[d.v],d.route);for(let d of c.tails)g[d.port]=1,a(f[d.port],d.route);for(let d=0;d<f.length;d++)if(g[d])for(let w=0;w<f.length;w++){if(w===d||!g[w])continue;let M=f[d].dir[0]*f[w].dir[0]+f[d].dir[1]*f[w].dir[1],k=Math.sqrt(Math.max(0,1-M*M)),x;k<.001?x=M>0?6*o:0:x=(f[w].hw+f[d].hw*M)/k,x=Math.max(0,x),x>0&&(x+=Ln*o),m[d]=Math.max(m[d],Math.min(x,8*o))}let h=new Float64Array(f.length);for(let d of c.transitions){let w=f[d.u],M=f[d.v],k=t(e.edges[w.edge],d.route,w.end==="b"),x=t(e.edges[M.edge],d.route,M.end==="a"),p=Math.abs(k-x);if(p<1e-6)continue;let P=Math.max(2.5*p,3*o),y=Math.abs(f[d.u].dir[0]*f[d.v].dir[1]-f[d.u].dir[1]*f[d.v].dir[0]),b=y>.001?Ln*o:0;h[d.u]=Math.max(h[d.u],P/2,Math.abs(x)*y+b),h[d.v]=Math.max(h[d.v],P/2,Math.abs(k)*y+b)}for(let d=0;d<f.length;d++)m[d]=Math.max(m[d],h[d]);f.forEach((d,w)=>l[2*d.edge+(d.end==="a"?0:1)]=h[w]);for(let d of c.tails){let w=f[d.port],M=d.edges[d.side==="end"?0:d.edges.length-1],k=t(e.edges[w.edge],d.route,w.end==="b"),x=t(e.edges[M.edge],d.route,M.forward),p=Math.abs(k-x);p<1e-6||(m[d.port]=Math.max(m[d.port],Math.max(2.5*p,3*o)/2))}f.forEach((d,w)=>u[2*d.edge+(d.end==="a"?0:1)]=m[w])}return{need:u,change:l,continues:s}}function ue(e,n){let t=e.length/2;if(n<=0||t<2)return[e[e.length-2],e[e.length-1]];let o=[],i=n;for(let r=t-1;r>0;r--){let u=e[r*2-2],l=e[r*2-1],s=e[r*2],a=e[r*2+1],c=Math.hypot(s-u,a-l);if(o.unshift(s,a),c>=i){let f=1-i/c;return o.unshift(u+(s-u)*f,l+(a-l)*f),o}i-=c}return o.unshift(e[0],e[1]),o}function pe(e,n){return J(ue(J(e),n))}function Gn(e){return e===1?1:e===-1?-1:0}function $t(e,n){let t=e[0],o=H(t.own);for(let r of e){let u=H(r.own);u>o&&(t=r,o=u)}if(t.own.length<=4||o<vt*n)return;let i=ze(t.own);for(let r of e){if(r===t)continue;let u=r.lateral-t.lateral,l=o+u*i;if(l<.25*o)continue;let s=cn(t.own,u);if(s.length<4)continue;let a=H(s)/l;if(a>1.1||a<.9||Math.abs(ze(s))>Math.abs(i)+.6)continue;let c=Math.hypot(s[0]-r.own[0],s[1]-r.own[1]),f=Math.hypot(s[s.length-2]-r.own[r.own.length-2],s[s.length-1]-r.own[r.own.length-1]);c>n/2||f>n/2||(s[0]=r.own[0],s[1]=r.own[1],s[s.length-2]=r.own[r.own.length-2],s[s.length-1]=r.own[r.own.length-1],r.coords=s)}}function ze(e){let n=0;for(let t=4;t<e.length;t+=2){let o=e[t-2]-e[t-4],i=e[t-1]-e[t-3],r=e[t]-e[t-2],u=e[t+1]-e[t-1];n+=Math.atan2(o*u-i*r,o*r+i*u)}return n}function je(e,n,t,o=null,i=null,r=0){let u=[e[e.length-2],e[e.length-1]],l=[n[0],n[1]],s=o??Me(e,t/2),a=i??Ue(n,t/2),c=[-a[0],-a[1]],f=Math.hypot(l[0]-u[0],l[1]-u[1]);if(f<1e-6)return{coords:[],corner:!1};if(Math.abs((l[0]-u[0])*s[1]-(l[1]-u[1])*s[0])<.05&&s[0]*a[0]+s[1]*a[1]>.9999)return{coords:[u[0],u[1],l[0],l[1]],corner:!1};let g=Zt(u,s,l,c,f,t,r);if(g)return{coords:g,corner:!0};let h=Math.max(8,Math.min(32,Math.round(f/Math.max(2,t/3)))),d=Be(u,s,l,c,h),w=Math.acos(Math.max(-1,Math.min(1,s[0]*a[0]+s[1]*a[1]))),M=Math.min(Math.PI,w+.6),k=(l[0]-u[0])/f,x=(l[1]-u[1])/f,p=y=>{for(let b=0;b<y.length;b+=2){let A=(y[b]-u[0])*k+(y[b+1]-u[1])*x;if(A<-.01||A>f+.01)return!1}return!0},P=y=>!ln(y)&&Math.abs(ze(y))<=M&&p(y);for(let y=.7;y>.01&&!P(d);y*=.7)d=Be(u,s,l,c,h,y);return{coords:d,corner:!1}}function Zt(e,n,t,o,i,r,u=0){let l=xe(e[0],e[1],e[0]+n[0],e[1]+n[1],t[0],t[1],t[0]+o[0],t[1]+o[1]);if(!l)return null;let s=(l[0]-e[0])*n[0]+(l[1]-e[1])*n[1],a=(l[0]-t[0])*o[0]+(l[1]-t[1])*o[1];if(s<=.01||a<=.01||s+a>Ot*i||Math.acos(Math.max(-1,Math.min(1,-(n[0]*o[0]+n[1]*o[1]))))*180/Math.PI<Et)return null;let f=Math.max(-1,Math.min(1,n[0]*o[0]+n[1]*o[1])),m=Math.sqrt(Math.max(0,1-f)/Math.max(1e-9,1+f)),g=Math.min(Math.max(Fn*r,u*m),.45*s,.45*a),h=[l[0]-n[0]*g,l[1]-n[1]*g],d=[l[0]-o[0]*g,l[1]-o[1]*g],w=ve(h[0],h[1],d[0],d[1],l[0],l[1]),M=[],k=(x,p)=>{let P=M.length;P>=2&&Math.abs(M[P-2]-x)<1e-6&&Math.abs(M[P-1]-p)<1e-6||M.push(x,p)};k(e[0],e[1]);for(let x=0;x<w.length;x+=2)k(w[x],w[x+1]);return k(t[0],t[1]),M}function Dn(e,n,t,o){if(t<=0)return;let i=e[e.length-1];i&&i[2]===o&&i[0]+i[1]===n?i[1]+=t:e.push([n,t,o])}var Yt=2,Jt=15,K=9,Fe=class{constructor(n,t){D(this,"v");D(this,"c");D(this,"i");D(this,"nv",0);D(this,"ni",0);this.v=new Float32Array(n*K),this.c=new Uint8Array(n*4),this.i=new Uint32Array(t)}reset(){this.nv=0,this.ni=0}reserve(n,t){for(;(this.nv+n)*K>this.v.length;)this.growV();for(;this.ni+t>this.i.length;)this.growI()}growV(){let n=new Float32Array(this.v.length*2);n.set(this.v),this.v=n;let t=new Uint8Array(this.c.length*2);t.set(this.c),this.c=t}growI(){let n=new Uint32Array(this.i.length*2);n.set(this.i),this.i=n}vertex(n,t,o,i,r,u,l,s,a,c){(this.nv+1)*K>this.v.length&&this.growV();let f=this.nv*K;this.v[f]=n,this.v[f+1]=t,this.v[f+2]=o,this.v[f+3]=i,this.v[f+4]=r,this.v[f+5]=u,this.v[f+6]=l,this.v[f+7]=s,this.v[f+8]=a;let m=this.nv*4;return this.c[m]=c[0],this.c[m+1]=c[1],this.c[m+2]=c[2],this.c[m+3]=c[3],this.nv++}tri(n,t,o){this.ni+3>this.i.length&&this.growI(),this.i[this.ni++]=n,this.i[this.ni++]=t,this.i[this.ni++]=o}quad(n,t,o,i){this.tri(n,t,o),this.tri(t,i,o)}};function Ht(e){let n=typeof OffscreenCanvas<"u"?new OffscreenCanvas(1,1).getContext("2d",{willReadFrequently:!0}):typeof document<"u"?document.createElement("canvas").getContext("2d",{willReadFrequently:!0}):null;if(!n)return null;n.fillStyle="#000000",n.fillStyle=e;let t=n.fillStyle;if(n.fillStyle="#ffffff",n.fillStyle=e,t!==n.fillStyle||typeof t!="string")return null;if(/^(#|rgba?\\()/i.test(t))return t;n.clearRect(0,0,1,1),n.fillRect(0,0,1,1);let[o,i,r,u]=n.getImageData(0,0,1,1).data;return`rgba(${o}, ${i}, ${r}, ${u/255})`}function Ze(e,n=!1){let t=new Uint8Array([136,136,136,255]),o=e.trim(),i=/^#([0-9a-f]{3,8})$/i.exec(o);if(i){let s=i[1];return s.length===3||s.length===4?(t[0]=parseInt(s[0]+s[0],16),t[1]=parseInt(s[1]+s[1],16),t[2]=parseInt(s[2]+s[2],16),t[3]=s.length===4?parseInt(s[3]+s[3],16):255):(s.length===6||s.length===8)&&(t[0]=parseInt(s.slice(0,2),16),t[1]=parseInt(s.slice(2,4),16),t[2]=parseInt(s.slice(4,6),16),t[3]=s.length===8?parseInt(s.slice(6,8),16):255),t}let r={black:"#000000",white:"#ffffff",red:"#ff0000",green:"#008000",blue:"#0000ff",yellow:"#ffff00",orange:"#ffa500",purple:"#800080",gray:"#808080",grey:"#808080",silver:"#c0c0c0",navy:"#000080",magenta:"#ff00ff",fuchsia:"#ff00ff",lime:"#00ff00",brown:"#a52a2a",teal:"#008080",maroon:"#800000"};if(r[o.toLowerCase()])return Ze(r[o.toLowerCase()]);let u=/^rgba?\\(([^)]+)\\)$/i.exec(o);if(u){let s=u[1].split(/[\\s,/]+/).filter(a=>a.length);for(let a=0;a<3&&a<s.length;a++){let c=s[a].endsWith("%")?parseFloat(s[a])*255/100:parseFloat(s[a]);t[a]=Math.round(Math.max(0,Math.min(255,c||0)))}if(s.length>3){let a=s[3].endsWith("%")?parseFloat(s[3])/100:parseFloat(s[3]);t[3]=Math.round(Math.max(0,Math.min(1,a))*255)}return t}let l=n?null:Ht(o);return l?Ze(l,!0):t}var Re=class{constructor(){D(this,"chunks",new WeakMap);D(this,"out",null);D(this,"key","")}clear(){this.chunks=new WeakMap,this.out=null,this.key=""}builderFor(n,t){let o=`${n.scale}|${n.origin[0]}|${n.origin[1]}|${n.unitsPerMercator??1}`;return o!==this.key&&(this.chunks=new WeakMap,this.key=o),this.out||(this.out=new Fe(Math.max(64,t*3),Math.max(192,t*9))),this.out.reset(),this.out}emit(n,t,o,i,r=null,u=null){let l=this.chunks.get(t),s=Qt(r,u);if(l&&l.startDistance===t.startDistance&&l.color===t.look.color&&l.seams===s){Kt(n,l);return}let a=n.nv,c=n.ni;if(Xn(n,t.coords,t.anchors,o,t.startDistance,i,r,u),l===void 0){this.chunks.set(t,null);return}let f=new Uint32Array(n.ni-c);for(let m=0;m<f.length;m++)f[m]=n.i[c+m]-a;this.chunks.set(t,{vertices:n.v.slice(a*K,n.nv*K),colors:n.c.slice(a*4,n.nv*4),indices:f,vertexCount:n.nv-a,startDistance:t.startDistance,color:t.look.color,seams:s})}};function Kt(e,n){e.reserve(n.vertexCount,n.indices.length),e.v.set(n.vertices,e.nv*K),e.c.set(n.colors,e.nv*4);let t=e.nv;for(let o=0;o<n.indices.length;o++)e.i[e.ni+o]=n.indices[o]+t;e.nv+=n.vertexCount,e.ni+=n.indices.length}function jn(e,n){let t=0;for(let h of e)t+=h.coords.length;let o=n.cache??null,i=o?o.builderFor(n,t):new Fe(Math.max(64,t*3),Math.max(192,t*9)),r=new Map,u=[],l=[],s=[],a=[],c=[],f=[],m=new Map;for(let h of e){let d=m.get(h.route);d||m.set(h.route,d=new Map);let w=d.get(h.look);w||d.set(h.look,w=[]),w.push(h)}let g=n.drawOrder??[...m.keys()];for(let h of g){let d=m.get(h);if(d)for(let[w,M]of d){let k=i.ni,x=r.get(w.color);x||r.set(w.color,x=Ze(w.color));let p=[];for(let P=0;P<M.length;P++){let y=M[P],b=i.ni,A=P>0?zn(M[P-1],y,!0):null,S=P+1<M.length?zn(y,M[P+1],!1):null;o?o.emit(i,y,x,n,A,S):Xn(i,y.coords,y.anchors,x,y.startDistance,n,A,S),Dn(p,b,i.ni-b,y.edge)}if(i.ni>k){u.push([k,i.ni-k]),l.push(h),s.push(w),c.push(p);let P=i.ni,y=[];if(n.width&&w.dash&&w.dash[0]===0&&w.dash[1]>0)for(let b of M){let A=i.ni;qt(i,b.coords,b.anchors,x,b.startDistance,w.dash[1]*n.width,n),Dn(y,A,i.ni-A,b.edge)}a.push([P,i.ni-P]),f.push(y)}}}return{vertices:i.v.subarray(0,i.nv*K),colors:i.c.subarray(0,i.nv*4),indices:i.i.subarray(0,i.ni),vertexCount:i.nv,indexCount:i.ni,groups:u,groupRoutes:l,groupLooks:s,groupDots:a,groupPieces:c,groupDotPieces:f}}function qt(e,n,t,o,i,r,u){let l=n.length/2;if(l<2)return;let s=0;for(let p=1;p<l;p++)s+=Math.hypot(n[p*2]-n[p*2-2],n[p*2+1]-n[p*2-1]);if(s<=0)return;let a=i<0,c=Math.abs(i),f=a?c-s:c,{scale:m,origin:g}=u,h=u.unitsPerMercator??1,d=1,w=0,M=Math.hypot(n[2]-n[0],n[3]-n[1]),k=Math.ceil((f-r/2)/r),x=Math.max(0,Math.ceil((f+s-r/2)/r)-k);for(let p=0;p<x;p++){let P=r/2+(a?k+x-1-p:k+p)*r,y=a?c-P:P-c;for(;d<l-1&&y>w+M;)w+=M,d++,M=Math.hypot(n[d*2]-n[d*2-2],n[d*2+1]-n[d*2-1]);let b=M>0?Math.max(0,Math.min(1,(y-w)/M)):0,A=(d-1)*2,S=d*2,v=n[A]+(n[S]-n[A])*b,O=n[A+1]+(n[S+1]-n[A+1])*b,I=t[A]+(t[S]-t[A])*b,C=t[A+1]+(t[S+1]-t[A+1])*b,_=(I/m-g[0])*h,U=(C/m-g[1])*h,B=e.vertex(_,U,v-I,O-C,-1,-1,-1,-1,P,o),L=e.vertex(_,U,v-I,O-C,1,-1,1,-1,P,o),F=e.vertex(_,U,v-I,O-C,1,1,1,1,P,o),R=e.vertex(_,U,v-I,O-C,-1,1,-1,1,P,o);e.tri(B,L,F),e.tri(B,F,R)}}function Qt(e,n){return`${e?e.join():""}|${n?n.join():""}`}function zn(e,n,t){if(e.kind!=="connector"||n.kind!=="connector"||e.between!==n.between||e.route!==n.route)return null;let o=e.coords,i=n.coords,r=o.length;if(r<4||i.length<4||o[r-2]!==i[0]||o[r-1]!==i[1])return null;if(t){let c=r-4;for(;c>0&&Math.abs(o[c]-o[r-2])<1e-6&&Math.abs(o[c+1]-o[r-1])<1e-6;)c-=2;let f=o[r-2]-o[c],m=o[r-1]-o[c+1],g=Math.hypot(f,m);return g<1e-6?null:[f/g,m/g]}let u=2;for(;u+2<i.length&&Math.abs(i[u]-i[0])<1e-6&&Math.abs(i[u+1]-i[1])<1e-6;)u+=2;let l=i[u]-i[0],s=i[u+1]-i[1],a=Math.hypot(l,s);return a<1e-6?null:[l/a,s/a]}function Xn(e,n,t,o,i,r,u=null,l=null){let s=[],a=[];for(let v=0;v<n.length;v+=2){let O=s.length;O>=2&&Math.abs(s[O-2]-n[v])<1e-6&&Math.abs(s[O-1]-n[v+1])<1e-6||(s.push(n[v],n[v+1]),a.push(t[v],t[v+1]))}let c=s.length/2;if(c<2)return;let{scale:f,origin:m}=r,g=r.unitsPerMercator??1,h=v=>(a[v*2]/f-m[0])*g,d=v=>(a[v*2+1]/f-m[1])*g,w=v=>s[v*2]-a[v*2],M=v=>s[v*2+1]-a[v*2+1],k=new Float64Array(c);for(let v=1;v<c;v++)k[v]=k[v-1]+Math.hypot(s[v*2]-s[v*2-2],s[v*2+1]-s[v*2-1]);let x=v=>i<0?-i-k[v]:i+k[v],p=-1,P=-1,y=(v,O,I,C,_,U)=>{let B=h(v),L=d(v),F=w(v),R=M(v),V=x(v),E=e.vertex(B,L,F,R,O,I,C,_,V,o),T=e.vertex(B,L,F,R,-O,-I,-C,-_,V,o);U&&p>=0&&e.quad(p,P,E,T),p=E,P=T},b=(v,O,I,C,_,U)=>{let B=h(v),L=d(v),F=w(v),R=M(v),V=x(v),E=e.vertex(B,L,F,R,0,0,0,0,V,o),T=Math.atan2(I,O),N=Math.atan2(_,C)-T;for(;N>Math.PI;)N-=2*Math.PI;for(;N<-Math.PI;)N+=2*Math.PI;Math.abs(Math.abs(N)-Math.PI)<1e-6&&(N=U?-Math.PI:Math.PI);let G=Math.max(1,Math.ceil(Math.abs(N)*180/Math.PI/Jt)),j=e.vertex(B,L,F,R,O,I,O,I,V,o);for(let X=1;X<=G;X++){let z=T+N*X/G,W=Math.cos(z),$=Math.sin(z),Z=e.vertex(B,L,F,R,W,$,W,$,V,o);e.tri(E,j,Z),j=Z}},A=new Float64Array(c-1),S=new Float64Array(c-1);for(let v=0;v<c-1;v++){let O=s[v*2+2]-s[v*2],I=s[v*2+3]-s[v*2+1],C=Math.hypot(O,I)||1;A[v]=O/C,S[v]=I/C}for(let v=0;v<c;v++){let O=v>0||!!u,I=v<c-1||!!l,C=v>0?A[v-1]:u?u[0]:0,_=v>0?S[v-1]:u?u[1]:0,U=v<c-1?A[v]:l?l[0]:0,B=v<c-1?S[v]:l?l[1]:0,L=_,F=-C,R=B,V=-U;if(!O){b(v,R,V,-R,-V,!0),y(v,R,V,R,V,!1);continue}if(!I){y(v,L,F,L,F,!0),b(v,L,F,-L,-F,!1);continue}let E=v===c-1,T=v===0,N=L+R,G=F+V,j=Math.hypot(N,G);if(j<1e-9){T||(y(v,L,F,L,F,!0),b(v,L,F,-L,-F,!1)),E||y(v,R,V,R,V,!1);continue}N/=j,G/=j;let X=N*R+G*V,z=X>1e-6?1/X:1/0;if(z<=Yt)y(v,N*z,G*z,N,G,!0);else{let $=C*B-_*U>0;T||(y(v,L,F,L,F,!0),$?b(v,L,F,R,V,!1):b(v,-L,-F,-R,-V,!0)),E||y(v,R,V,R,V,!1)}}}var Wn=24,eo=1,no=.002,$n=9;function to(e,n,t){let o=[];for(let r=-1;r<=1;r++)for(let u=-1;u<=1;u++){let l=e.get(Ye(n+r,t+u));if(l)for(let s of l)o.push(s)}o.sort((r,u)=>r-u);let i=0;for(let r=0;r<o.length;r++)(!r||o[r]!==o[r-1])&&(o[i++]=o[r]);return Int32Array.from(o.slice(0,i))}function Ye(e,n){return(e+4194304)*8388608+(n+4194304)}function Zn(e,n,t,o,i){let r=new Set;for(let p=0;p<e.groups.length;p++)e.groupLooks[p].dash&&r.add(e.groupRoutes[p]);if(!r.size)return null;let u=i/(512*Math.pow(2,t)),l=Wn*u,s=new Map,a=new Map,c=new Map;for(let p of n.paths){if(!p.look.dash||!r.has(p.route))continue;let P=s.get(p.route);P||(s.set(p.route,P=[]),c.set(p.route,new Map));let y=c.get(p.route),b=p.coords,A=p.anchors,S=0,v=NaN,O=NaN,I=0,C=0,_=0,U=p.startDistance;for(let B=0;B<b.length;B+=2){if(B>0&&Math.abs(b[B]-v)<1e-6&&Math.abs(b[B+1]-O)<1e-6)continue;B>0&&(S+=Math.hypot(b[B]-v,b[B+1]-O));let L=U<0?-U-S:U+S,F=(A[B]/n.scale-o[0])*i+(b[B]-A[B])*u,R=(A[B+1]/n.scale-o[1])*i+(b[B+1]-A[B+1])*u;if(B>0){let V=P.length/$n,E=F-I,T=R-C,N=E*E+T*T,G=Math.sqrt(N);P.push(I,C,E,T,N>0?1/N:0,_,L-_,G>0?E/G:0,G>0?T/G:0);let j=Math.ceil(Math.sqrt((F-I)*(F-I)+(R-C)*(R-C))/(l/2)),X=NaN;for(let z=0;z<=j;z++){let W=j?z/j:0,$=Ye(Math.floor((I+(F-I)*W)/l),Math.floor((C+(R-C)*W)/l));if($===X)continue;X=$;let Z=y.get($);Z||y.set($,Z=[]),Z[Z.length-1]!==V&&Z.push(V)}}v=b[B],O=b[B+1],I=F,C=R,_=L}}let f=new Float32Array(e.vertexCount*2),m=new Uint8Array(e.vertexCount),g=e.vertices,h=e.indices,d=Wn*u,w=d*d,M=eo*u,k=no*u,x=Math.pow(2,n.zoom-t);for(let p=0;p<e.groups.length;p++){if(!e.groupLooks[p].dash)continue;let P=e.groupRoutes[p],y=s.get(P),b=c.get(P);if(!y||!b)continue;let A=a.get(P);A||a.set(P,A=new Map);let[S,v]=e.groups[p];for(let O=S;O<S+v;O++){let I=h[O];if(m[I])continue;m[I]=1;let C=I*K,_=g[C]+g[C+2]*u,U=g[C+1]+g[C+3]*u,B=Math.sqrt(g[C+6]*g[C+6]+g[C+7]*g[C+7]),L=B>0?g[C+6]/B:0,F=B>0?g[C+7]/B:0,R=g[C+8]*x,V=Math.floor(_/l),E=Math.floor(U/l),T=Ye(V,E),N=A.get(T);N||A.set(T,N=to(b,V,E));let G=1/0,j=0;for(let X=0;X<N.length;X++){let z=N[X]*$n,W=y[z],$=y[z+1],Z=y[z+2],be=y[z+3],Te=y[z+4],Y=((_-W)*Z+(U-$)*be)*Te;Y=Y<0?0:Y>1?1:Y;let q=_-W-Z*Y,ae=U-$-be*Y,fe=q*q+ae*ae;if(fe>w)continue;let ye=Math.sqrt(fe);B>0&&(ye+=M*Math.abs(y[z+7]*L+y[z+8]*F));let Je=y[z+5]+y[z+6]*Y;ye+=k*Math.abs(Je-R),ye<G&&(G=ye,j=Je)}G<1/0&&(f[I*2]=j,f[I*2+1]=1)}}return f}function oo(e){let n=performance.now(),t=Ne(e.graph),o=performance.now(),i=new ke(t,e.order),r=i.solve(),u=performance.now();e.stabilize!==!1&&wn(t,e.stabilize??{});let l=performance.now(),s=o-n,a=u-o,c=l-u;return{id:e.id,cost:r,orders:t.edges.map(f=>f.order),baselines:t.edges.map(f=>f.baseline),ms:performance.now()-n,timings:{...i.timings,transferMs:s,solveMs:a,stabilizeMs:c}}}var so=16,ne=new Map,ro=16;function io(e){let n=Ne(e.graph),t=new Int32Array(n.edges.length),o=0;for(let r of n.edges)t[r.id]=o,o+=r.routes.length;let i={id:e.session,graph:n,origin:e.origin??[0,0],unitsPerMercator:e.unitsPerMercator??1,layoutCache:new me,fullCache:new me,meshCache:new Re,lookAt:t,looks:null,phases:new Map,laneStyle:(r,u)=>{let l=i.looks;if(!l)return null;let s=r.routes.indexOf(u);return s<0?null:l[t[r.id]+s]}};return i}function ao(e){if(e.graph)for(ne.set(e.session,io(e));ne.size>ro;)ne.delete(ne.keys().next().value);let n=ne.get(e.session);if(!n)return{...Yn(e),needGraph:!0};ne.delete(e.session),ne.set(e.session,n),e.looks!==void 0&&(n.looks=e.looks,n.layoutCache.clear(),n.fullCache.clear(),n.meshCache.clear());let t=e.extent==="full",o=performance.now(),i=Tn(n.graph,e.zoom,()=>e.style,{bounds:t?null:e.bounds,smooth:e.smooth,openFolds:e.openFolds,mergeBelowBundleWidths:e.mergeBelowBundleWidths,mergeLaneChangeFactor:e.mergeLaneChangeFactor,mergeMaxEdgePx:e.mergeMaxEdgePx,routes:e.routes??void 0,laneStyle:n.looks?n.laneStyle:void 0,cache:t?n.fullCache:n.layoutCache}),r=performance.now(),u=t?co:jn(i.paths,{scale:i.scale,origin:n.origin,unitsPerMercator:n.unitsPerMercator,drawOrder:i.drawOrder,width:e.style.width,cache:n.meshCache}),l=performance.now(),s;if(!t&&e.fadeFrom&&(s=e.fadeFrom.map(c=>{let f=n.phases.get(c);return f?Zn(u,f,i.zoom,n.origin,n.unitsPerMercator):null})),!t&&e.keepPhase)for(n.phases.set(e.id,{paths:i.paths.filter(c=>c.look.dash),zoom:i.zoom,scale:i.scale});n.phases.size>so;)n.phases.delete(n.phases.keys().next().value);let a=performance.now();return{kind:"layout",id:e.id,session:e.session,zoom:i.zoom,scale:i.scale,bounds:i.bounds,mergedEdges:i.mergedEdges,drawOrder:i.drawOrder,stats:i.stats,paths:_e(i.paths),vertices:u.vertices.slice(),colors:u.colors.slice(),indices:u.indices.slice(),vertexCount:u.vertexCount,indexCount:u.indexCount,groups:u.groups,groupRoutes:u.groupRoutes,groupLooks:u.groupLooks,groupDots:u.groupDots,groupPieces:u.groupPieces,groupDotPieces:u.groupDotPieces,layoutMs:r-o,meshMs:l-r,...s?{fadeFrom:e.fadeFrom,along:s,fadeMs:a-l}:{}}}var co={vertices:new Float32Array(0),colors:new Uint8Array(0),indices:new Uint32Array(0),vertexCount:0,indexCount:0,groups:[],groupRoutes:[],groupLooks:[],groupDots:[],groupPieces:[],groupDotPieces:[]};function Yn(e){return{kind:"layout",id:e.id,session:e.session,zoom:e.zoom,scale:512*Math.pow(2,e.zoom),bounds:e.bounds,mergedEdges:[],drawOrder:[],stats:{edges:0,edgesBuilt:0,edgesMerged:0,nodes:0,vertices:0,ms:0},paths:_e([]),vertices:new Float32Array(0),colors:new Uint8Array(0),indices:new Uint32Array(0),vertexCount:0,indexCount:0,groups:[],groupRoutes:[],groupLooks:[],groupDots:[],groupPieces:[],groupDotPieces:[],layoutMs:0,meshMs:0}}function lo(e){let n=[...He(e.paths),e.vertices.buffer,e.colors.buffer,e.indices.buffer];for(let t of e.along??[])t&&n.push(t.buffer);return n}typeof self<"u"&&typeof self.postMessage=="function"&&typeof document>"u"&&(self.onmessage=e=>{let n=e.data;try{if(n.kind==="dispose")ne.delete(n.session),self.postMessage({kind:"dispose",id:n.id});else if(n.kind==="layout"){let t=ao(n);self.postMessage(t,lo(t))}else self.postMessage(oo(n))}catch(t){let o=String(t?.stack??t);n.kind==="layout"?self.postMessage({...Yn(n),error:o}):n.kind==="dispose"?self.postMessage({kind:"dispose",id:n.id,error:o}):self.postMessage({id:n.id,cost:NaN,orders:[],baselines:[],ms:0,error:o})}});})();\n'], { type: "text/javascript" }))), worker = new Worker(blobUrl);
  } catch {
    return failed[kind] = !0, null;
  }
  if (!worker)
    return failed[kind] = !0, null;
  worker.onmessage = (ev) => {
    let p = pending.get(ev.data.id);
    p && (pending.delete(ev.data.id), p.resolve(ev.data));
  };
  let broken = (reason) => {
    workers[kind] === worker && (console.warn(`maplibre-gl-lanes: ${kind} worker failed, falling back to the main thread:`, reason), worker.terminate(), workers[kind] = null, failed[kind] = !0, settleAll(kind, reason));
  };
  return worker.onerror = (ev) => broken(ev.message || "the worker script failed"), worker.onmessageerror = () => broken("a message from the worker could not be read"), workers[kind] = worker, worker;
}
function warmWorkers() {
  getWorker("order"), getWorker("layout");
}
function nextRequestId() {
  return nextId++;
}
function sendToWorker(req, transfer) {
  let kind = kindOf(req);
  if (req.kind === "dispose" && !workers.layout) return null;
  let w = getWorker(kind);
  return w ? new Promise((resolve) => {
    pending.set(req.id, { worker: kind, req, resolve }), w.postMessage(req, transfer ?? []);
  }) : null;
}
function disposeWorkers() {
  for (let kind of ["order", "layout"])
    workers[kind]?.terminate(), workers[kind] = null, failed[kind] = !1;
  blobUrl && URL.revokeObjectURL(blobUrl), blobUrl = null, settleAll(null, null);
}

// src/core/order-async.ts
async function orderLanesAsync(g, opts = {}) {
  let order = { ...opts.order };
  opts.seed && (order.initial = seedFromSnapshot(g, opts.seed));
  let req = { kind: "order", id: nextRequestId(), graph: toTransfer(g), order, stabilize: opts.stabilize }, sent = opts.sync ? null : sendToWorker(req);
  if (!sent) {
    let cost = new LaneOrderer(g, order).solve();
    return opts.stabilize !== !1 && stabilizeLanes(g, opts.stabilize ?? {}), cost;
  }
  let res = await sent;
  return res.disposed ? orderLanesAsync(g, { ...opts, sync: !0 }) : res.error ? (console.warn("maplibre-gl-lanes: ordering in worker failed, running on main thread:", res.error), orderLanesAsync(g, { ...opts, sync: !0 })) : (g.edges.forEach((e, i) => {
    e.order = res.orders[i], e.baseline = res.baselines[i];
  }), g.orderTimings = res.timings, g.orderWorkerMs = res.ms, res.cost);
}

// src/core/folds.ts
var STEP_PER_CLEARANCE = 1 / 5, MAX_LEG_COS = -0.5, TANGENT_SAMPLES = 2, SMOOTH_PER_CLEARANCE = 0.15, SIMPLIFY_TOLERANCE_PX = 0.1, MIN_PUSH_PX = 0.01;
function scanPairs(x, y, reach, minSep, found) {
  let n = x.length, size = 16;
  for (; size < 2 * n; ) size *= 2;
  let hash = (cx, cy) => (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) & size - 1, bucket = new Int32Array(n), start = new Int32Array(size + 1);
  for (let i = 0; i < n; i++)
    bucket[i] = hash(Math.floor(x[i] / reach), Math.floor(y[i] / reach)), start[bucket[i] + 1]++;
  for (let b = 0; b < size; b++) start[b + 1] += start[b];
  let items = new Int32Array(n), fill = start.slice(0, size);
  for (let i = 0; i < n; i++) items[fill[bucket[i]]++] = i;
  let r2 = reach * reach, seen = new Int32Array(9);
  for (let i = 0; i < n - minSep; i++) {
    let cx = Math.floor(x[i] / reach), cy = Math.floor(y[i] / reach), cells = 0;
    for (let gy = cy - 1; gy <= cy + 1; gy++)
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        let b = hash(gx, gy), again = !1;
        for (let q = 0; q < cells; q++) seen[q] === b && (again = !0);
        if (!again) {
          seen[cells++] = b;
          for (let q = start[b + 1] - 1; q >= start[b]; q--) {
            let j = items[q];
            if (j - i < minSep) break;
            let dx = x[j] - x[i], dy = y[j] - y[i], d2 = dx * dx + dy * dy;
            d2 < r2 && found(i, j, d2);
          }
        }
      }
  }
}
var MIN_CLEARANCE_PX = 1;
function openFolds(p, clearance, guardA, guardB) {
  let n0 = p.length / 2;
  if (n0 < 3 || !(clearance >= MIN_CLEARANCE_PX)) return p;
  let arcMin = Math.PI / 2 * clearance, total = 0;
  for (let i = 2; i < p.length; i += 2) total += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  if (total - guardA - guardB <= arcMin) return p;
  {
    let heading = 0, lo = 0, hi = 0, last = Math.atan2(p[3] - p[1], p[2] - p[0]);
    for (let i = 4; i < p.length; i += 2) {
      let a = Math.atan2(p[i + 1] - p[i - 1], p[i] - p[i - 2]), turn = a - last;
      turn > Math.PI ? turn -= 2 * Math.PI : turn < -Math.PI && (turn += 2 * Math.PI), heading += turn, heading < lo && (lo = heading), heading > hi && (hi = heading), last = a;
    }
    if (hi - lo < Math.acos(MAX_LEG_COS)) return p;
  }
  let count = Math.max(2, Math.ceil(total / (clearance * STEP_PER_CLEARANCE))), step = total / count, n = count + 1, x = new Float64Array(n), y = new Float64Array(n);
  {
    let seg = 1, segStart = 0, segLen = Math.hypot(p[2] - p[0], p[3] - p[1]);
    for (let i = 0; i < n; i++) {
      let s = i === count ? total : i * step;
      for (; seg < n0 - 1 && s > segStart + segLen; )
        segStart += segLen, seg++, segLen = Math.hypot(p[seg * 2] - p[seg * 2 - 2], p[seg * 2 + 1] - p[seg * 2 - 1]);
      let t = segLen > 0 ? Math.min(1, (s - segStart) / segLen) : 0;
      x[i] = p[seg * 2 - 2] + (p[seg * 2] - p[seg * 2 - 2]) * t, y[i] = p[seg * 2 - 1] + (p[seg * 2 + 1] - p[seg * 2 - 1]) * t;
    }
  }
  let side = new Uint8Array(n), seeds = [];
  if (scanPairs(x, y, clearance, Math.floor(arcMin / step) + 1, (i, j, d2) => {
    let i0 = Math.max(0, i - TANGENT_SAMPLES), i1 = Math.min(n - 1, i + TANGENT_SAMPLES), j0 = Math.max(0, j - TANGENT_SAMPLES), j1 = Math.min(n - 1, j + TANGENT_SAMPLES), tix = x[i1] - x[i0], tiy = y[i1] - y[i0], tjx = x[j1] - x[j0], tjy = y[j1] - y[j0];
    if (tix * tjx + tiy * tjy > MAX_LEG_COS * Math.hypot(tix, tiy) * Math.hypot(tjx, tjy)) return;
    let dx2 = x[j] - x[i], dy2 = y[j] - y[i];
    seeds.push(i, j, d2), side[i] |= tix * dy2 - tiy * dx2 > 0 ? 1 : 2, side[j] |= tjy * dx2 - tjx * dy2 > 0 ? 1 : 2;
  }), !seeds.length) return p;
  let order = [];
  for (let s = 0; s < seeds.length; s += 3) order.push(s);
  order.sort((a, b) => seeds[a + 2] - seeds[b + 2]);
  let c2 = clearance * clearance, dist2 = (i, j) => (x[i] - x[j]) * (x[i] - x[j]) + (y[i] - y[j]) * (y[i] - y[j]), taken = new Uint8Array(n), folds = [];
  for (let s of order) {
    let i = seeds[s], j = seeds[s + 1];
    if (taken[i] === 1 || taken[j] === 1 || taken[i] && taken[j]) continue;
    let seedI = i, seedJ = j, tip = -1;
    for (; ; ) {
      if (j - i <= 2) {
        tip = i + j >> 1;
        break;
      }
      let both = dist2(i + 1, j - 1), a = dist2(i + 1, j), b = dist2(i, j - 1), best = Math.min(both, a, b);
      if (best >= c2) break;
      both === best ? (i++, j--) : a === best ? i++ : j--;
    }
    tip >= 0 && (i = tip - 1, j = tip + 1);
    let fold = { ai: [], bi: [], tip }, blocked = i < 0 || j > n - 1;
    for (; !blocked; ) {
      if (taken[i] === 1 || taken[j] === 1) {
        blocked = !0;
        break;
      }
      fold.ai.push(i), fold.bi.push(j);
      let both = i > 0 && j < n - 1 ? dist2(i - 1, j + 1) : 1 / 0, a = i > 0 ? dist2(i - 1, j) : 1 / 0, b = j < n - 1 ? dist2(i, j + 1) : 1 / 0, best = Math.min(both, a, b);
      if (best >= c2) break;
      both === best ? (i--, j++) : a === best ? i-- : j++;
    }
    if (blocked || !fold.ai.length) {
      taken[seedI] || (taken[seedI] = 2), taken[seedJ] || (taken[seedJ] = 2);
      continue;
    }
    let lo = fold.ai[fold.ai.length - 1], hi = fold.bi[fold.bi.length - 1];
    tip >= 0 ? taken.fill(1, lo, hi + 1) : (taken.fill(1, lo, fold.ai[0] + 1), taken.fill(1, fold.bi[0], hi + 1)), folds.push(fold);
  }
  let R = clearance / 2, ramp = (i) => {
    let s = i * step, t = Math.min((s - guardA) / clearance, (total - s - guardB) / clearance);
    return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
  }, dx = new Float64Array(n), dy = new Float64Array(n), capped = new Uint8Array(n), moved = !1;
  for (let f of folds) {
    let stack = !1;
    for (let k = 0; k < f.ai.length && !stack; k++) stack = side[f.ai[k]] === 3 || side[f.bi[k]] === 3;
    if (stack) continue;
    let from = 0;
    if (f.tip >= 0) {
      let tx = x[f.tip], ty = y[f.tip], k = 0, mx = tx, my = ty, reached = 0;
      for (; k < f.ai.length; k++) {
        let qx = (x[f.ai[k]] + x[f.bi[k]]) / 2, qy = (y[f.ai[k]] + y[f.bi[k]]) / 2, far = Math.hypot(qx - tx, qy - ty);
        if (far >= R) {
          let t = (R - reached) / (far - reached);
          mx += (qx - mx) * t, my += (qy - my) * t;
          break;
        }
        mx = qx, my = qy, reached = far;
      }
      if (k >= f.ai.length || ramp(f.ai[k]) < 1 || ramp(f.bi[k]) < 1) continue;
      let a = f.ai[k], b = f.bi[k], h = Math.hypot(x[a] - x[b], y[a] - y[b]) / 2;
      if (h < 1e-6) continue;
      let ux = (x[a] - x[b]) / (2 * h), uy = (y[a] - y[b]) / (2 * h), sweep = (ux * (ty - my) - uy * (tx - mx) > 0 ? 1 : -1) * Math.PI, a0 = Math.atan2(uy, ux);
      for (let q = a; q <= b; q++) {
        let ang = a0 + sweep * (q - a) / (b - a);
        dx[q] = mx + Math.cos(ang) * R - x[q], dy[q] = my + Math.sin(ang) * R - y[q], capped[q] = 1;
      }
      moved = !0, from = k + 1;
    }
    for (let k = from; k < f.ai.length; k++) {
      let a = f.ai[k], b = f.bi[k], d = Math.hypot(x[a] - x[b], y[a] - y[b]);
      if (d >= clearance || d < 1e-6) continue;
      let push2 = (clearance - d) / 2, ux = (x[a] - x[b]) / d, uy = (y[a] - y[b]) / d;
      !capped[a] && Math.hypot(dx[a], dy[a]) < push2 && (dx[a] = ux * push2, dy[a] = uy * push2), !capped[b] && Math.hypot(dx[b], dy[b]) < push2 && (dx[b] = -ux * push2, dy[b] = -uy * push2), moved = !0;
    }
  }
  if (!moved) return p;
  let half = Math.max(1, Math.round(SMOOTH_PER_CLEARANCE * clearance / step)), sx = Float64Array.from(dx), sy = Float64Array.from(dy);
  for (let d of [sx, sy])
    for (let pass = 0; pass < 2; pass++) {
      let src = Float64Array.from(d), sum = 0;
      for (let i = -half; i <= half; i++) sum += src[Math.min(n - 1, Math.max(0, i))];
      for (let i = 0; i < n; i++)
        d[i] = sum / (2 * half + 1), sum += src[Math.min(n - 1, i + half + 1)] - src[Math.max(0, i - half)];
    }
  for (let i = 0; i < n; i++) {
    if (capped[i]) continue;
    let given = Math.hypot(dx[i], dy[i]), averaged = Math.hypot(sx[i], sy[i]), scale = averaged > 1e-9 ? Math.max(given, averaged) / averaged : 0;
    dx[i] = sx[i] * scale, dy[i] = sy[i] * scale;
  }
  let live = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let w = ramp(i);
    if (Math.abs(dx[i] * w) < MIN_PUSH_PX && Math.abs(dy[i] * w) < MIN_PUSH_PX) {
      dx[i] = dy[i] = 0;
      continue;
    }
    dx[i] *= w, dy[i] *= w, live.fill(1, Math.max(0, i - 1), Math.min(n, i + 2));
  }
  let out = [], vertex = 0, cum = 0, flush = (upTo) => {
    for (; vertex < n0; vertex++) {
      if (vertex > 0) {
        let l = Math.hypot(p[vertex * 2] - p[vertex * 2 - 2], p[vertex * 2 + 1] - p[vertex * 2 - 1]);
        if (cum + l > upTo) return;
        cum += l;
      }
      let at = Math.min(n - 1, Math.floor(cum / step));
      !live[at] && !live[Math.min(n - 1, at + 1)] && out.push(p[vertex * 2], p[vertex * 2 + 1]);
    }
  };
  for (let i = 0; i < n; i++) {
    if (!live[i]) continue;
    flush(i * step);
    let run = [];
    for (; i < n && live[i]; i++) run.push(x[i] + dx[i], y[i] + dy[i]);
    for (let v of simplify(run, SIMPLIFY_TOLERANCE_PX)) out.push(v);
  }
  return flush(1 / 0), out;
}

// src/core/stacking.ts
var MAX_ROUTES = 16, WEAVE_COST = 1e3, END_OVER_COST = 1, MOVE_COST = 1e-3, cache = /* @__PURE__ */ new WeakMap();
function restack(g, base) {
  let stack = stackingOf(g).order;
  if (!stack.length) return base;
  let involved = new Set(stack), next = 0;
  return base.map((r) => involved.has(r) ? stack[next++] : r);
}
function stackingOf(g) {
  let signature = "";
  for (let e of g.edges) e.order.length > 1 && (signature += `${e.id}:${e.order.join(",")};`);
  let known = cache.get(g);
  if (known && known.signature === signature) return known;
  let made = { signature, order: solve(g) };
  return cache.set(g, made), made;
}
function solve(g) {
  let weaves = [], endsUnder = [], endsCount = /* @__PURE__ */ new Map();
  for (let node of g.nodes) {
    if (node.ports.length < 2) continue;
    let dirs = node.ports.map((p) => {
      let e = g.edges[p.edge];
      return p.end === "a" ? startDirection(e.coords) : endDirection(e.coords).map((v) => -v);
    }), sweep = (from, to) => ccwAngle(dirs[from], dirs[to]), position = (port, route) => {
      let p = node.ports[port], order2 = g.edges[p.edge].order, i = order2.indexOf(route);
      return p.end === "a" ? i : order2.length - 1 - i;
    }, turns = node.transitions.filter((t) => t.from >= 0 && t.to >= 0 && t.from !== t.to), groups = /* @__PURE__ */ new Map();
    for (let t of turns) {
      let u = Math.min(t.from, t.to), v = Math.max(t.from, t.to), key = `${u}:${v}`, grp = groups.get(key);
      grp || groups.set(key, grp = { u, v, routes: [] }), grp.routes.includes(t.route) || grp.routes.push(t.route);
    }
    for (let grp of groups.values())
      if (!(grp.routes.length < 2))
        for (let t of turns) {
          if (grp.routes.includes(t.route)) continue;
          let shared = [t.from, t.to].filter((p) => p === grp.u || p === grp.v), crossed = [];
          if (shared.length) {
            if (shared.length === 1) {
              let leg = shared[0], mine = t.from === leg ? t.to : t.from, theirs = grp.u === leg ? grp.v : grp.u, left = sweep(leg, mine) < sweep(leg, theirs), at = position(leg, t.route);
              crossed = grp.routes.filter((r) => at < position(leg, r) !== left);
            }
          } else {
            let through = sweep(grp.u, grp.v);
            sweep(grp.u, t.from) < through != sweep(grp.u, t.to) < through && (crossed = grp.routes);
          }
          crossed.length > 1 && weaves.push({ group: crossed, across: t.route });
        }
    let passing = new Set(turns.map((t) => t.route));
    node.ports.forEach((p, pi) => {
      for (let r of g.edges[p.edge].routes) {
        if (turns.some((t) => t.route === r && (t.from === pi || t.to === pi))) continue;
        let under = !1;
        for (let o of passing)
          o === r || !node.ports.some((q, qi) => qi !== pi && g.edges[q.edge].routes.includes(o)) || (endsUnder.push([r, o]), under = !0);
        under && endsCount.set(r, (endsCount.get(r) ?? 0) + 1);
      }
    });
  }
  if (!weaves.length) return [];
  let ids = /* @__PURE__ */ new Set();
  for (let w of weaves) {
    ids.add(w.across);
    for (let r of w.group) ids.add(r);
  }
  if (ids.size > MAX_ROUTES) return [];
  let routes = [...ids].sort((x, y) => (endsCount.get(y) ?? 0) - (endsCount.get(x) ?? 0) || (x < y ? -1 : x > y ? 1 : 0)), index = new Map(routes.map((r, i) => [r, i])), n = routes.length, groupsOf = routes.map(() => []);
  for (let w of weaves) {
    let mask = 0;
    for (let r of w.group) mask |= 1 << index.get(r);
    let list = groupsOf[index.get(w.across)];
    list.includes(mask) || list.push(mask);
  }
  let over = routes.map(() => 0);
  for (let [r, o] of endsUnder) {
    let a = index.get(r), b = index.get(o);
    a !== void 0 && b !== void 0 && (over[a] |= 1 << b);
  }
  let full = (1 << n) - 1, cost = new Float64Array(full + 1).fill(1 / 0), last = new Int8Array(full + 1).fill(-1);
  cost[0] = 0;
  for (let drawn = 0; drawn < full; drawn++) {
    if (cost[drawn] === 1 / 0) continue;
    let place = 0;
    for (let b = drawn; b; b &= b - 1) place++;
    for (let x = 0; x < n; x++) {
      if (drawn & 1 << x) continue;
      let c = cost[drawn] + Math.abs(x - place) * MOVE_COST;
      for (let mask of groupsOf[x]) {
        let below = drawn & mask;
        below && below !== mask && (c += WEAVE_COST);
      }
      for (let b = drawn & over[x]; b; b &= b - 1) c += END_OVER_COST;
      let then = drawn | 1 << x;
      c < cost[then] - 1e-12 && (cost[then] = c, last[then] = x);
    }
  }
  let order = [];
  for (let drawn = full; drawn; drawn ^= 1 << last[drawn]) order.push(routes[last[drawn]]);
  return order.reverse();
}

// src/core/layout.ts
var SIMPLIFY_TOLERANCE_PX2 = 0.25, GENERALIZE_PER_OFFSET = 0.25, MIN_FRONT_MARGIN_LANES = 0.6, MIN_PIECE_PX = 1e-3, MAX_FRONT_FRACTION = 0.42, CLIQUE_MIN_REF_LANES = 1.5, MAX_SLIDE_SLOPE = 0.4, SOLO_EASE_LANES = 12, SOLO_EASE_STEPS = 6;
var MERGE_MAX_EDGE_PX = 96, MAX_MERGE_PASSES = 4, BEND_DEVIATION_PX = 1.5, CORNER_BEND_DEG = 60, CORNER_RADIUS_LANES = 1.5, CORNER_MIN_TURN_DEG = 60, CORNER_MAX_REACH = 1.5, FOLLOW_ABOVE_LANES = 1, SNAP_HOOK_LANES = 3, LayoutCache = class {
  constructor() {
    __publicField(this, "state", null);
  }
  clear() {
    this.state = null;
  }
  /** @internal */
  stateFor(g, zoom, style, smooth, openFolds2, laneStyle, mergeBelow, mergeChange, mergeMax) {
    let s = this.state;
    return s && s.graph === g && s.zoom === zoom && s.spacing === style.spacing && s.width === style.width && s.casing === style.casingWidth && s.smooth === smooth && s.openFolds === openFolds2 && s.laneStyle === laneStyle && s.mergeBelow === mergeBelow && s.mergeChange === mergeChange && s.mergeMax === mergeMax ? s : this.state = zoomState(g, zoom, style, smooth, openFolds2, laneStyle, mergeBelow, mergeChange, mergeMax);
  }
};
function checkedSizes(sizesAt, zoom) {
  requireSizesFunction(sizesAt);
  let s = sizesAt(zoom), ok = (v, min) => typeof v == "number" && Number.isFinite(v) && v >= min;
  if (!s || !ok(s.spacing, 0) || !ok(s.width, 0) || !ok(s.casingWidth, 0) || s.spacing === 0 || s.width === 0) {
    let got = s && typeof s == "object" ? JSON.stringify({ spacing: s.spacing, width: s.width, casingWidth: s.casingWidth }, (_k, v) => v === void 0 ? "undefined" : typeof v == "number" && !Number.isFinite(v) ? String(v) : v) : String(s);
    throw new TypeError(`maplibre-gl-lanes: \`sizes(${zoom})\` must return {spacing, width, casingWidth} as finite numbers in px, with spacing and width above 0; got ${got}`);
  }
  return s;
}
function requireSizesFunction(sizesAt) {
  if (typeof sizesAt != "function")
    throw new TypeError("maplibre-gl-lanes: `sizes` must be a function of the zoom that returns {spacing, width, casingWidth}");
}
function cleanPathVertices(coords, anchors) {
  if (coords.length < 4) return null;
  let minStep = 0.01, spikeCos = -0.25, needsClean = !1;
  for (let i = 2; i < coords.length; i += 2)
    if (Math.hypot(coords[i] - coords[i - 2], coords[i + 1] - coords[i - 1]) < minStep) {
      needsClean = !0;
      break;
    }
  if (!needsClean)
    for (let i = 2; i < coords.length - 2; i += 2) {
      let ax = coords[i] - coords[i - 2], ay = coords[i + 1] - coords[i - 1], bx = coords[i + 2] - coords[i], by = coords[i + 3] - coords[i + 1], la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (!(la < minStep || lb < minStep) && (ax * bx + ay * by) / (la * lb) < spikeCos) {
        needsClean = !0;
        break;
      }
    }
  if (!needsClean) return null;
  let outC = [], outA = [], changed = !1;
  for (let i = 0; i < coords.length; i += 2) {
    let x = coords[i], y = coords[i + 1], ax = i + 1 < anchors.length ? anchors[i] : x, ay = i + 1 < anchors.length ? anchors[i + 1] : y;
    if (outC.length >= 2) {
      let lx = outC[outC.length - 2], ly = outC[outC.length - 1];
      if (Math.hypot(x - lx, y - ly) < minStep) {
        changed = !0;
        continue;
      }
    }
    let skip = !1;
    for (; outC.length >= 4; ) {
      let n = outC.length, cx = outC[n - 4], cy = outC[n - 3], px = outC[n - 2], py = outC[n - 1], v1x = px - cx, v1y = py - cy, v2x = x - px, v2y = y - py, len1 = Math.hypot(v1x, v1y), len2 = Math.hypot(v2x, v2y);
      if (len1 < minStep || len2 < minStep) break;
      if ((v1x * v2x + v1y * v2y) / (len1 * len2) < spikeCos) {
        if (outC.length -= 2, outA.length -= 2, changed = !0, outC.length >= 2) {
          let llx = outC[outC.length - 2], lly = outC[outC.length - 1];
          if (Math.hypot(x - llx, y - lly) < minStep) {
            changed = !0, skip = !0;
            break;
          }
        }
        continue;
      }
      break;
    }
    skip || (outC.push(x, y), outA.push(ax, ay));
  }
  return changed ? [outC, outA] : null;
}
function layoutAtZoom(g, zoom, styleAt, opts = {}) {
  let t0 = performance.now(), smooth = opts.smooth ?? !0, open = opts.openFolds ?? !0, laneStyle = opts.laneStyle ?? null, mergeBelow = opts.mergeBelowBundleWidths ?? 1, mergeChange = opts.mergeLaneChangeFactor ?? 1, mergeMax = opts.mergeMaxEdgePx ?? MERGE_MAX_EDGE_PX, style = checkedSizes(styleAt, zoom), st = opts.cache ? opts.cache.stateFor(g, zoom, style, smooth, open, laneStyle, mergeBelow, mergeChange, mergeMax) : zoomState(g, zoom, style, smooth, open, laneStyle, mergeBelow, mergeChange, mergeMax), bounds = opts.bounds ?? null, only = opts.routes ? new Set(opts.routes) : null, inView = new Uint8Array(g.edges.length);
  for (let e of g.edges) {
    if (!bounds) {
      inView[e.id] = 1;
      continue;
    }
    e.bounds || (e.bounds = polylineBounds(e.coords)), inView[e.id] = boundsIntersect(e.bounds, bounds) ? 1 : 0;
  }
  let paths = [], laneIndex = /* @__PURE__ */ new Map(), vertices = 0, edgesBuilt = 0;
  for (let e of g.edges)
    if (!(!inView[e.id] || st.short[e.id])) {
      edgesBuilt++;
      for (let r of e.routes) {
        if (only && !only.has(r)) continue;
        let path = lanePathOf(st, e.id, r);
        path && (laneIndex.set(laneKey(st, e.id, r), path), vertices += path.coords.length / 2, paths.push(path));
      }
    }
  for (let ji = 0; ji < st.junctions.length; ji++) {
    if (!touchesView(st.junctions[ji], inView)) continue;
    let tails = planJunction(st, ji).tails;
    for (let plan of tails) {
      let t = plan.tail;
      if (!(!inView[plan.port.edge] && !t.edges.some((s) => inView[s.edge])) && (resolveTail(st, plan), !(plan.mode !== 1 || only && !only.has(t.route))))
        for (let path of plan.slide)
          vertices += path.coords.length / 2, paths.push(path);
    }
    for (let plan of tails)
      if (!(plan.mode === 1 || only && !only.has(plan.tail.route)))
        for (let { edge } of plan.tail.edges) {
          let k = laneKey(st, edge, plan.tail.route);
          if (!inView[edge] || laneIndex.has(k)) continue;
          let path = lanePathOf(st, edge, plan.tail.route);
          path && (laneIndex.set(k, path), vertices += path.coords.length / 2, paths.push(path));
        }
    for (let isl of st.junctions[ji].islands)
      if (!(only && !only.has(isl.route) || !isl.steps.some((s) => inView[s.edge])))
        for (let path of islandPaths(st, isl)) {
          if (path.kind === "lane") {
            let k = laneKey(st, path.edge, isl.route);
            if (laneIndex.has(k)) continue;
            laneIndex.set(k, path);
          }
          vertices += path.coords.length / 2, paths.push(path);
        }
  }
  for (let ji = 0; ji < st.junctions.length; ji++)
    if (touchesView(st.junctions[ji], inView)) {
      for (let grp of planJunction(st, ji).groups)
        if (!(!inView[grp.edgeU] || !inView[grp.edgeV])) {
          buildGroup(st, grp);
          for (let m of grp.members)
            if (!(m.plan?.mode === 1 || only && !only.has(m.route)))
              for (let path of st.connPaths.get(m.key) ?? [])
                vertices += path.coords.length / 2, paths.push(path);
        }
    }
  for (let i = paths.length - 1; i >= 0; i--) {
    let p = paths[i], cleaned = cleanPathVertices(p.coords, p.anchors);
    if (cleaned) {
      if (cleaned[0].length < 4) {
        paths.splice(i, 1);
        continue;
      }
      p.coords = cleaned[0], p.anchors = cleaned[1];
    }
  }
  vertices = paths.reduce((sum, p) => sum + p.coords.length / 2, 0);
  for (let p of paths)
    p.look.dash && !st.phased.has(p.route) && (assignDashPhase(st, p.route), st.phased.add(p.route));
  return {
    zoom,
    scale: st.scale,
    paths,
    drawOrder: st.drawOrder,
    bounds,
    mergedEdges: st.mergedEdges,
    stats: { edges: g.edges.length, edgesBuilt, edgesMerged: st.mergedEdges.length, nodes: g.nodes.length, vertices, ms: performance.now() - t0 }
  };
}
function zoomState(g, zoom, style, smooth, openFolds2, laneStyle, mergeBelow, mergeChange, mergeMax) {
  let { spacing, width, casingWidth: casing } = style, scale = 512 * Math.pow(2, zoom), E = g.edges.length, routeIndex = /* @__PURE__ */ new Map();
  for (let r of g.routes.keys()) routeIndex.set(r, routeIndex.size);
  for (let e of g.edges) for (let r of e.routes) routeIndex.has(r) || routeIndex.set(r, routeIndex.size);
  let routeCount = Math.max(1, routeIndex.size), offsets = new Float64Array(E * routeCount);
  for (let e of g.edges) {
    let k = e.order.length;
    for (let p = 0; p < k; p++) {
      let r = routeIndex.get(e.order[p]);
      r !== void 0 && (offsets[e.id * routeCount + r] = ((k - 1) / 2 - p + (e.baseline ?? 0)) * spacing);
    }
  }
  let simplePx = new Array(E), edgeLen = new Float64Array(E), dirA = new Array(E), dirB = new Array(E);
  for (let e of g.edges) {
    let widest = ((e.routes.length - 1) / 2 + Math.abs(e.baseline ?? 0)) * spacing;
    e.simplifyRank || (e.simplifyRank = simplifyRank(e.coords));
    let p = simplifyRanked(e.coords, e.simplifyRank, Math.max(SIMPLIFY_TOLERANCE_PX2, GENERALIZE_PER_OFFSET * widest) / scale);
    for (let i = 0; i < p.length; i++) p[i] *= scale;
    simplePx[e.id] = p, edgeLen[e.id] = polylineLength(p), dirA[e.id] = startDirection(p), dirB[e.id] = endDirection(p).map((v) => -v);
  }
  let halfWidth = (e) => (e.routes.length - 1) / 2 * spacing + width / 2 + casing, laneOffsetTravel = (e, r, forward) => {
    let off = offsets[e.id * routeCount + routeIndex.get(r)];
    return forward ? off : -off;
  }, short = new Uint8Array(E), degree = (n) => g.nodes[n].ports.length, bundleWidth = new Float64Array(g.nodes.length);
  for (let n of g.nodes) {
    let widest = 0;
    for (let p of n.ports) widest = Math.max(widest, g.edges[p.edge].routes.length);
    bundleWidth[n.id] = widest * spacing;
  }
  let junctions = [], need = new Float64Array(2 * E), change = new Float64Array(2 * E), continues = new Uint8Array(2 * E * routeCount);
  for (let pass = 0; pass < MAX_MERGE_PASSES; pass++) {
    junctions = buildJunctions(g, short, edgeLen, dirA, dirB, halfWidth), { need, change, continues } = junctionFronts(g, junctions, laneOffsetTravel, spacing, routeIndex, routeCount);
    let merged = !1;
    for (let e of g.edges) {
      if (short[e.id] || e.a === e.b || degree(e.a) < 2 || degree(e.b) < 2) continue;
      let len = edgeLen[e.id];
      len > mergeMax || (len < mergeBelow * Math.max(bundleWidth[e.a], bundleWidth[e.b]) || len < mergeChange * (change[2 * e.id] + change[2 * e.id + 1])) && (short[e.id] = 1, merged = !0);
    }
    if (!merged) break;
  }
  let frontA = new Float64Array(E), frontB = new Float64Array(E), mergedEdges = [];
  for (let e of g.edges) {
    if (short[e.id]) {
      mergedEdges.push(e.id);
      continue;
    }
    let cap = edgeLen[e.id] * MAX_FRONT_FRACTION;
    frontA[e.id] = Math.min(need[2 * e.id], cap), frontB[e.id] = Math.min(need[2 * e.id + 1], cap);
  }
  let endsUnder = /* @__PURE__ */ new Map(), underOther = (node, edge, r) => {
    for (let p of node.ports)
      if (p.edge !== edge) {
        for (let o of g.edges[p.edge].routes) if (o !== r) return !0;
      }
    return !1;
  };
  for (let e of g.edges)
    if (!short[e.id])
      for (let r of e.routes) {
        let ri = routeIndex.get(r);
        for (let end = 0; end < 2; end++) {
          let node = g.nodes[end === 0 ? e.a : e.b];
          !continues[(2 * e.id + end) * routeCount + ri] && underOther(node, e.id, r) && endsUnder.set(r, (endsUnder.get(r) ?? 0) + 1);
        }
      }
  let drawOrder = restack(g, [...g.routes.keys()].sort((x, y) => (endsUnder.get(y) ?? 0) - (endsUnder.get(x) ?? 0) || (x < y ? -1 : x > y ? 1 : 0)));
  return {
    graph: g,
    zoom,
    scale,
    spacing,
    width,
    casing,
    smooth,
    openFolds: openFolds2,
    laneStyle,
    mergeBelow,
    mergeChange,
    mergeMax,
    looks: /* @__PURE__ */ new Map(),
    routeIndex,
    routeCount,
    offsets,
    simplePx,
    edgeLen,
    dirA,
    dirB,
    short,
    junctions,
    groups: new Array(junctions.length),
    tails: new Array(junctions.length),
    continues,
    frontA,
    frontB,
    mergedEdges,
    drawOrder,
    preparedPx: new Array(E),
    lanes: new Array(E * routeCount),
    lanePaths: new Array(E * routeCount),
    connPaths: /* @__PURE__ */ new Map(),
    phased: /* @__PURE__ */ new Set()
  };
}
function touchesView(j, inView) {
  for (let edge of j.edges) if (inView[edge]) return !0;
  return !1;
}
function planJunction(st, ji) {
  let known = st.groups[ji];
  if (known) return { groups: known, tails: st.tails[ji] };
  let j = st.junctions[ji], byKey = /* @__PURE__ */ new Map(), groups = [];
  for (let t of j.transitions) {
    let pu = j.ports[t.u], pv = j.ports[t.v], lateral = offsetTravel(st, pu.edge, t.route, pu.end === "b"), lateralOut = offsetTravel(st, pv.edge, t.route, pv.end === "a"), key = `${pu.edge}:${pv.edge}:${(lateral - lateralOut).toFixed(3)}`, grp = byKey.get(key);
    grp || (grp = { edgeU: pu.edge, edgeV: pv.edge, members: [] }, byKey.set(key, grp), groups.push(grp)), grp.members.push({
      route: t.route,
      key: connKey(st, t.route, pu.edge, pu.end, pv.edge, pv.end),
      pu,
      pv,
      lateral,
      lateralOut,
      via: t.via
    });
  }
  let crossings = /* @__PURE__ */ new Map();
  for (let grp of groups)
    for (let m of grp.members)
      for (let step of m.via) {
        let k = `${m.route}|${step.edge}`, list = crossings.get(k);
        list ? list.push(m) : crossings.set(k, [m]);
      }
  for (let list of crossings.values()) if (list.length > 1) for (let m of list) m.forked = !0;
  let tails = [];
  for (let t of j.tails) {
    let p = j.ports[t.port], far = t.edges[t.side === "end" ? t.edges.length - 1 : 0], step = t.edges[t.side === "end" ? 0 : t.edges.length - 1], plan = {
      tail: t,
      port: p,
      mode: 0,
      key: t.side === "end" ? connKey(st, t.route, p.edge, p.end, far.edge, far.forward ? "b" : "a") : connKey(st, t.route, far.edge, far.forward ? "a" : "b", p.edge, p.end)
    };
    tails.push(plan);
    let u = t.side === "end" ? p.edge : step.edge, v = t.side === "end" ? step.edge : p.edge;
    groups.push({
      edgeU: u,
      edgeV: v,
      members: [{
        route: t.route,
        pu: p,
        pv: p,
        lateral: 0,
        lateralOut: 0,
        via: [],
        plan,
        key: t.side === "end" ? connKey(st, t.route, u, p.end, v, step.forward ? "a" : "b") : connKey(st, t.route, u, step.forward ? "b" : "a", v, p.end)
      }]
    });
  }
  return st.groups[ji] = groups, st.tails[ji] = tails, { groups, tails };
}
function laneKey(st, edge, route) {
  return edge * st.routeCount + st.routeIndex.get(route);
}
function connKey(st, route, edgeU, endU, edgeV, endV) {
  let ends = 2 * st.graph.edges.length;
  return ((edgeU * 2 + (endU === "b" ? 1 : 0)) * ends + edgeV * 2 + (endV === "b" ? 1 : 0)) * st.routeCount + st.routeIndex.get(route);
}
function offsetTravel(st, edge, route, forward) {
  let off = st.offsets[laneKey(st, edge, route)];
  return forward ? off : -off;
}
function continuesThrough(st, edge, end, route) {
  return st.continues[(2 * edge + end) * st.routeCount + st.routeIndex.get(route)] !== 0;
}
function lookOf(st, e, r) {
  let meta = st.graph.routes.get(r), over = st.laneStyle ? st.laneStyle(e, r) : null, color = over?.color || meta?.color || "#888", dash = over?.dash ?? meta?.dash, dashColor = over?.dashColor ?? meta?.dashColor, dashCap = over?.dashCap ?? meta?.dashCap, key = `${color}|${dash ? dash[0] + "," + dash[1] : ""}|${dashColor ?? ""}|${dashCap ?? ""}`, look = st.looks.get(key);
  return look || st.looks.set(key, look = { color, dash, dashColor, dashCap }), look;
}
function widestOffset(st, edge) {
  let e = st.graph.edges[edge];
  return ((e.routes.length - 1) / 2 + Math.abs(e.baseline ?? 0)) * st.spacing;
}
function bendBudget(st, edges) {
  let widest = 0;
  for (let edge of edges) widest = Math.max(widest, widestOffset(st, edge));
  return Math.max(BEND_DEVIATION_PX, GENERALIZE_PER_OFFSET * widest);
}
function cornerRadius(st, edges) {
  let widest = 0;
  for (let edge of edges) widest = Math.max(widest, widestOffset(st, edge));
  return Math.max(CORNER_RADIUS_LANES * st.spacing, widest + 2 * st.spacing);
}
function roundedPx(st, p, edges) {
  let radius = cornerRadius(st, edges);
  return simplify(roundBends(p, bendBudget(st, edges), 3, CORNER_BEND_DEG, radius, radius), SIMPLIFY_TOLERANCE_PX2);
}
function preparedPx(st, edge) {
  let px = st.preparedPx[edge];
  if (!px) {
    let simple = st.simplePx[edge];
    px = st.smooth ? roundedPx(st, simple, [edge]) : simple;
    let e = st.graph.edges[edge];
    if (st.openFolds && e.routes.length > 1 && !st.short[edge]) {
      let widest = widestOffset(st, edge);
      px = openFolds(px, 2 * widest + st.width + 2 * st.casing, st.frontA[edge] + st.spacing, st.frontB[edge] + st.spacing);
    }
    st.preparedPx[edge] = px;
  }
  return px;
}
function orientedPx(st, edge, forward) {
  let px = preparedPx(st, edge);
  return forward ? px : reversed(px);
}
function laneOf(st, edge, route) {
  let k = laneKey(st, edge, route), hit = st.lanes[k];
  if (hit !== void 0) return hit;
  let g = st.graph, e = g.edges[edge], px = preparedPx(st, edge), lane;
  if (st.short[edge])
    lane = offsetPolylineAnchored(px, st.offsets[k]);
  else {
    let cutA = continuesThrough(st, edge, 0, route) ? st.frontA[edge] : 0, cutB = continuesThrough(st, edge, 1, route) ? st.frontB[edge] : 0, trimmed = cutA > 0 || cutB > 0 ? trimPolyline(px, cutA, cutB) : px;
    lane = e.order.length === 1 && st.offsets[k] !== 0 ? easedSoloLane(trimmed, st.offsets[k], continuesThrough(st, edge, 0, route), continuesThrough(st, edge, 1, route), SOLO_EASE_LANES * st.spacing, st.spacing) : offsetPolylineAnchored(trimmed, st.offsets[k]);
    let na = g.nodes[e.a], nb = g.nodes[e.b];
    cutA > 0 && (lane.anchors[0] = na.x * st.scale, lane.anchors[1] = na.y * st.scale), cutB > 0 && (lane.anchors[lane.anchors.length - 2] = nb.x * st.scale, lane.anchors[lane.anchors.length - 1] = nb.y * st.scale);
  }
  return st.lanes[k] = lane, lane;
}
function easedSoloLane(line, offset, holdA, holdB, ease, flat) {
  if (!holdA && !holdB) return offsetPolylineAnchored(line, 0);
  let flatA = holdA ? flat : 0, flatB = holdB ? flat : 0, len = polylineLength(line) - flatA - flatB;
  if (len < 1) return offsetPolylineAnchored(line, offset);
  let inner = trimPolyline(line, flatA, flatB, 0), easeA = holdB ? ease : Math.min(ease, len), easeB = holdA ? ease : Math.min(ease, len), held = (t) => 1 - t * t * (3 - 2 * t), at = (s) => offset * Math.max(
    holdA ? held(Math.min(1, s / easeA)) : 0,
    holdB ? held(Math.min(1, (len - s) / easeB)) : 0
  ), slide = (piece, s0, s1) => {
    let steps = Math.max(1, Math.ceil((s1 - s0) / ease * SOLO_EASE_STEPS)), via = [];
    for (let i = 1; i < steps; i++) via.push(i / steps, at(s0 + (s1 - s0) * i / steps));
    return offsetPolylineSlidingAnchored(piece, at(s0), at(s1), 4, via);
  }, parts = [];
  flatA > 0 && parts.push(offsetPolylineAnchored(firstPortion(line, flatA), offset));
  let headLen = holdA ? easeA : 0, tailLen = holdB ? easeB : 0;
  headLen + tailLen > len - 1 ? parts.push(slide(inner, 0, len)) : (headLen > 0 && parts.push(slide(firstPortion(inner, headLen), 0, headLen)), parts.push(offsetPolylineAnchored(trimPolyline(inner, headLen, tailLen, 0), 0)), tailLen > 0 && parts.push(slide(lastPortion(inner, tailLen), len - tailLen, len))), flatB > 0 && parts.push(offsetPolylineAnchored(lastPortion(line, flatB), offset));
  let points = [], anchors = [];
  return parts.forEach((part, i) => {
    for (let j = i > 0 ? 2 : 0; j < part.points.length; j++)
      points.push(part.points[j]), anchors.push(part.anchors[j]);
  }), { points, anchors };
}
function lanePathOf(st, edge, route) {
  let k = laneKey(st, edge, route), hit = st.lanePaths[k];
  if (hit !== void 0) return hit;
  let lane = laneOf(st, edge, route);
  if (lane.points.length < 4)
    return st.lanePaths[k] = null, null;
  let e = st.graph.edges[edge], path = {
    route,
    look: lookOf(st, e, route),
    coords: lane.points,
    anchors: lane.anchors,
    kind: "lane",
    travel: travelSign(e.direction.get(route)),
    startDistance: 0,
    edge
  };
  return st.lanePaths[k] = path, path;
}
function guideOf(st, parts, edges) {
  let out = [];
  for (let p of parts)
    for (let i = 0; i < p.length; i += 2)
      out.length && Math.abs(out[out.length - 2] - p[i]) < 1e-6 && Math.abs(out[out.length - 1] - p[i + 1]) < 1e-6 || out.push(p[i], p[i + 1]);
  return st.smooth ? roundedPx(st, out, edges) : out;
}
function resolveTail(st, plan) {
  if (plan.mode) return;
  plan.mode = 2;
  let t = plan.tail, p = plan.port, portLane = laneOf(st, p.edge, t.route), parts = t.edges.map((s) => orientedPx(st, s.edge, s.forward)), far = t.edges[t.side === "end" ? t.edges.length - 1 : 0], farOffset = offsetTravel(st, far.edge, t.route, far.forward), portOffset = offsetTravel(st, p.edge, t.route, t.side === "end" ? p.end === "b" : p.end === "a"), portPx = preparedPx(st, p.edge), portPart = t.side === "end" ? lastPortion(p.end === "b" ? portPx : reversed(portPx), p.end === "b" ? st.frontB[p.edge] : st.frontA[p.edge]) : firstPortion(p.end === "a" ? portPx : reversed(portPx), p.end === "a" ? st.frontA[p.edge] : st.frontB[p.edge]), edges = [p.edge, ...t.edges.map((s) => s.edge)], guide = t.side === "end" ? guideOf(st, [portPart, ...parts], edges) : guideOf(st, [...parts, portPart], edges), slide = t.side === "end" ? offsetPolylineSlidingAnchored(guide, portOffset, farOffset) : offsetPolylineSlidingAnchored(guide, farOffset, portOffset);
  if (slide.points.length < 4) return;
  let lanePts = t.side === "end" ? p.end === "b" ? portLane.points : reversed(portLane.points) : p.end === "a" ? portLane.points : reversed(portLane.points);
  t.side === "end" ? (slide.points[0] = lanePts[lanePts.length - 2], slide.points[1] = lanePts[lanePts.length - 1]) : (slide.points[slide.points.length - 2] = lanePts[0], slide.points[slide.points.length - 1] = lanePts[1]);
  let { points: coords, anchors } = removeLoopsAnchored(slide.points, slide.anchors, SNAP_HOOK_LANES * st.spacing);
  if (coords.length < 4) return;
  let between = t.side === "end" ? [p.edge, far.edge] : [far.edge, p.edge], steps = t.side === "end" ? [{ edge: p.edge, forward: p.end === "b" }, ...t.edges] : [...t.edges, { edge: p.edge, forward: p.end === "a" }];
  plan.slide = splitAtNodes(st, t.route, coords, anchors, steps, p.node, between, !0), st.connPaths.set(plan.key, plan.slide), plan.mode = 1;
}
function islandPaths(st, isl) {
  if (isl.paths) return isl.paths;
  let g = st.graph, first = isl.steps[0], last = isl.steps[isl.steps.length - 1], guide = guideOf(st, isl.steps.map((s) => orientedPx(st, s.edge, s.forward)), isl.steps.map((s) => s.edge)), d0 = offsetTravel(st, first.edge, isl.route, first.forward), d1 = offsetTravel(st, last.edge, isl.route, last.forward), slide = offsetPolylineSlidingAnchored(guide, d0, d1);
  if (slide.points.length >= 4) {
    let e = g.edges[first.edge];
    return isl.paths = splitAtNodes(st, isl.route, slide.points, slide.anchors, isl.steps, first.forward ? e.a : e.b, [first.edge, last.edge], !0);
  }
  let lanes = [];
  for (let s of isl.steps) {
    let path = lanePathOf(st, s.edge, isl.route);
    path && lanes.push(path);
  }
  return isl.paths = lanes;
}
function assignDashPhase(st, route) {
  let g = st.graph, forwardOn = /* @__PURE__ */ new Map();
  for (let chain of g.chains.get(route) ?? [])
    for (let s of chain.steps) forwardOn.set(s.edge, s.forward);
  let travelEnd = (edge) => forwardOn.get(edge) === !1 ? "a" : "b", pieces = [], index = /* @__PURE__ */ new Map(), along = [], add = (p, withTravel) => {
    let list = p ? Array.isArray(p) ? p : [p] : [];
    if (list.length && !index.has(list[0])) {
      for (let q of list) index.set(q, pieces.length);
      pieces.push(list), along.push(withTravel);
    }
  }, addLane = (edge) => add(lanePathOf(st, edge, route), forwardOn.get(edge) !== !1);
  for (let e of g.edges) !st.short[e.id] && e.routes.includes(route) && addLane(e.id);
  for (let ji = 0; ji < st.junctions.length; ji++) {
    let { groups, tails } = planJunction(st, ji);
    for (let plan of tails)
      if (plan.tail.route === route)
        if (resolveTail(st, plan), plan.mode === 1) add(plan.slide, !0);
        else for (let { edge } of plan.tail.edges) addLane(edge);
    for (let grp of groups)
      if (grp.members.some((m) => m.route === route)) {
        buildGroup(st, grp);
        for (let m of grp.members) {
          if (m.route !== route || m.plan?.mode === 1) continue;
          let withTravel = !!m.plan || m.pu.end === travelEnd(m.pu.edge);
          add(st.connPaths.get(m.key), withTravel);
        }
      }
    for (let isl of st.junctions[ji].islands) {
      if (isl.route !== route) continue;
      let ps = islandPaths(st, isl);
      if (ps[0]?.kind === "connector") add(ps, !0);
      else for (let p of ps) add(p, !0);
    }
  }
  if (!pieces.length) return;
  let n = pieces.length, atPoint = /* @__PURE__ */ new Map(), endsAt = new Array(2 * n);
  for (let i = 0; i < n; i++) {
    let first = pieces[i][0].coords, last = pieces[i][pieces[i].length - 1].coords;
    for (let end = 0; end < 2; end++) {
      let x = end ? last[last.length - 2] : first[0], y = end ? last[last.length - 1] : first[1], row = atPoint.get(x);
      row || atPoint.set(x, row = /* @__PURE__ */ new Map());
      let list = row.get(y);
      list || row.set(y, list = []), list.push(i * 2 + end), endsAt[i * 2 + end] = list;
    }
  }
  let length = new Float64Array(n).fill(-1), at = new Float64Array(2 * n), reached = new Uint8Array(n), reach = (i, end, d) => {
    let l = length[i];
    if (l < 0) {
      l = 0;
      for (let p of pieces[i]) l += polylineLength(p.coords);
      length[i] = l;
    }
    let d0 = along[i] ? end ? d - l : d : end ? d + l : d;
    at[i * 2] = d0, at[i * 2 + 1] = along[i] ? end ? d : d + l : end ? d : d - l, reached[i] = 1;
  }, root = 0;
  chains: for (let chain of g.chains.get(route) ?? [])
    for (let s of chain.steps) {
      let lane = st.lanePaths[laneKey(st, s.edge, route)];
      if (lane) {
        root = index.get(lane);
        break chains;
      }
    }
  let queue = [];
  for (let next = -1; next < n; next++) {
    if (next >= 0) {
      if (reached[next]) continue;
      root = next;
    }
    reach(root, 0, 0), queue.length = 0, queue.push(root);
    for (let q = 0; q < queue.length; q++) {
      let i = queue[q];
      for (let end = 0; end < 2; end++) {
        let d = at[i * 2 + end];
        for (let code of endsAt[i * 2 + end]) {
          let o = code >> 1;
          reached[o] || (reach(o, code & 1, d), queue.push(o));
        }
      }
    }
    let least = 0;
    for (let i of queue) least = Math.min(least, at[i * 2], at[i * 2 + 1]);
    for (let i of queue) {
      let d0 = at[i * 2] - least;
      for (let p of pieces[i]) {
        p.startDistance = along[i] ? d0 : -d0;
        let l = pieces[i].length > 1 ? polylineLength(p.coords) : 0;
        d0 = along[i] ? d0 + l : d0 - l;
      }
    }
  }
}
function buildGroup(st, grp) {
  let plan = grp.members[0].plan;
  if (plan && (resolveTail(st, plan), plan.mode === 1))
    return;
  let missing = !1;
  for (let m of grp.members) st.connPaths.has(m.key) || (missing = !0);
  if (!missing) return;
  let g = st.graph, clique = [], ends = /* @__PURE__ */ new Map(), follows = !1;
  for (let m of grp.members) {
    if (st.connPaths.set(m.key, null), m.plan) continue;
    let laneU = laneOf(st, m.pu.edge, m.route), laneV = laneOf(st, m.pv.edge, m.route), from = m.pu.end === "b" ? laneU.points : reversed(laneU.points), to = m.pv.end === "a" ? laneV.points : reversed(laneV.points), made = m.via.length ? null : connector(from, to, st.spacing, cutDirection(st, m.pu.edge, m.pu.end), cutDirection(st, m.pv.edge, m.pv.end, !0), cornerRadius(st, [m.pu.edge, m.pv.edge]));
    ends.set(m, { from, to, made }), made && made.coords.length >= 4 && leavesLine(st, m, made.coords) && (follows = !0);
  }
  for (let m of grp.members) {
    if (m.plan) {
      buildTailConnector(st, m, clique);
      continue;
    }
    let { from, to, made } = ends.get(m);
    if ((m.via.length || follows) && buildViaConnector(st, m, from, to)) continue;
    let curve = made ?? connector(from, to, st.spacing, cutDirection(st, m.pu.edge, m.pu.end), cutDirection(st, m.pv.edge, m.pv.end, !0), cornerRadius(st, [m.pu.edge, m.pv.edge]));
    curve.coords.length < 4 || clique.push({ member: m, lateral: m.lateral, own: curve.coords, coords: curve.coords, corner: curve.corner });
  }
  let arcs = clique.filter((c) => !c.corner);
  arcs.length > 1 && deriveCliqueConnectors(arcs, st.spacing);
  for (let c of clique) {
    let m = c.member, conn = c.coords, node = g.nodes[m.pu.node], anchors = new Array(conn.length);
    for (let i = 0; i < conn.length; i += 2)
      anchors[i] = node.x * st.scale, anchors[i + 1] = node.y * st.scale;
    st.connPaths.set(m.key, splitAtNodes(st, m.route, conn, anchors, memberSteps(m), m.pu.node, [grp.edgeU, grp.edgeV], !1));
  }
}
function cutDirection(st, edge, end, leaving = !1) {
  let front = end === "b" ? st.frontB[edge] : st.frontA[edge];
  if (front <= 0) return null;
  let px = preparedPx(st, edge), before = trimPolyline(end === "b" ? px : reversed(px), 0, front);
  if (before.length < 4) return null;
  let d = endDirectionOver(before, st.spacing / 2);
  return d[0] === 0 && d[1] === 0 ? null : leaving ? [-d[0], -d[1]] : d;
}
function leavesLine(st, m, coords) {
  let uPx = preparedPx(st, m.pu.edge), vPx = preparedPx(st, m.pv.edge), line = lastPortion(m.pu.end === "b" ? uPx : reversed(uPx), m.pu.end === "b" ? st.frontB[m.pu.edge] : st.frontA[m.pu.edge]).concat(firstPortion(m.pv.end === "a" ? vPx : reversed(vPx), m.pv.end === "a" ? st.frontA[m.pv.edge] : st.frontB[m.pv.edge])), limit = Math.max(Math.abs(m.lateral), Math.abs(m.lateralOut)) + FOLLOW_ABOVE_LANES * st.spacing, g = st.graph;
  if (g.edges[m.pu.edge].order.length === 1 && g.edges[m.pv.edge].order.length === 1) {
    let node = g.nodes[m.pu.node], cover = Math.max(Math.abs(m.lateral), Math.abs(m.lateralOut)) + st.width / 2 + st.casing;
    if (distToPolyline(node.x * st.scale, node.y * st.scale, coords) > cover) return !0;
  }
  for (let i = 0; i < coords.length; i += 2) {
    let within = !1;
    for (let k = 2; k < line.length && !within; k += 2) {
      let x1 = line[k - 2], y1 = line[k - 1], dx = line[k] - x1, dy = line[k + 1] - y1, len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, ((coords[i] - x1) * dx + (coords[i + 1] - y1) * dy) / len)) : 0;
      within = Math.hypot(coords[i] - x1 - t * dx, coords[i + 1] - y1 - t * dy) <= limit;
    }
    if (!within) return !0;
  }
  return !1;
}
function distToPolyline(x, y, p) {
  let best = 1 / 0;
  for (let k = 2; k < p.length; k += 2) {
    let x1 = p[k - 2], y1 = p[k - 1], dx = p[k] - x1, dy = p[k + 1] - y1, len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(x - x1 - t * dx, y - y1 - t * dy));
  }
  return best;
}
function buildTailConnector(st, m, clique) {
  let t = m.plan.tail, p = m.pu, step = t.edges[t.side === "end" ? 0 : t.edges.length - 1], portLane = laneOf(st, p.edge, t.route), lane = laneOf(st, step.edge, t.route), tailPts = step.forward ? lane.points : reversed(lane.points), from = t.side === "end" ? p.end === "b" ? portLane.points : reversed(portLane.points) : tailPts, to = t.side === "end" ? tailPts : p.end === "a" ? portLane.points : reversed(portLane.points), made = connector(from, to, st.spacing, null, null, cornerRadius(st, [p.edge, ...t.edges.map((edge) => edge.edge)]));
  made.coords.length < 4 || clique.push({ member: m, lateral: 0, own: made.coords, coords: made.coords, corner: made.corner });
}
function buildViaConnector(st, m, from, to) {
  let centerline = [], length = 0, append = (pts) => {
    for (let i = 0; i < pts.length; i += 2) {
      let n = centerline.length;
      n && Math.abs(centerline[n - 2] - pts[i]) < 1e-6 && Math.abs(centerline[n - 1] - pts[i + 1]) < 1e-6 || (n && (length += Math.hypot(pts[i] - centerline[n - 2], pts[i + 1] - centerline[n - 1])), centerline.push(pts[i], pts[i + 1]));
    }
  }, uPx = preparedPx(st, m.pu.edge), vPx = preparedPx(st, m.pv.edge), middles = [];
  append(lastPortion(m.pu.end === "b" ? uPx : reversed(uPx), m.pu.end === "b" ? st.frontB[m.pu.edge] : st.frontA[m.pu.edge]));
  for (let step of m.via) {
    let before = length;
    append(orientedPx(st, step.edge, step.forward)), middles.push((before + length) / 2);
  }
  append(firstPortion(m.pv.end === "a" ? vPx : reversed(vPx), m.pv.end === "a" ? st.frontA[m.pv.edge] : st.frontB[m.pv.edge]));
  let knots = [];
  if (m.forked) {
    let total = length;
    m.via.forEach((step, i) => knots.push(middles[i] / total, offsetTravel(st, step.edge, m.route, step.forward)));
    let straight = (at) => m.lateral + (m.lateralOut - m.lateral) * at, steepest = (share2) => {
      let at = 0, offset = m.lateral, most = 0;
      for (let k = 0; k <= knots.length; k += 2) {
        let next = k < knots.length ? knots[k] : 1, nextOffset = k < knots.length ? straight(next) + (knots[k + 1] - straight(next)) * share2 : m.lateralOut;
        next > at && (most = Math.max(most, Math.abs(nextOffset - offset) / ((next - at) * total))), at = next, offset = nextOffset;
      }
      return most;
    }, share = 1;
    if (steepest(1) > MAX_SLIDE_SLOPE) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 12; i++) {
        let mid = (lo + hi) / 2;
        steepest(mid) > MAX_SLIDE_SLOPE ? hi = mid : lo = mid;
      }
      share = lo;
    }
    for (let k = 0; k < knots.length; k += 2) knots[k + 1] = straight(knots[k]) + (knots[k + 1] - straight(knots[k])) * share;
  }
  let guide = st.smooth ? roundedPx(st, centerline, [m.pu.edge, m.pv.edge, ...m.via.map((s) => s.edge)]) : centerline, slide = offsetPolylineSlidingAnchored(guide, m.lateral, m.lateralOut, 4, knots);
  if (slide.points.length < 4) return !1;
  slide.points[0] = from[from.length - 2], slide.points[1] = from[from.length - 1], slide.points[slide.points.length - 2] = to[0], slide.points[slide.points.length - 1] = to[1];
  let { points: coords, anchors } = removeLoopsAnchored(slide.points, slide.anchors, SNAP_HOOK_LANES * st.spacing);
  return coords.length < 4 ? !1 : (st.connPaths.set(m.key, splitAtNodes(st, m.route, coords, anchors, memberSteps(m), m.pu.node, [m.pu.edge, m.pv.edge], !0)), !0);
}
function memberSteps(m) {
  let t = m.plan?.tail;
  if (t) {
    let p = m.pu, step = t.edges[t.side === "end" ? 0 : t.edges.length - 1];
    return t.side === "end" ? [{ edge: p.edge, forward: p.end === "b" }, step] : [step, { edge: p.edge, forward: p.end === "a" }];
  }
  return [{ edge: m.pu.edge, forward: m.pu.end === "b" }, ...m.via, { edge: m.pv.edge, forward: m.pv.end === "a" }];
}
function splitAtNodes(st, route, coords, anchors, steps, node, between, slide) {
  let g = st.graph, cut = [], c = coords, a = anchors;
  for (let k = 0; k + 1 < steps.length; k++) {
    let [i, t] = nodeCut(st, c, a, steps[k], steps[k + 1], slide), head, headA;
    if (t <= 0 || t >= 1) {
      let at = t <= 0 ? i : i + 2;
      head = c.slice(0, at + 2), headA = a.slice(0, at + 2), c = c.slice(at), a = a.slice(at);
    } else {
      let x = c[i] + (c[i + 2] - c[i]) * t, y = c[i + 1] + (c[i + 3] - c[i + 1]) * t, ax = a[i] + (a[i + 2] - a[i]) * t, ay = a[i + 1] + (a[i + 3] - a[i + 1]) * t;
      head = c.slice(0, i + 2).concat(x, y), headA = a.slice(0, i + 2).concat(ax, ay), c = [x, y, ...c.slice(i + 2)], a = [ax, ay, ...a.slice(i + 2)];
    }
    cut.push({ c: head, a: headA, step: steps[k], length: polylineLength(head) });
  }
  cut.push({ c, a, step: steps[steps.length - 1], length: polylineLength(c) });
  let kept = [], pending2 = [];
  for (let p of cut) {
    if (p.length < MIN_PIECE_PX) {
      pending2.push(p);
      continue;
    }
    for (let q of pending2.reverse())
      p.c = q.c.concat(p.c.slice(2)), p.a = q.a.concat(p.a.slice(2));
    pending2 = [], kept.push(p);
  }
  if (kept.length) {
    let last = kept[kept.length - 1];
    for (let q of pending2)
      last.c = last.c.concat(q.c.slice(2)), last.a = last.a.concat(q.a.slice(2));
  } else {
    let longest = cut.reduce((x, y) => y.length > x.length ? y : x);
    kept.push({ ...longest, c: coords, a: anchors });
  }
  let cleanPair = (c2, a2) => {
    let outC = [], outA = [];
    for (let i = 0; i < c2.length; i += 2) {
      let n = outC.length;
      n >= 2 && Math.abs(outC[n - 2] - c2[i]) < 1e-6 && Math.abs(outC[n - 1] - c2[i + 1]) < 1e-6 || (outC.push(c2[i], c2[i + 1]), i + 1 < a2.length && outA.push(a2[i], a2[i + 1]));
    }
    return [outC, outA];
  };
  return kept.map(({ c: c2, a: a2, step }) => {
    let e = g.edges[step.edge], [coords2, anchors2] = cleanPair(c2, a2);
    return {
      route,
      look: lookOf(st, e, route),
      coords: coords2,
      anchors: anchors2,
      kind: "connector",
      travel: travelSign(e.direction.get(route)) * (step.forward ? 1 : -1),
      startDistance: 0,
      edge: step.edge,
      node,
      between
    };
  });
}
function signedOffset(line, x, y) {
  let best = 1 / 0, off = 0;
  for (let i = 0; i + 3 < line.length; i += 2) {
    let x1 = line[i], y1 = line[i + 1], dx = line[i + 2] - x1, dy = line[i + 3] - y1, l2 = dx * dx + dy * dy;
    if (!l2) continue;
    let t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)), d = Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
    d < best && (best = d, off = (dx * (y - y1) - dy * (x - x1)) / Math.sqrt(l2));
  }
  return off;
}
function nodeCut(st, c, a, from, to, slide) {
  let e = st.graph.edges[from.edge], n = st.graph.nodes[from.forward ? e.b : e.a], nx = n.x * st.scale, ny = n.y * st.scale, din = endDirectionOver(orientedPx(st, from.edge, from.forward), st.spacing), dout = startDirectionOver(orientedPx(st, to.edge, to.forward), st.spacing), ux = din[0] + dout[0], uy = din[1] + dout[1], ul = Math.hypot(ux, uy), p = slide ? a : c, crossing = (shift) => {
    let best2 = 1 / 0, bi2 = 0, bt2 = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      let f0 = (p[i] - nx) * ux + (p[i + 1] - ny) * uy - shift, f1 = (p[i + 2] - nx) * ux + (p[i + 3] - ny) * uy - shift;
      if (f0 < 0 == f1 < 0) continue;
      let t = f0 / (f0 - f1), d = Math.hypot(c[i] + (c[i + 2] - c[i]) * t - nx, c[i + 1] + (c[i + 3] - c[i + 1]) * t - ny);
      d < best2 && ([best2, bi2, bt2] = [d, i, t]);
    }
    return best2 < 1 / 0 ? [bi2, bt2] : null;
  };
  if (ul > 1e-6) {
    let shift = 0;
    if (!slide) {
      let m = c.length, lu = signedOffset(orientedPx(st, from.edge, from.forward), c[0], c[1]), lv = signedOffset(orientedPx(st, to.edge, to.forward), c[m - 2], c[m - 1]), sin = din[0] * dout[1] - din[1] * dout[0], cos = din[0] * dout[0] + din[1] * dout[1], d = lu - lv;
      Math.abs(sin) > 1e-9 && (shift = Math.max(-Math.abs(d) * ul, Math.min(Math.abs(d) * ul, d * (1 + cos) / sin)));
    }
    let hit = crossing(shift) ?? (shift ? crossing(0) : null);
    if (hit) return hit;
  }
  let best = 1 / 0, bi = 0, bt = 0;
  for (let i = 0; i + 3 < c.length; i += 2) {
    let dx = c[i + 2] - c[i], dy = c[i + 3] - c[i + 1], len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, ((nx - c[i]) * dx + (ny - c[i + 1]) * dy) / len)) : 0, d = Math.hypot(c[i] + dx * t - nx, c[i + 1] + dy * t - ny);
    d < best && ([best, bi, bt] = [d, i, t]);
  }
  return [bi, bt];
}
function buildJunctions(g, short, edgeLen, dirA, dirB, halfWidth) {
  let N = g.nodes.length, parent = new Int32Array(N);
  for (let n = 0; n < N; n++) parent[n] = n;
  let find = (x) => {
    for (; parent[x] !== x; ) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let e of g.edges) short[e.id] && (parent[find(e.a)] = find(e.b));
  let byRoot = /* @__PURE__ */ new Map(), junctionOf = new Array(N), portIndex = new Int32Array(2 * g.edges.length).fill(-1);
  for (let n = 0; n < N; n++) {
    let root = find(n), j = byRoot.get(root);
    j || byRoot.set(root, j = { ports: [], transitions: [], tails: [], islands: [], edges: [] }), junctionOf[n] = j;
    for (let p of g.nodes[n].ports)
      j.edges.push(p.edge), !short[p.edge] && (portIndex[p.edge * 2 + (p.end === "a" ? 0 : 1)] = j.ports.length, j.ports.push({ edge: p.edge, end: p.end, node: n, dir: p.end === "a" ? dirA[p.edge] : dirB[p.edge], hw: halfWidth(g.edges[p.edge]) }));
  }
  let stack = [], onStack = new Uint8Array(g.edges.length), follow = (route, edge, entryNode) => {
    let found = [], visit = (cur, curNode) => {
      stack.push({ edge: cur, entryNode: curNode }), onStack[cur]++;
      let e = g.edges[cur], far = e.a === curNode ? e.b : e.a, at = g.nodes[far], onward = !1, path = null;
      for (let t2 of at.transitions) {
        if (t2.route !== route || t2.from < 0 || t2.to < 0) continue;
        let pa = at.ports[t2.from], pb = at.ports[t2.to], next = pa.edge === cur && pb.edge !== cur ? pb : pb.edge === cur && pa.edge !== cur ? pa : null;
        next && (short[next.edge] && onStack[next.edge] || (onward = !0, short[next.edge] ? visit(next.edge, far) : found.push({ edge: next.edge, end: next.end, node: far, walked: path ?? (path = stack.slice()) })));
      }
      onward || found.push({ edge: -1, end: "a", node: far, walked: path ?? (path = stack.slice()) }), onStack[cur]--, stack.pop();
    };
    return visit(edge, entryNode), found;
  }, lifted = /* @__PURE__ */ new Map(), tailsSeen = /* @__PURE__ */ new Set();
  for (let node of g.nodes) {
    let j = junctionOf[node.id], root = find(node.id);
    for (let t of node.transitions) {
      if (t.from < 0 || t.to < 0) continue;
      let from = node.ports[t.from], to = node.ports[t.to];
      if (!short[from.edge] && !short[to.edge]) {
        let u = portIndex[from.edge * 2 + (from.end === "a" ? 0 : 1)], v = portIndex[to.edge * 2 + (to.end === "a" ? 0 : 1)];
        u >= 0 && v >= 0 && j.transitions.push({ route: t.route, u, v, via: [] });
        continue;
      }
      if (short[from.edge] && short[to.edge]) continue;
      let inward = !short[from.edge], drawn = inward ? from : to, here = portIndex[drawn.edge * 2 + (drawn.end === "a" ? 0 : 1)];
      if (!(here < 0))
        for (let out of follow(t.route, (inward ? to : from).edge, node.id)) {
          let steps = out.walked.map((w) => ({ edge: w.edge, forward: g.edges[w.edge].a === w.entryNode })), via = inward ? steps : steps.reverse().map((w) => ({ edge: w.edge, forward: !w.forward }));
          if (out.edge < 0) {
            let key2 = `${root}|${t.route}|${here}|${via.map((w) => w.edge).join(",")}`;
            if (tailsSeen.has(key2)) continue;
            tailsSeen.add(key2), j.tails.push({ route: t.route, port: here, side: inward ? "end" : "start", edges: via });
            continue;
          }
          let there = portIndex[out.edge * 2 + (out.end === "a" ? 0 : 1)];
          if (there < 0 || junctionOf[out.node] !== j) continue;
          let key = `${root}|${t.route}|${Math.min(here, there)}|${Math.max(here, there)}`, length = via.reduce((sum, w) => sum + edgeLen[w.edge], 0), crossing = inward ? { route: t.route, u: here, v: there, via } : { route: t.route, u: there, v: here, via }, known = lifted.get(key);
          if (known) {
            length < known.length && (j.transitions[known.index] = crossing, known.length = length);
            continue;
          }
          lifted.set(key, { index: j.transitions.length, length }), j.transitions.push(crossing);
        }
    }
  }
  let routeAt = /* @__PURE__ */ new Map(), routeIdx = (r) => {
    let i = routeAt.get(r);
    return i === void 0 && routeAt.set(r, i = routeAt.size), i;
  };
  for (let r of g.routes.keys()) routeIdx(r);
  for (let r of g.chains.keys()) routeIdx(r);
  for (let j of byRoot.values()) {
    for (let t of j.transitions) routeIdx(t.route);
    for (let t of j.tails) routeIdx(t.route);
  }
  let R = routeAt.size, covered = new Uint8Array(g.edges.length * R);
  for (let j of byRoot.values()) {
    for (let t of j.transitions) {
      let r = routeAt.get(t.route);
      for (let v of t.via) covered[v.edge * R + r] = 1;
    }
    for (let t of j.tails) {
      let r = routeAt.get(t.route);
      for (let v of t.edges) covered[v.edge * R + r] = 1;
    }
  }
  let nodeOf = (s, start) => s.forward === start ? g.edges[s.edge].a : g.edges[s.edge].b, portJoinedTo = (j, route, node, edge) => {
    let stems = /* @__PURE__ */ new Set(), n = g.nodes[node];
    for (let t of n.transitions) {
      if (t.route !== route || t.from < 0 || t.to < 0) continue;
      let pa = n.ports[t.from], pb = n.ports[t.to];
      pa.edge === edge && short[pb.edge] && stems.add(pb.edge), pb.edge === edge && short[pa.edge] && stems.add(pa.edge);
    }
    if (!stems.size) return -1;
    for (let t of n.transitions) {
      if (t.route !== route || t.from < 0 || t.to < 0) continue;
      let pa = n.ports[t.from], pb = n.ports[t.to], drawn = stems.has(pb.edge) && !short[pa.edge] ? pa : stems.has(pa.edge) && !short[pb.edge] ? pb : null;
      if (drawn && drawn.edge !== edge) return portIndex[drawn.edge * 2 + (drawn.end === "a" ? 0 : 1)];
    }
    return -1;
  };
  for (let [route, chains] of g.chains) {
    let r = routeAt.get(route);
    for (let chain of chains) {
      let steps = chain.steps;
      for (let i = 0; i < steps.length; i++) {
        if (!short[steps[i].edge] || covered[steps[i].edge * R + r]) continue;
        let k = i;
        for (; k < steps.length && short[steps[k].edge] && !covered[steps[k].edge * R + r]; ) k++;
        let run = steps.slice(i, k).map((s) => ({ edge: s.edge, forward: s.forward }));
        for (let s of run) covered[s.edge * R + r] = 1;
        let first = run[0], last = run[run.length - 1], j = junctionOf[nodeOf(first, !0)], u = portJoinedTo(j, route, nodeOf(first, !0), first.edge), v = portJoinedTo(j, route, nodeOf(last, !1), last.edge);
        u >= 0 && v >= 0 && u !== v ? j.transitions.push({ route, u, v, via: run }) : u >= 0 ? j.tails.push({ route, port: u, side: "end", edges: run }) : v >= 0 ? j.tails.push({ route, port: v, side: "start", edges: run }) : j.islands.push({ route, steps: run }), i = k - 1;
      }
    }
  }
  return [...byRoot.values()];
}
function junctionFronts(g, junctions, laneOffsetTravel, spacing, routeIndex, routeCount) {
  let need = new Float64Array(2 * g.edges.length), change = new Float64Array(2 * g.edges.length), continues = new Uint8Array(2 * g.edges.length * routeCount), markContinues = (p, route) => {
    continues[(2 * p.edge + (p.end === "a" ? 0 : 1)) * routeCount + routeIndex.get(route)] = 1;
  };
  for (let j of junctions) {
    let ports = j.ports, portNeed = new Float64Array(ports.length), active = new Uint8Array(ports.length);
    for (let t of j.transitions)
      active[t.u] = 1, active[t.v] = 1, markContinues(ports[t.u], t.route), markContinues(ports[t.v], t.route);
    for (let t of j.tails)
      active[t.port] = 1, markContinues(ports[t.port], t.route);
    for (let i = 0; i < ports.length; i++)
      if (active[i])
        for (let k = 0; k < ports.length; k++) {
          if (k === i || !active[k]) continue;
          let cos = ports[i].dir[0] * ports[k].dir[0] + ports[i].dir[1] * ports[k].dir[1], sin = Math.sqrt(Math.max(0, 1 - cos * cos)), t;
          sin < 1e-3 ? t = cos > 0 ? 6 * spacing : 0 : t = (ports[k].hw + ports[i].hw * cos) / sin, t = Math.max(0, t), t > 0 && (t += MIN_FRONT_MARGIN_LANES * spacing), portNeed[i] = Math.max(portNeed[i], Math.min(t, 8 * spacing));
        }
    let portChange = new Float64Array(ports.length);
    for (let t of j.transitions) {
      let u = ports[t.u], v = ports[t.v], oIn = laneOffsetTravel(g.edges[u.edge], t.route, u.end === "b"), oOut = laneOffsetTravel(g.edges[v.edge], t.route, v.end === "a"), shift = Math.abs(oIn - oOut);
      if (shift < 1e-6) continue;
      let len = Math.max(2.5 * shift, 3 * spacing), cross = Math.abs(ports[t.u].dir[0] * ports[t.v].dir[1] - ports[t.u].dir[1] * ports[t.v].dir[0]), margin = cross > 1e-3 ? MIN_FRONT_MARGIN_LANES * spacing : 0;
      portChange[t.u] = Math.max(portChange[t.u], len / 2, Math.abs(oOut) * cross + margin), portChange[t.v] = Math.max(portChange[t.v], len / 2, Math.abs(oIn) * cross + margin);
    }
    for (let i = 0; i < ports.length; i++) portNeed[i] = Math.max(portNeed[i], portChange[i]);
    ports.forEach((p, i) => change[2 * p.edge + (p.end === "a" ? 0 : 1)] = portChange[i]);
    for (let t of j.tails) {
      let p = ports[t.port], first = t.edges[t.side === "end" ? 0 : t.edges.length - 1], oIn = laneOffsetTravel(g.edges[p.edge], t.route, p.end === "b"), oOut = laneOffsetTravel(g.edges[first.edge], t.route, first.forward), shift = Math.abs(oIn - oOut);
      shift < 1e-6 || (portNeed[t.port] = Math.max(portNeed[t.port], Math.max(2.5 * shift, 3 * spacing) / 2));
    }
    ports.forEach((p, i) => need[2 * p.edge + (p.end === "a" ? 0 : 1)] = portNeed[i]);
  }
  return { need, change, continues };
}
function lastPortion(p, dist) {
  let n = p.length / 2;
  if (dist <= 0 || n < 2) return [p[p.length - 2], p[p.length - 1]];
  let out = [], remaining = dist;
  for (let i = n - 1; i > 0; i--) {
    let ax = p[i * 2 - 2], ay = p[i * 2 - 1], bx = p[i * 2], by = p[i * 2 + 1], l = Math.hypot(bx - ax, by - ay);
    if (out.unshift(bx, by), l >= remaining) {
      let f = 1 - remaining / l;
      return out.unshift(ax + (bx - ax) * f, ay + (by - ay) * f), out;
    }
    remaining -= l;
  }
  return out.unshift(p[0], p[1]), out;
}
function firstPortion(p, dist) {
  return reversed(lastPortion(reversed(p), dist));
}
function travelSign(d) {
  return d === 1 ? 1 : d === -1 ? -1 : 0;
}
function deriveCliqueConnectors(clique, spacing) {
  let ref = clique[0], refLen = polylineLength(ref.own);
  for (let c of clique) {
    let len = polylineLength(c.own);
    len > refLen && (ref = c, refLen = len);
  }
  if (ref.own.length <= 4 || refLen < CLIQUE_MIN_REF_LANES * spacing) return;
  let turning = signedTurning(ref.own);
  for (let c of clique) {
    if (c === ref) continue;
    let d = c.lateral - ref.lateral, expected = refLen + d * turning;
    if (expected < 0.25 * refLen) continue;
    let off = offsetPolyline(ref.own, d);
    if (off.length < 4) continue;
    let ratio = polylineLength(off) / expected;
    if (ratio > 1.1 || ratio < 0.9 || Math.abs(signedTurning(off)) > Math.abs(turning) + 0.6) continue;
    let gapStart = Math.hypot(off[0] - c.own[0], off[1] - c.own[1]), gapEnd = Math.hypot(off[off.length - 2] - c.own[c.own.length - 2], off[off.length - 1] - c.own[c.own.length - 1]);
    gapStart > spacing / 2 || gapEnd > spacing / 2 || (off[0] = c.own[0], off[1] = c.own[1], off[off.length - 2] = c.own[c.own.length - 2], off[off.length - 1] = c.own[c.own.length - 1], c.coords = off);
  }
}
function signedTurning(p) {
  let total = 0;
  for (let i = 4; i < p.length; i += 2) {
    let ax = p[i - 2] - p[i - 4], ay = p[i - 1] - p[i - 3], bx = p[i] - p[i - 2], by = p[i + 1] - p[i - 1];
    total += Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  }
  return total;
}
function connector(from, to, spacing, tpAt = null, tqAt = null, bundleRadius = 0) {
  let P = [from[from.length - 2], from[from.length - 1]], Q = [to[0], to[1]], tp = tpAt ?? endDirectionOver(from, spacing / 2), tqIn = tqAt ?? startDirectionOver(to, spacing / 2), tq = [-tqIn[0], -tqIn[1]], chord = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
  if (chord < 1e-6) return { coords: [], corner: !1 };
  if (Math.abs((Q[0] - P[0]) * tp[1] - (Q[1] - P[1]) * tp[0]) < 0.05 && tp[0] * tqIn[0] + tp[1] * tqIn[1] > 0.9999) return { coords: [P[0], P[1], Q[0], Q[1]], corner: !1 };
  let corner = cornerTurn(P, tp, Q, tq, chord, spacing, bundleRadius);
  if (corner) return { coords: corner, corner: !0 };
  let samples = Math.max(8, Math.min(32, Math.round(chord / Math.max(2, spacing / 3)))), coords = connectorCurve(P, tp, Q, tq, samples), intended = Math.acos(Math.max(-1, Math.min(1, tp[0] * tqIn[0] + tp[1] * tqIn[1]))), maxTurn = Math.min(Math.PI, intended + 0.6), ux = (Q[0] - P[0]) / chord, uy = (Q[1] - P[1]) / chord, staysBetween = (c) => {
    for (let i = 0; i < c.length; i += 2) {
      let s = (c[i] - P[0]) * ux + (c[i + 1] - P[1]) * uy;
      if (s < -0.01 || s > chord + 0.01) return !1;
    }
    return !0;
  }, turnsShort = (c) => !selfIntersects(c) && Math.abs(signedTurning(c)) <= maxTurn && staysBetween(c);
  for (let scale = 0.7; scale > 0.01 && !turnsShort(coords); scale *= 0.7) coords = connectorCurve(P, tp, Q, tq, samples, scale);
  return { coords, corner: !1 };
}
function cornerTurn(P, tp, Q, tq, chord, spacing, bundleRadius = 0) {
  let I = intersectLines(P[0], P[1], P[0] + tp[0], P[1] + tp[1], Q[0], Q[1], Q[0] + tq[0], Q[1] + tq[1]);
  if (!I) return null;
  let t = (I[0] - P[0]) * tp[0] + (I[1] - P[1]) * tp[1], u = (I[0] - Q[0]) * tq[0] + (I[1] - Q[1]) * tq[1];
  if (t <= 0.01 || u <= 0.01 || t + u > CORNER_MAX_REACH * chord || Math.acos(Math.max(-1, Math.min(1, -(tp[0] * tq[0] + tp[1] * tq[1])))) * 180 / Math.PI < CORNER_MIN_TURN_DEG) return null;
  let cosInterior = Math.max(-1, Math.min(1, tp[0] * tq[0] + tp[1] * tq[1])), tanHalf = Math.sqrt(Math.max(0, 1 - cosInterior) / Math.max(1e-9, 1 + cosInterior)), L = Math.min(
    Math.max(CORNER_RADIUS_LANES * spacing, bundleRadius * tanHalf),
    0.45 * t,
    0.45 * u
  ), A = [I[0] - tp[0] * L, I[1] - tp[1] * L], B = [I[0] - tq[0] * L, I[1] - tq[1] * L], arc = arcFillet(A[0], A[1], B[0], B[1], I[0], I[1]), out = [], add = (x, y) => {
    let n = out.length;
    n >= 2 && Math.abs(out[n - 2] - x) < 1e-6 && Math.abs(out[n - 1] - y) < 1e-6 || out.push(x, y);
  };
  add(P[0], P[1]);
  for (let i = 0; i < arc.length; i += 2) add(arc[i], arc[i + 1]);
  return add(Q[0], Q[1]), out;
}

// src/render/tessellate.ts
function addPiece(pieces, first, count, edge) {
  if (count <= 0) return;
  let last = pieces[pieces.length - 1];
  last && last[2] === edge && last[0] + last[1] === first ? last[1] += count : pieces.push([first, count, edge]);
}
function splitRanges(group, pieces, bright) {
  if (!pieces.some((p) => bright.has(p[2]))) return { dimmed: group[1] ? [[group[0], group[1]]] : [], bright: [] };
  let out = { dimmed: [], bright: [] };
  for (let [first, count, edge] of pieces) {
    let side = bright.has(edge) ? out.bright : out.dimmed, last = side[side.length - 1];
    last && last[0] + last[1] === first ? last[1] += count : side.push([first, count]);
  }
  return out;
}
var MITER_LIMIT = 2, DEG_PER_TRIANGLE = 15, FLOATS_PER_VERTEX = 9, MeshBuilder = class {
  constructor(vertexCapacity, indexCapacity) {
    __publicField(this, "v");
    __publicField(this, "c");
    __publicField(this, "i");
    __publicField(this, "nv", 0);
    __publicField(this, "ni", 0);
    this.v = new Float32Array(vertexCapacity * FLOATS_PER_VERTEX), this.c = new Uint8Array(vertexCapacity * 4), this.i = new Uint32Array(indexCapacity);
  }
  reset() {
    this.nv = 0, this.ni = 0;
  }
  reserve(vertices, indices) {
    for (; (this.nv + vertices) * FLOATS_PER_VERTEX > this.v.length; ) this.growV();
    for (; this.ni + indices > this.i.length; ) this.growI();
  }
  growV() {
    let v = new Float32Array(this.v.length * 2);
    v.set(this.v), this.v = v;
    let c = new Uint8Array(this.c.length * 2);
    c.set(this.c), this.c = c;
  }
  growI() {
    let i = new Uint32Array(this.i.length * 2);
    i.set(this.i), this.i = i;
  }
  vertex(ax, ay, dx, dy, ex, ey, nx, ny, s, color) {
    (this.nv + 1) * FLOATS_PER_VERTEX > this.v.length && this.growV();
    let o = this.nv * FLOATS_PER_VERTEX;
    this.v[o] = ax, this.v[o + 1] = ay, this.v[o + 2] = dx, this.v[o + 3] = dy, this.v[o + 4] = ex, this.v[o + 5] = ey, this.v[o + 6] = nx, this.v[o + 7] = ny, this.v[o + 8] = s;
    let co = this.nv * 4;
    return this.c[co] = color[0], this.c[co + 1] = color[1], this.c[co + 2] = color[2], this.c[co + 3] = color[3], this.nv++;
  }
  tri(a, b, c) {
    this.ni + 3 > this.i.length && this.growI(), this.i[this.ni++] = a, this.i[this.ni++] = b, this.i[this.ni++] = c;
  }
  quad(a1, a2, b1, b2) {
    this.tri(a1, a2, b1), this.tri(a2, b2, b1);
  }
};
function normalizeColor(css) {
  let ctx = typeof OffscreenCanvas < "u" ? new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: !0 }) : typeof document < "u" ? document.createElement("canvas").getContext("2d", { willReadFrequently: !0 }) : null;
  if (!ctx) return null;
  ctx.fillStyle = "#000000", ctx.fillStyle = css;
  let a = ctx.fillStyle;
  if (ctx.fillStyle = "#ffffff", ctx.fillStyle = css, a !== ctx.fillStyle || typeof a != "string") return null;
  if (/^(#|rgba?\()/i.test(a)) return a;
  ctx.clearRect(0, 0, 1, 1), ctx.fillRect(0, 0, 1, 1);
  let [r, g, bl, al] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${bl}, ${al / 255})`;
}
function parseColor(css, normalized = !1) {
  let out = new Uint8Array([136, 136, 136, 255]), hex = css.trim(), m = /^#([0-9a-f]{3,8})$/i.exec(hex);
  if (m) {
    let h = m[1];
    return h.length === 3 || h.length === 4 ? (out[0] = parseInt(h[0] + h[0], 16), out[1] = parseInt(h[1] + h[1], 16), out[2] = parseInt(h[2] + h[2], 16), out[3] = h.length === 4 ? parseInt(h[3] + h[3], 16) : 255) : (h.length === 6 || h.length === 8) && (out[0] = parseInt(h.slice(0, 2), 16), out[1] = parseInt(h.slice(2, 4), 16), out[2] = parseInt(h.slice(4, 6), 16), out[3] = h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255), out;
  }
  let named = {
    black: "#000000",
    white: "#ffffff",
    red: "#ff0000",
    green: "#008000",
    blue: "#0000ff",
    yellow: "#ffff00",
    orange: "#ffa500",
    purple: "#800080",
    gray: "#808080",
    grey: "#808080",
    silver: "#c0c0c0",
    navy: "#000080",
    magenta: "#ff00ff",
    fuchsia: "#ff00ff",
    lime: "#00ff00",
    brown: "#a52a2a",
    teal: "#008080",
    maroon: "#800000"
  };
  if (named[hex.toLowerCase()]) return parseColor(named[hex.toLowerCase()]);
  let rgb = /^rgba?\(([^)]+)\)$/i.exec(hex);
  if (rgb) {
    let parts = rgb[1].split(/[\s,/]+/).filter((s) => s.length);
    for (let i = 0; i < 3 && i < parts.length; i++) {
      let v = parts[i].endsWith("%") ? parseFloat(parts[i]) * 255 / 100 : parseFloat(parts[i]);
      out[i] = Math.round(Math.max(0, Math.min(255, v || 0)));
    }
    if (parts.length > 3) {
      let a = parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      out[3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
    return out;
  }
  let norm = normalized ? null : normalizeColor(hex);
  return norm ? parseColor(norm, !0) : out;
}
var TessellateCache = class {
  constructor() {
    /** null marks a path met once: its triangles are kept from the second build on. */
    __publicField(this, "chunks", /* @__PURE__ */ new WeakMap());
    __publicField(this, "out", null);
    __publicField(this, "key", "");
  }
  clear() {
    this.chunks = /* @__PURE__ */ new WeakMap(), this.out = null, this.key = "";
  }
  /** @internal */
  builderFor(opts, estimate) {
    let key = `${opts.scale}|${opts.origin[0]}|${opts.origin[1]}|${opts.unitsPerMercator ?? 1}`;
    return key !== this.key && (this.chunks = /* @__PURE__ */ new WeakMap(), this.key = key), this.out || (this.out = new MeshBuilder(Math.max(64, estimate * 3), Math.max(192, estimate * 9))), this.out.reset(), this.out;
  }
  /** @internal */
  emit(b, p, color, opts, before = null, after = null) {
    let hit = this.chunks.get(p), seams = seamKey(before, after);
    if (hit && hit.startDistance === p.startDistance && hit.color === p.look.color && hit.seams === seams) {
      appendChunk(b, hit);
      return;
    }
    let nv = b.nv, ni = b.ni;
    if (tessellatePath(b, p.coords, p.anchors, color, p.startDistance, opts, before, after), hit === void 0) {
      this.chunks.set(p, null);
      return;
    }
    let indices = new Uint32Array(b.ni - ni);
    for (let k = 0; k < indices.length; k++) indices[k] = b.i[ni + k] - nv;
    this.chunks.set(p, {
      vertices: b.v.slice(nv * FLOATS_PER_VERTEX, b.nv * FLOATS_PER_VERTEX),
      colors: b.c.slice(nv * 4, b.nv * 4),
      indices,
      vertexCount: b.nv - nv,
      startDistance: p.startDistance,
      color: p.look.color,
      seams
    });
  }
};
function appendChunk(b, chunk) {
  b.reserve(chunk.vertexCount, chunk.indices.length), b.v.set(chunk.vertices, b.nv * FLOATS_PER_VERTEX), b.c.set(chunk.colors, b.nv * 4);
  let base = b.nv;
  for (let k = 0; k < chunk.indices.length; k++) b.i[b.ni + k] = chunk.indices[k] + base;
  b.nv += chunk.vertexCount, b.ni += chunk.indices.length;
}
function tessellate(paths, opts) {
  let est = 0;
  for (let p of paths) est += p.coords.length;
  let cache2 = opts.cache ?? null, b = cache2 ? cache2.builderFor(opts, est) : new MeshBuilder(Math.max(64, est * 3), Math.max(192, est * 9)), colorCache = /* @__PURE__ */ new Map(), groups = [], groupRoutes = [], groupLooks = [], groupDots = [], groupPieces = [], groupDotPieces = [], byRoute = /* @__PURE__ */ new Map();
  for (let p of paths) {
    let byLook = byRoute.get(p.route);
    byLook || byRoute.set(p.route, byLook = /* @__PURE__ */ new Map());
    let l = byLook.get(p.look);
    l || byLook.set(p.look, l = []), l.push(p);
  }
  let order = opts.drawOrder ?? [...byRoute.keys()];
  for (let rid of order) {
    let byLook = byRoute.get(rid);
    if (byLook)
      for (let [look, list] of byLook) {
        let start = b.ni, c = colorCache.get(look.color);
        c || colorCache.set(look.color, c = parseColor(look.color));
        let pieces = [];
        for (let k = 0; k < list.length; k++) {
          let p = list[k], from = b.ni, before = k > 0 ? seamDirection(list[k - 1], p, !0) : null, after = k + 1 < list.length ? seamDirection(p, list[k + 1], !1) : null;
          cache2 ? cache2.emit(b, p, c, opts, before, after) : tessellatePath(b, p.coords, p.anchors, c, p.startDistance, opts, before, after), addPiece(pieces, from, b.ni - from, p.edge);
        }
        if (b.ni > start) {
          groups.push([start, b.ni - start]), groupRoutes.push(rid), groupLooks.push(look), groupPieces.push(pieces);
          let dots = b.ni, dotPieces = [];
          if (opts.width && look.dash && look.dash[0] === 0 && look.dash[1] > 0)
            for (let p of list) {
              let from = b.ni;
              dotsOnPath(b, p.coords, p.anchors, c, p.startDistance, look.dash[1] * opts.width, opts), addPiece(dotPieces, from, b.ni - from, p.edge);
            }
          groupDots.push([dots, b.ni - dots]), groupDotPieces.push(dotPieces);
        }
      }
  }
  return {
    vertices: b.v.subarray(0, b.nv * FLOATS_PER_VERTEX),
    colors: b.c.subarray(0, b.nv * 4),
    indices: b.i.subarray(0, b.ni),
    vertexCount: b.nv,
    indexCount: b.ni,
    groups,
    groupRoutes,
    groupLooks,
    groupDots,
    groupPieces,
    groupDotPieces
  };
}
function dotsOnPath(b, px, anchorsPx, color, startDistance, period, opts) {
  let n = px.length / 2;
  if (n < 2) return;
  let total = 0;
  for (let i = 1; i < n; i++) total += Math.hypot(px[i * 2] - px[i * 2 - 2], px[i * 2 + 1] - px[i * 2 - 1]);
  if (total <= 0) return;
  let back = startDistance < 0, s0 = Math.abs(startDistance), lo = back ? s0 - total : s0, { scale, origin } = opts, upm = opts.unitsPerMercator ?? 1, seg = 1, before = 0, len = Math.hypot(px[2] - px[0], px[3] - px[1]), first = Math.ceil((lo - period / 2) / period), count = Math.max(0, Math.ceil((lo + total - period / 2) / period) - first);
  for (let k = 0; k < count; k++) {
    let center = period / 2 + (back ? first + count - 1 - k : first + k) * period, at = back ? s0 - center : center - s0;
    for (; seg < n - 1 && at > before + len; )
      before += len, seg++, len = Math.hypot(px[seg * 2] - px[seg * 2 - 2], px[seg * 2 + 1] - px[seg * 2 - 1]);
    let t = len > 0 ? Math.max(0, Math.min(1, (at - before) / len)) : 0, i = (seg - 1) * 2, j = seg * 2, x = px[i] + (px[j] - px[i]) * t, y = px[i + 1] + (px[j + 1] - px[i + 1]) * t, gx = anchorsPx[i] + (anchorsPx[j] - anchorsPx[i]) * t, gy = anchorsPx[i + 1] + (anchorsPx[j + 1] - anchorsPx[i + 1]) * t, ax = (gx / scale - origin[0]) * upm, ay = (gy / scale - origin[1]) * upm, v0 = b.vertex(ax, ay, x - gx, y - gy, -1, -1, -1, -1, center, color), v1 = b.vertex(ax, ay, x - gx, y - gy, 1, -1, 1, -1, center, color), v2 = b.vertex(ax, ay, x - gx, y - gy, 1, 1, 1, 1, center, color), v3 = b.vertex(ax, ay, x - gx, y - gy, -1, 1, -1, 1, center, color);
    b.tri(v0, v1, v2), b.tri(v0, v2, v3);
  }
}
function seamKey(before, after) {
  return `${before ? before.join() : ""}|${after ? after.join() : ""}`;
}
function seamDirection(p, q, last) {
  if (p.kind !== "connector" || q.kind !== "connector" || p.between !== q.between || p.route !== q.route) return null;
  let a = p.coords, c = q.coords, n = a.length;
  if (n < 4 || c.length < 4 || a[n - 2] !== c[0] || a[n - 1] !== c[1]) return null;
  if (last) {
    let i = n - 4;
    for (; i > 0 && Math.abs(a[i] - a[n - 2]) < 1e-6 && Math.abs(a[i + 1] - a[n - 1]) < 1e-6; ) i -= 2;
    let dx2 = a[n - 2] - a[i], dy2 = a[n - 1] - a[i + 1], l2 = Math.hypot(dx2, dy2);
    return l2 < 1e-6 ? null : [dx2 / l2, dy2 / l2];
  }
  let j = 2;
  for (; j + 2 < c.length && Math.abs(c[j] - c[0]) < 1e-6 && Math.abs(c[j + 1] - c[1]) < 1e-6; ) j += 2;
  let dx = c[j] - c[0], dy = c[j + 1] - c[1], l = Math.hypot(dx, dy);
  return l < 1e-6 ? null : [dx / l, dy / l];
}
function tessellatePath(b, px, anchorsPx, color, startDistance, opts, before = null, after = null) {
  let pts = [], anc = [];
  for (let i = 0; i < px.length; i += 2) {
    let n2 = pts.length;
    n2 >= 2 && Math.abs(pts[n2 - 2] - px[i]) < 1e-6 && Math.abs(pts[n2 - 1] - px[i + 1]) < 1e-6 || (pts.push(px[i], px[i + 1]), anc.push(anchorsPx[i], anchorsPx[i + 1]));
  }
  let n = pts.length / 2;
  if (n < 2) return;
  let { scale, origin } = opts, upm = opts.unitsPerMercator ?? 1, AX = (i) => (anc[i * 2] / scale - origin[0]) * upm, AY = (i) => (anc[i * 2 + 1] / scale - origin[1]) * upm, DX = (i) => pts[i * 2] - anc[i * 2], DY = (i) => pts[i * 2 + 1] - anc[i * 2 + 1], along = new Float64Array(n);
  for (let i = 1; i < n; i++) along[i] = along[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  let S = (i) => startDistance < 0 ? -startDistance - along[i] : startDistance + along[i], lastL = -1, lastR = -1, pair = (i, ex, ey, nx, ny, connect) => {
    let ax = AX(i), ay = AY(i), dx = DX(i), dy = DY(i), s = S(i), l = b.vertex(ax, ay, dx, dy, ex, ey, nx, ny, s, color), r = b.vertex(ax, ay, dx, dy, -ex, -ey, -nx, -ny, s, color);
    connect && lastL >= 0 && b.quad(lastL, lastR, l, r), lastL = l, lastR = r;
  }, fan = (i, fromX, fromY, toX, toY, ccwOnScreen) => {
    let ax = AX(i), ay = AY(i), dx = DX(i), dy = DY(i), s = S(i), c = b.vertex(ax, ay, dx, dy, 0, 0, 0, 0, s, color), a0 = Math.atan2(fromY, fromX), da = Math.atan2(toY, toX) - a0;
    for (; da > Math.PI; ) da -= 2 * Math.PI;
    for (; da < -Math.PI; ) da += 2 * Math.PI;
    Math.abs(Math.abs(da) - Math.PI) < 1e-6 && (da = ccwOnScreen ? -Math.PI : Math.PI);
    let steps = Math.max(1, Math.ceil(Math.abs(da) * 180 / Math.PI / DEG_PER_TRIANGLE)), prev = b.vertex(ax, ay, dx, dy, fromX, fromY, fromX, fromY, s, color);
    for (let k = 1; k <= steps; k++) {
      let a = a0 + da * k / steps, vx = Math.cos(a), vy = Math.sin(a), cur = b.vertex(ax, ay, dx, dy, vx, vy, vx, vy, s, color);
      b.tri(c, prev, cur), prev = cur;
    }
  }, sdx = new Float64Array(n - 1), sdy = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    let dx = pts[i * 2 + 2] - pts[i * 2], dy = pts[i * 2 + 3] - pts[i * 2 + 1], l = Math.hypot(dx, dy) || 1;
    sdx[i] = dx / l, sdy[i] = dy / l;
  }
  for (let i = 0; i < n; i++) {
    let hasPrev = i > 0 || !!before, hasNext = i < n - 1 || !!after, dPrevX = i > 0 ? sdx[i - 1] : before ? before[0] : 0, dPrevY = i > 0 ? sdy[i - 1] : before ? before[1] : 0, dNextX = i < n - 1 ? sdx[i] : after ? after[0] : 0, dNextY = i < n - 1 ? sdy[i] : after ? after[1] : 0, nPrevX = dPrevY, nPrevY = -dPrevX, nNextX = dNextY, nNextY = -dNextX;
    if (!hasPrev) {
      fan(i, nNextX, nNextY, -nNextX, -nNextY, !0), pair(i, nNextX, nNextY, nNextX, nNextY, !1);
      continue;
    }
    if (!hasNext) {
      pair(i, nPrevX, nPrevY, nPrevX, nPrevY, !0), fan(i, nPrevX, nPrevY, -nPrevX, -nPrevY, !1);
      continue;
    }
    let seamEnd = i === n - 1, seamStart = i === 0, jx = nPrevX + nNextX, jy = nPrevY + nNextY, jl = Math.hypot(jx, jy);
    if (jl < 1e-9) {
      seamStart || (pair(i, nPrevX, nPrevY, nPrevX, nPrevY, !0), fan(i, nPrevX, nPrevY, -nPrevX, -nPrevY, !1)), seamEnd || pair(i, nNextX, nNextY, nNextX, nNextY, !1);
      continue;
    }
    jx /= jl, jy /= jl;
    let cosHalf = jx * nNextX + jy * nNextY, miterLen = cosHalf > 1e-6 ? 1 / cosHalf : 1 / 0;
    if (miterLen <= MITER_LIMIT)
      pair(i, jx * miterLen, jy * miterLen, jx, jy, !0);
    else {
      let outsideLeft = dPrevX * dNextY - dPrevY * dNextX > 0;
      seamStart || (pair(i, nPrevX, nPrevY, nPrevX, nPrevY, !0), outsideLeft ? fan(i, nPrevX, nPrevY, nNextX, nNextY, !1) : fan(i, -nPrevX, -nPrevY, -nNextX, -nNextY, !0)), seamEnd || pair(i, nNextX, nNextY, nNextX, nNextY, !1);
    }
  }
}

// src/render/fade.ts
var REACH_PX = 24, CROSS_PX = 1, PHASE_WEIGHT = 2e-3, SEG = 9;
function around(grid, gx, gy) {
  let out = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    let c = grid.get(keyOf(gx + dx, gy + dy));
    if (c) for (let k of c) out.push(k);
  }
  out.sort((a, b) => a - b);
  let n = 0;
  for (let i = 0; i < out.length; i++) (!i || out[i] !== out[i - 1]) && (out[n++] = out[i]);
  return Int32Array.from(out.slice(0, n));
}
function keyOf(cx, cy) {
  return (cx + 4194304) * 8388608 + (cy + 4194304);
}
function alongFromSource(mesh, src, zoom, origin, unitsPerMercator) {
  let dashed = /* @__PURE__ */ new Set();
  for (let gi = 0; gi < mesh.groups.length; gi++) mesh.groupLooks[gi].dash && dashed.add(mesh.groupRoutes[gi]);
  if (!dashed.size) return null;
  let upp = unitsPerMercator / (512 * Math.pow(2, zoom)), cell = REACH_PX * upp, segs = /* @__PURE__ */ new Map(), nears = /* @__PURE__ */ new Map(), grids = /* @__PURE__ */ new Map();
  for (let p of src.paths) {
    if (!p.look.dash || !dashed.has(p.route)) continue;
    let list = segs.get(p.route);
    list || (segs.set(p.route, list = []), grids.set(p.route, /* @__PURE__ */ new Map()));
    let grid = grids.get(p.route), px = p.coords, an = p.anchors, along = 0, lx = NaN, ly = NaN, lcx = 0, lcy = 0, ls = 0, sd = p.startDistance;
    for (let i = 0; i < px.length; i += 2) {
      if (i > 0 && Math.abs(px[i] - lx) < 1e-6 && Math.abs(px[i + 1] - ly) < 1e-6) continue;
      i > 0 && (along += Math.hypot(px[i] - lx, px[i + 1] - ly));
      let s = sd < 0 ? -sd - along : sd + along, cx = (an[i] / src.scale - origin[0]) * unitsPerMercator + (px[i] - an[i]) * upp, cy = (an[i + 1] / src.scale - origin[1]) * unitsPerMercator + (px[i + 1] - an[i + 1]) * upp;
      if (i > 0) {
        let k = list.length / SEG, ex = cx - lcx, ey = cy - lcy, l2 = ex * ex + ey * ey, l = Math.sqrt(l2);
        list.push(lcx, lcy, ex, ey, l2 > 0 ? 1 / l2 : 0, ls, s - ls, l > 0 ? ex / l : 0, l > 0 ? ey / l : 0);
        let steps = Math.ceil(Math.sqrt((cx - lcx) * (cx - lcx) + (cy - lcy) * (cy - lcy)) / (cell / 2)), lastKey = NaN;
        for (let j = 0; j <= steps; j++) {
          let f = steps ? j / steps : 0, key = keyOf(Math.floor((lcx + (cx - lcx) * f) / cell), Math.floor((lcy + (cy - lcy) * f) / cell));
          if (key === lastKey) continue;
          lastKey = key;
          let c = grid.get(key);
          c || grid.set(key, c = []), c[c.length - 1] !== k && c.push(k);
        }
      }
      lx = px[i], ly = px[i + 1], lcx = cx, lcy = cy, ls = s;
    }
  }
  let out = new Float32Array(mesh.vertexCount * 2), seen = new Uint8Array(mesh.vertexCount), v = mesh.vertices, idx = mesh.indices, reach = REACH_PX * upp, reach2 = reach * reach, cross = CROSS_PX * upp, phase = PHASE_WEIGHT * upp, toSource = Math.pow(2, src.zoom - zoom);
  for (let gi = 0; gi < mesh.groups.length; gi++) {
    if (!mesh.groupLooks[gi].dash) continue;
    let route = mesh.groupRoutes[gi], list = segs.get(route), grid = grids.get(route);
    if (!list || !grid) continue;
    let near = nears.get(route);
    near || nears.set(route, near = /* @__PURE__ */ new Map());
    let [first, count] = mesh.groups[gi];
    for (let k = first; k < first + count; k++) {
      let vi = idx[k];
      if (seen[vi]) continue;
      seen[vi] = 1;
      let o = vi * FLOATS_PER_VERTEX, x = v[o] + v[o + 2] * upp, y = v[o + 1] + v[o + 3] * upp, nl = Math.sqrt(v[o + 6] * v[o + 6] + v[o + 7] * v[o + 7]), nx = nl > 0 ? v[o + 6] / nl : 0, ny = nl > 0 ? v[o + 7] / nl : 0, expect = v[o + 8] * toSource, gx = Math.floor(x / cell), gy = Math.floor(y / cell), key = keyOf(gx, gy), c = near.get(key);
      c || near.set(key, c = around(grid, gx, gy));
      let best = 1 / 0, bestS = 0;
      for (let j = 0; j < c.length; j++) {
        let b = c[j] * SEG, ax = list[b], ay = list[b + 1], ex = list[b + 2], ey = list[b + 3], il2 = list[b + 4], t = ((x - ax) * ex + (y - ay) * ey) * il2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        let qx = x - ax - ex * t, qy = y - ay - ey * t, q2 = qx * qx + qy * qy;
        if (q2 > reach2) continue;
        let d = Math.sqrt(q2);
        nl > 0 && (d += cross * Math.abs(list[b + 7] * nx + list[b + 8] * ny));
        let s = list[b + 5] + list[b + 6] * t;
        d += phase * Math.abs(s - expect), d < best && (best = d, bestS = s);
      }
      best < 1 / 0 && (out[vi * 2] = bestS, out[vi * 2 + 1] = 1);
    }
  }
  return out;
}

// src/render/layer.ts
var VERTEX_SHADER_BODY = `
in vec2 a_anchor;
in vec2 a_delta;
in vec2 a_extrude;
in vec2 a_normal;
in float a_along;
in vec2 a_along_old;
in vec4 a_color;
uniform float u_units_per_px;
uniform float u_outset;
out vec2 v_normal;
out vec4 v_color;
out float v_along;
out vec2 v_along_old;
out float v_depth;
void main() {
    v_along = a_along;
    v_along_old = a_along_old;
    float thickness = projectLineThickness(a_anchor.y);
    vec2 p = a_anchor + (a_delta + a_extrude * u_outset) * (u_units_per_px * thickness);
    gl_Position = projectTile(p);
    v_depth = gl_Position.z / gl_Position.w;
    v_normal = a_normal;
    v_color = a_color;
}`, FRAGMENT_SHADER_BODY = `
in vec2 v_normal;
in vec4 v_color;
in float v_along;
in vec2 v_along_old;
in float v_depth;
uniform float u_outset;
uniform float u_blur;
uniform vec4 u_override;
uniform float u_opacity;
uniform vec2 u_dash;
uniform float u_cap;
uniform float u_along_scale;
uniform float u_cover;
uniform vec2 u_dash_old;
uniform float u_along_scale_old;
uniform float u_fade;
out vec4 fragColor;
// The coverage of one dash pattern, from the edge coverage across the lane.
float dashed(float base, float along, vec2 dash, float scale, float dist) {
    if (dash.x > 0.0) {
        float period = dash.x + dash.y;
        float t = mod(along, period);
        if (u_cap < 0.5) {
            float edge = min(t, dash.x - t) * scale;
            return base * clamp(edge / u_blur + 0.5, 0.0, 1.0);
        }
        float r = u_outset - 0.5 * u_blur;
        float best = 1e9;
        for (int k = -1; k <= 1; k++) {
            float tk = t - float(k) * period;
            float c = clamp(tk, 0.0, dash.x);
            best = min(best, length(vec2((tk - c) * scale, dist)) - r);
        }
        return base * clamp(-best / u_blur + 0.5, 0.0, 1.0);
    }
    float period = dash.y;
    float t = mod(along, period) - period * 0.5;
    float r = u_outset - 0.5 * u_blur;
    float d = length(vec2(t * scale, dist));
    return clamp((r - d) / u_blur + 0.5, 0.0, 1.0);
}
void main() {
#ifdef GLOBE
    if (v_depth > 1.0) discard;
#endif
    float dist = length(v_normal) * u_outset;
    float alpha = clamp((u_outset - dist) / u_blur, 0.0, 1.0);
    if (u_dash.y > 0.0) {
        float now = dashed(alpha, v_along, u_dash, u_along_scale, dist);
        // Mid-fade, the last build's pattern dissolves into this one's, as MapLibre fades a
        // dash array between zooms. A vertex with no match in the last build has no weight.
        float w = u_fade < 1.0 ? clamp(v_along_old.y, 0.0, 1.0) * (1.0 - u_fade) : 0.0;
        alpha = w > 0.0 ? mix(now, dashed(alpha, v_along_old.x, u_dash_old, u_along_scale_old, dist), w) : now;
    }
    if (u_cover > 0.5) {
        if (u_cover < 1.5) {
            if (alpha < 1.0) discard;
        } else if (u_cover < 2.5) {
            if (alpha <= 0.0 || alpha >= 1.0) discard;
        } else if (alpha < 0.5) discard;
    }
    vec4 c = u_override.a < 0.0 ? v_color : u_override;
    fragColor = vec4(c.rgb, 1.0) * (c.a * alpha * u_opacity);
}`, DEPTH_GAP = 1 / 65536, DEPTH_CLEAR = 4 / 8, DEPTH_MARK = 3 / 8, DEPTH_FILL = 2 / 8, DEPTH_FILL_OVER = 1 / 8, offscreens = /* @__PURE__ */ new WeakMap(), COMPOSITE_VERTEX_SHADER = `#version 300 es
void main() {
    vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(p, 0.0, 1.0);
}`, COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_color;
out vec4 fragColor;
void main() {
    vec4 c = texelFetch(u_color, ivec2(gl_FragCoord.xy), 0);
    if (c.a == 0.0) discard;
    fragColor = c;
}`, COVER_ALL = 0, COVER_FULL = 1, COVER_PARTIAL = 2, COVER_HALF = 3, LANE_BLENDS = ["normal", "screen", "plus-lighter", "lighten", "darken", "multiply"], isLaneBlend = (value) => typeof value == "string" && LANE_BLENDS.includes(value);
function widthAt(w, zoom) {
  return typeof w == "function" ? w(zoom) : w;
}
var LaneLayer = class {
  constructor(opts) {
    __publicField(this, "id");
    __publicField(this, "type", "custom");
    __publicField(this, "renderingMode", "2d");
    __publicField(this, "map", null);
    __publicField(this, "gl", null);
    /** Per projection variant; null for one that failed to build, so it is not tried every frame. */
    __publicField(this, "programs", /* @__PURE__ */ new Map());
    __publicField(this, "vbo", null);
    __publicField(this, "cbo", null);
    __publicField(this, "ibo", null);
    /** The last build's distance along per vertex, while a dash fade is under way. */
    __publicField(this, "obo", null);
    __publicField(this, "mesh", null);
    /** Materialized from `packed` on demand. */
    __publicField(this, "layout", null);
    /** A worker's answer, kept as typed arrays until something asks for paths. */
    __publicField(this, "packed", null);
    /** `request` is the worker request that built it, null for a build on this thread. */
    __publicField(this, "built", null);
    __publicField(this, "restBuild");
    __publicField(this, "restDelay");
    __publicField(this, "restTimer", null);
    /** The zoom has held still at another zoom than the build's: build for it. */
    __publicField(this, "restPending", !1);
    __publicField(this, "onZoomEvent", () => this.zoomMoved());
    __publicField(this, "onMoveEnd", () => this.zoomSettled());
    __publicField(this, "dashFade");
    __publicField(this, "fade", null);
    __publicField(this, "inFlight", null);
    __publicField(this, "session", nextSession++);
    __publicField(this, "sentGraph", !1);
    __publicField(this, "looksDirty", !0);
    __publicField(this, "layoutCache", new LayoutCache());
    __publicField(this, "meshCache", new TessellateCache());
    /**
     * A tile the size of the graph, at its northwest corner. Anchors are in
     * its local units, so float32 keeps sub-pixel precision at high zoom.
     */
    __publicField(this, "tile", { z: 0, x: 0, y: 0 });
    __publicField(this, "origin", [0, 0]);
    __publicField(this, "unitsPerMercator", EXTENT);
    /**
     * What the uploaded mesh and the last build were made from. After `setGraph` the old
     * mesh keeps drawing until the new build lands, so it needs its own tile, and queries
     * on the old layout need the old graph's edges.
     */
    __publicField(this, "builtWith", null);
    __publicField(this, "dirty", !0);
    __publicField(this, "graph");
    __publicField(this, "sizes");
    __publicField(this, "casing");
    __publicField(this, "opacity");
    __publicField(this, "blend");
    __publicField(this, "zoomEpsilon");
    __publicField(this, "smooth");
    __publicField(this, "openFolds");
    __publicField(this, "mergeBelow");
    __publicField(this, "mergeMax");
    __publicField(this, "mergeChange");
    __publicField(this, "laneStyle");
    __publicField(this, "cull");
    __publicField(this, "cullMargin");
    __publicField(this, "useWorker");
    __publicField(this, "onBuild");
    __publicField(this, "builds", 0);
    __publicField(this, "fullFeatures", null);
    /** By cache key, so repeat calls share one request. */
    __publicField(this, "fullPending", /* @__PURE__ */ new Map());
    /** Bumped by every setter a full-extent answer depends on, so one asked before it is not kept. */
    __publicField(this, "generation", 0);
    __publicField(this, "highlight", []);
    __publicField(this, "highlightStyle", null);
    /** Each group's bright split, kept until the mesh or the highlight changes. */
    __publicField(this, "brightSplit", null);
    __publicField(this, "timings", { layoutMs: 0, meshMs: 0, renderThreadMs: 0, fadeMs: 0, fadeReadMs: 0 });
    /** What starting the newest mesh's fade cost this thread, and what reading the phase cost, ms. */
    __publicField(this, "fadeMs", 0);
    __publicField(this, "fadeReadMs", 0);
    /** The depth MapLibre gave this layer for the frame being drawn. */
    __publicField(this, "depthBase", 1 - DEPTH_GAP);
    /** The layer's index in the style when `depthBase` was read, or -1. */
    __publicField(this, "depthPlace", -1);
    if (this.id = opts.id, this.graph = opts.graph, !opts.graph || !Array.isArray(opts.graph.edges)) throw new TypeError("maplibre-gl-lanes: `graph` must be a line graph from `buildLineGraph`");
    requireSizesFunction(opts.sizes), this.sizes = opts.sizes, this.opacity = Math.max(0, Math.min(1, opts.opacity ?? 1)), this.blend = isLaneBlend(opts.blend) ? opts.blend : "normal", this.zoomEpsilon = opts.zoomEpsilon ?? 0.25, this.smooth = opts.smooth ?? !0, this.openFolds = opts.openFolds ?? !0, this.mergeBelow = opts.mergeBelowBundleWidths ?? 1, this.mergeChange = opts.mergeLaneChangeFactor ?? 1, this.mergeMax = opts.mergeMaxEdgePx ?? 96, this.laneStyle = opts.laneStyle ?? null, this.cull = opts.cull ?? !0, this.cullMargin = opts.cullMargin ?? 0.5, this.useWorker = opts.worker ?? !0, this.onBuild = opts.onBuild ?? null, this.restBuild = opts.restBuild ?? !1, this.restDelay = Math.max(0, opts.restDelay ?? 60), this.dashFade = Math.max(0, opts.dashFade ?? 0);
    let casingCss = opts.casingColor === void 0 ? "#333333" : opts.casingColor;
    this.casing = casingCss === null ? null : rgba(parseColor(casingCss)), this.computeOrigin();
  }
  /** Replace the graph (e.g. after re-ordering or filtering routes). */
  setGraph(graph) {
    this.graph = graph, this.generation++, this.layoutCache.clear(), this.meshCache.clear(), this.fullFeatures = null, this.fullPending.clear(), this.closeSession(), this.session = nextSession++, this.sentGraph = !1, this.looksDirty = !0, this.computeOrigin(), this.dirty = !0, this.map?.triggerRepaint();
  }
  /** Change the sizes per zoom (see `LaneLayerOptions.sizes`). */
  setSizes(sizes) {
    requireSizesFunction(sizes), this.sizes = sizes, this.generation++, this.fullFeatures = null, this.fullPending.clear(), this.dirty = !0, this.map?.triggerRepaint();
  }
  /** Change or remove the per-edge styling (see `LaneLayerOptions.laneStyle`). */
  setLaneStyle(laneStyle) {
    this.laneStyle = laneStyle, this.generation++, this.layoutCache.clear(), this.meshCache.clear(), this.fullFeatures = null, this.fullPending.clear(), this.looksDirty = !0, this.dirty = !0, this.map?.triggerRepaint();
  }
  /** Change the opacity of the whole layer, 0 to 1, without a rebuild. */
  setOpacity(opacity) {
    this.opacity = Math.max(0, Math.min(1, opacity)), this.map?.triggerRepaint();
  }
  /** Change how overlapping lanes mix (see `LaneLayerOptions.blend`), without a rebuild. */
  setBlend(blend) {
    this.blend = isLaneBlend(blend) ? blend : "normal", this.map?.triggerRepaint();
  }
  /** Change the casing color (see `LaneLayerOptions.casingColor`); null removes the casing. */
  setCasingColor(css) {
    this.casing = css === null ? null : rgba(parseColor(css)), this.map?.triggerRepaint();
  }
  /**
   * Lift one route, or several: their lanes are drawn last, with a halo
   * and an outline, and the rest can be dimmed. It draws inside this
   * layer, so layers above it cover it. Pass null, or an empty list, to
   * clear.
   */
  setHighlight(route, style = {}) {
    this.highlight = route === null ? [] : typeof route == "string" ? [route] : [...route], this.highlightStyle = this.highlight.length === 0 ? null : {
      halo: style.halo === null ? null : rgba(parseColor(style.halo ?? "#ffb700")),
      haloWidth: style.haloWidth ?? 4,
      haloBlur: style.haloBlur ?? 3,
      outline: style.outline === null ? null : rgba(parseColor(style.outline ?? "#000000")),
      outlineWidth: style.outlineWidth ?? 1.5,
      dim: style.dim ?? 1,
      bright: new Set(style.bright ?? [])
    }, this.map?.triggerRepaint();
  }
  /** The highlighted routes, in the order they were given; empty when none. */
  getHighlight() {
    return [...this.highlight];
  }
  /** Change the dash fade, ms; 0 snaps. A fade under way keeps its own length. */
  setDashFade(ms) {
    this.dashFade = Math.max(0, ms);
  }
  /**
   * Whether a rest build is still to come: `restBuild` is on and the last build is for another
   * zoom than the map's. It lands, with `onBuild`, once the zoom holds still.
   */
  restBuildPending() {
    return this.restBuild && !!this.map && !!this.built && Math.abs(this.built.zoom - this.map.getZoom()) > 1e-9;
  }
  zoomMoved() {
    this.restPending = !1, this.restTimer !== null && clearTimeout(this.restTimer), this.restTimer = setTimeout(() => this.zoomSettled(), this.restDelay);
  }
  zoomSettled() {
    this.restTimer !== null && clearTimeout(this.restTimer), this.restTimer = null, this.restBuildPending() && (this.restPending = !0, this.map.triggerRepaint());
  }
  /**
   * What the last build covers, without its geometry. Cheap enough to call
   * every frame, unlike `getLayout`.
   */
  getBuildInfo() {
    let l = this.layout ?? this.packed;
    return l ? { build: this.builds, zoom: l.zoom, bounds: l.bounds, stats: l.stats, timings: this.timings } : null;
  }
  /**
   * Listen for finished builds; refresh sources derived from
   * `laneFeatures` here, not on `idle`, which can arrive before a worker
   * build. One listener, which this replaces; null clears it.
   */
  setOnBuild(listener) {
    this.onBuild = listener;
  }
  /**
   * The lane geometry of the last build, in world pixels at `layout.zoom`.
   * The first call after a worker build unpacks it, so do not call it
   * every frame.
   */
  getLayout() {
    if (this.layout) return this.layout;
    let p = this.packed;
    return p ? (this.layout = {
      zoom: p.zoom,
      scale: p.scale,
      paths: unpackPaths(p.paths),
      drawOrder: p.drawOrder,
      bounds: p.bounds,
      mergedEdges: p.mergedEdges,
      stats: p.stats
    }, this.layout) : null;
  }
  /**
   * Lane geometry as GeoJSON LineStrings, one per lane piece, with
   * properties `route`, `name`, `color`, `direction`, `kind`, `edge`,
   * `lanes`, `routes` and the graph's `uniformProperties` (see
   * docs/api.md). Lane positions depend on the zoom and on the build,
   * so refresh on `moveend` and from `setOnBuild`.
   */
  laneFeatures(opts = {}) {
    if (opts.extent === "full") return this.fullLaneFeatures(opts);
    let layout = this.getLayout(), features = [];
    if (!layout) return { type: "FeatureCollection", features };
    let z = opts.zoom ?? this.map?.getZoom() ?? layout.zoom, only = opts.routes ? new Set(opts.routes) : null, { scale } = layout, nowScale = 512 * Math.pow(2, z);
    for (let p of layout.paths) {
      if (only && !only.has(p.route)) continue;
      let coords = [];
      for (let i = 0; i < p.coords.length; i += 2) {
        let x = (p.anchors[i] + (p.coords[i] - p.anchors[i]) * (scale / nowScale)) / scale, y = (p.anchors[i + 1] + (p.coords[i + 1] - p.anchors[i + 1]) * (scale / nowScale)) / scale;
        coords.push([x * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI]);
      }
      coords.length < 2 || features.push(this.laneFeature(p, coords, this.builtWith?.graph ?? this.graph));
    }
    return { type: "FeatureCollection", features };
  }
  /**
   * `laneFeatures` with `extent: 'full'` laid out in the worker. Without a
   * worker, or for the built extent, it resolves with `laneFeatures`.
   */
  laneFeaturesAsync(opts = {}) {
    if (opts.extent !== "full" || !this.useWorker) return Promise.resolve(this.laneFeatures(opts));
    let z = opts.zoom ?? this.map?.getZoom() ?? this.built?.zoom ?? 0, routes = opts.routes ? [...opts.routes].sort() : null, key = `${z}|${routes ? routes.join("\0") : "*"}`, cached = this.fullFeatures;
    if (cached && cached.graph === this.graph && cached.key === key) return Promise.resolve(cached.fc);
    let waiting = this.fullPending.get(key);
    if (waiting) return waiting;
    let wanted = this.requestFullFeatures(z, routes, key);
    this.fullPending.set(key, wanted);
    let settle2 = () => {
      this.fullPending.get(key) === wanted && this.fullPending.delete(key);
    };
    return wanted.then(settle2, settle2), wanted;
  }
  async requestFullFeatures(z, routes, key) {
    let graph = this.graph, generation = this.generation;
    for (let attempt = 0; attempt < 2; attempt++) {
      let req = this.layoutRequest(z, null, "full", routes), sent = sendToWorker(req);
      if (!sent) {
        this.unsent(req);
        break;
      }
      let res = await sent;
      if (res.needGraph) {
        this.sentGraph = !1;
        continue;
      }
      if (res.error) {
        console.warn("maplibre-gl-lanes: lane features in the worker failed, building on this thread:", res.error);
        break;
      }
      if (res.session !== this.session || graph !== this.graph || generation !== this.generation) {
        graph = this.graph, generation = this.generation;
        continue;
      }
      let fc = this.featureCollection(unpackPaths(res.paths), res.scale, graph);
      return this.fullFeatures = { graph, key, fc }, fc;
    }
    return this.fullLaneFeatures({ zoom: z, routes: routes ?? void 0, extent: "full" });
  }
  laneFeature(p, coords, graph) {
    let meta = graph.routes.get(p.route), edge = p.edge, e = graph.edges[edge];
    p.travel === -1 && coords.reverse();
    let properties = {
      ...e?.properties,
      route: p.route,
      name: meta?.name ?? p.route,
      color: p.look.color,
      direction: p.travel === 0 ? 0 : 1,
      kind: p.kind,
      edge,
      lanes: e?.routes.length ?? 1,
      routes: e ? (e.order.length === e.routes.length ? e.order : e.routes).slice() : [p.route]
    };
    return { type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties };
  }
  fullLaneFeatures(opts) {
    let z = opts.zoom ?? this.map?.getZoom() ?? this.built?.zoom ?? 0, routes = opts.routes ? [...opts.routes].sort() : null, key = `${z}|${routes ? routes.join("\0") : "*"}`, cached = this.fullFeatures;
    if (cached && cached.graph === this.graph && cached.key === key) return cached.fc;
    let layout = layoutAtZoom(this.graph, z, this.sizes, { smooth: this.smooth, openFolds: this.openFolds, mergeBelowBundleWidths: this.mergeBelow, mergeLaneChangeFactor: this.mergeChange, mergeMaxEdgePx: this.mergeMax, routes: routes ?? void 0, laneStyle: this.laneStyle ?? void 0 }), fc = this.featureCollection(layout.paths, layout.scale, this.graph);
    return this.fullFeatures = { graph: this.graph, key, fc }, fc;
  }
  featureCollection(paths, scale, graph) {
    let features = [];
    for (let p of paths) {
      let coords = [];
      for (let i = 0; i < p.coords.length; i += 2) {
        let x = p.coords[i] / scale, y = p.coords[i + 1] / scale;
        coords.push([x * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI]);
      }
      coords.length < 2 || features.push(this.laneFeature(p, coords, graph));
    }
    return { type: "FeatureCollection", features };
  }
  /**
   * The lane nearest to a screen point, within `tolerancePx` (default 6),
   * or null. Only the last build is searched.
   */
  queryLane(point, tolerancePx = 6) {
    if (!this.map) return null;
    let lngLat = this.map.unproject([point.x, point.y]);
    return this.queryLaneAt([lngLat.lng, lngLat.lat], this.map.getZoom(), tolerancePx);
  }
  /** `queryLane` for a geographic point, with the zoom that sets the pixel tolerance. */
  queryLaneAt(lngLat, zoom, tolerancePx = 6) {
    let layout = this.getLayout();
    if (!layout) return null;
    let merc = lngLatToMercator(lngLat[0], lngLat[1]), nowScale = 512 * Math.pow(2, zoom), px = [merc[0] * nowScale, merc[1] * nowScale], ratio = layout.scale / nowScale, best = null, bestD2 = tolerancePx * tolerancePx, bestX = 0, bestY = 0;
    for (let p of layout.paths) {
      let c = p.coords, a = p.anchors, prevX = 0, prevY = 0;
      for (let i = 0; i < c.length; i += 2) {
        let x = a[i] / ratio + (c[i] - a[i]), y = a[i + 1] / ratio + (c[i + 1] - a[i + 1]);
        if (i > 0) {
          let [d2, cx, cy] = segNearest(px[0], px[1], prevX, prevY, x, y);
          d2 < bestD2 && (bestD2 = d2, best = p, bestX = cx, bestY = cy);
        }
        prevX = x, prevY = y;
      }
    }
    if (!best) return null;
    let edgeId = best.edge, graph = this.builtWith?.graph ?? this.graph, e = graph.edges[edgeId];
    return {
      route: best.route,
      name: graph.routes.get(best.route)?.name,
      distancePx: Math.sqrt(bestD2),
      lngLat: mercatorToLngLat(bestX / nowScale, bestY / nowScale),
      kind: best.kind,
      edge: edgeId,
      routes: e ? (e.order.length === e.routes.length ? e.order : e.routes).slice() : [best.route],
      properties: e?.properties ?? {}
    };
  }
  dashColor(css) {
    let c = dashColorCache.get(css);
    return c || dashColorCache.set(css, c = rgba(parseColor(css))), c;
  }
  computeOrigin() {
    let minX = 1 / 0, minY = 1 / 0, maxX = -1 / 0, maxY = -1 / 0;
    for (let node of this.graph.nodes)
      node.x < minX && (minX = node.x), node.x > maxX && (maxX = node.x), node.y < minY && (minY = node.y), node.y > maxY && (maxY = node.y);
    if (!Number.isFinite(minX)) {
      this.tile = { z: 0, x: 0, y: 0 }, this.origin = [0, 0], this.unitsPerMercator = EXTENT;
      return;
    }
    let span = Math.max(maxX - minX, maxY - minY), z = span > 0 ? Math.max(0, Math.min(22, Math.floor(-Math.log2(span)))) : 22, n = Math.pow(2, z);
    this.tile = { z, x: Math.min(n - 1, Math.floor(minX * n)), y: Math.min(n - 1, Math.floor(minY * n)) }, this.origin = [this.tile.x / n, this.tile.y / n], this.unitsPerMercator = EXTENT * n;
  }
  onAdd(map, anyGl) {
    if (!isWebGL2(anyGl)) {
      console.error("maplibre-gl-lanes: this map has a WebGL1 context; the lane layer needs WebGL2 and will not draw."), this.map = map;
      return;
    }
    let gl = anyGl;
    this.map = map, this.gl = gl;
    let share = offscreens.get(gl);
    if (share) share.users++;
    else {
      let made = { users: 1, target: null, casing: null, composite: void 0, onLost: () => {
        made.target = null, made.casing = null, made.composite = void 0;
      } };
      offscreens.set(gl, made), gl.canvas.addEventListener?.("webglcontextlost", made.onLost);
    }
    map.getTerrain() && console.warn("maplibre-gl-lanes: 3D terrain is enabled; lanes are drawn at sea level and will be hidden under raised terrain."), this.vbo = gl.createBuffer(), this.cbo = gl.createBuffer(), this.ibo = gl.createBuffer(), this.obo = gl.createBuffer(), this.dirty = !0, this.restBuild && map.on && (map.on("zoom", this.onZoomEvent), map.on("moveend", this.onMoveEnd));
  }
  onRemove(map, anyGl) {
    map.off?.("zoom", this.onZoomEvent), map.off?.("moveend", this.onMoveEnd), this.restTimer !== null && clearTimeout(this.restTimer), this.restTimer = null, this.restPending = !1, this.fade = null;
    let gl = this.gl;
    if (!gl) {
      this.map = null;
      return;
    }
    for (let p of this.programs.values())
      p && (gl.deleteProgram(p.program), gl.deleteVertexArray(p.vao));
    this.programs.clear();
    for (let b of [this.vbo, this.cbo, this.ibo, this.obo]) b && gl.deleteBuffer(b);
    this.vbo = this.cbo = this.ibo = this.obo = null;
    let share = offscreens.get(gl);
    share && --share.users <= 0 && (share.target && releaseOffscreen(gl, share.target), share.casing && releaseOffscreen(gl, share.casing), share.composite && (gl.deleteProgram(share.composite.program), gl.deleteVertexArray(share.composite.vao)), gl.canvas.removeEventListener?.("webglcontextlost", share.onLost), offscreens.delete(gl)), this.layoutCache.clear(), this.meshCache.clear(), this.closeSession(), this.mesh = null, this.map = null, this.gl = null;
  }
  /** A failure is logged once and draws nothing, rather than throwing every frame. */
  programFor(gl, shaderData) {
    let name = shaderData.variantName;
    if (this.programs.has(name)) return this.programs.get(name);
    let entry = null;
    try {
      entry = this.buildProgram(gl, shaderData);
    } catch (err) {
      console.error(`maplibre-gl-lanes: lanes will not draw in the ${name} projection:`, err);
    }
    return this.programs.set(name, entry), entry;
  }
  buildProgram(gl, shaderData) {
    let vsSource = `#version 300 es
precision highp float;
${shaderData.vertexShaderPrelude}
${shaderData.define}
${VERTEX_SHADER_BODY}`, fsSource = `#version 300 es
precision highp float;
${shaderData.define}
${FRAGMENT_SHADER_BODY}`, vs = compile(gl, gl.VERTEX_SHADER, vsSource), fs = compile(gl, gl.FRAGMENT_SHADER, fsSource), program = gl.createProgram();
    if (gl.attachShader(program, vs), gl.attachShader(program, fs), gl.linkProgram(program), gl.deleteShader(vs), gl.deleteShader(fs), !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      let log = gl.getProgramInfoLog(program);
      throw gl.deleteProgram(program), new Error(`program link failed: ${log}`);
    }
    let uniforms = {};
    for (let u of [
      "u_units_per_px",
      "u_outset",
      "u_blur",
      "u_override",
      "u_opacity",
      "u_dash",
      "u_cap",
      "u_along_scale",
      "u_cover",
      "u_dash_old",
      "u_along_scale_old",
      "u_fade",
      "u_projection_matrix",
      "u_projection_tile_mercator_coords",
      "u_projection_clipping_plane",
      "u_projection_transition",
      "u_projection_fallback_matrix"
    ])
      uniforms[u] = gl.getUniformLocation(program, u);
    let vao = gl.createVertexArray();
    gl.bindVertexArray(vao), gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    let stride = FLOATS_PER_VERTEX * 4, attribs = [["a_anchor", 0, 2], ["a_delta", 8, 2], ["a_extrude", 16, 2], ["a_normal", 24, 2], ["a_along", 32, 1]];
    for (let [name, offset, size] of attribs) {
      let loc = gl.getAttribLocation(program, name);
      loc < 0 || (gl.enableVertexAttribArray(loc), gl.vertexAttribPointer(loc, size, gl.FLOAT, !1, stride, offset));
    }
    let aCol = gl.getAttribLocation(program, "a_color");
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cbo), gl.enableVertexAttribArray(aCol), gl.vertexAttribPointer(aCol, 4, gl.UNSIGNED_BYTE, !0, 4, 0);
    let alongOld = gl.getAttribLocation(program, "a_along_old");
    return alongOld >= 0 && (gl.bindBuffer(gl.ARRAY_BUFFER, this.obo), gl.vertexAttribPointer(alongOld, 2, gl.FLOAT, !1, 8, 0)), gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo), gl.bindVertexArray(null), { program, vao, uniforms, alongOld };
  }
  viewBounds() {
    if (!this.cull || !this.map) return null;
    let b = this.map.getBounds(), sw = lngLatToMercator(b.getWest(), b.getSouth()), ne = lngLatToMercator(b.getEast(), b.getNorth()), minX = Math.min(sw[0], ne[0]), maxX = Math.max(sw[0], ne[0]), minY = Math.min(sw[1], ne[1]), maxY = Math.max(sw[1], ne[1]), mx = (maxX - minX) * this.cullMargin, my = (maxY - minY) * this.cullMargin;
    return { minX: minX - mx, minY: minY - my, maxX: maxX + mx, maxY: maxY + my };
  }
  viewInside(built) {
    if (!built) return !0;
    let b = this.map.getBounds(), sw = lngLatToMercator(b.getWest(), b.getSouth()), ne = lngLatToMercator(b.getEast(), b.getNorth());
    return Math.min(sw[0], ne[0]) >= built.minX && Math.max(sw[0], ne[0]) <= built.maxX && Math.min(sw[1], ne[1]) >= built.minY && Math.max(sw[1], ne[1]) <= built.maxY;
  }
  serves(build, zoom) {
    let dz = zoom - build.zoom;
    return dz >= -this.zoomEpsilon && dz <= 2 * this.zoomEpsilon && this.viewInside(build.bounds);
  }
  /**
   * Only one build is ever in flight: a pan that outruns the worker asks
   * again once its answer lands, rather than queueing a request per frame.
   */
  rebuild(zoom) {
    if (this.inFlight) return;
    let bounds = this.viewBounds();
    if (this.useWorker && this.sendLayout(zoom, bounds)) {
      this.dirty = !1;
      return;
    }
    let from = this.fadeSource(zoom, !0), t0 = performance.now(), layout = layoutAtZoom(this.graph, zoom, this.sizes, { bounds, smooth: this.smooth, openFolds: this.openFolds, mergeBelowBundleWidths: this.mergeBelow, mergeLaneChangeFactor: this.mergeChange, mergeMaxEdgePx: this.mergeMax, laneStyle: this.laneStyle ?? void 0, cache: this.layoutCache }), t1 = performance.now(), width = checkedSizes(this.sizes, zoom).width, mesh = tessellate(layout.paths, { scale: layout.scale, origin: this.origin, unitsPerMercator: this.unitsPerMercator, drawOrder: layout.drawOrder, width, cache: this.meshCache }), t2 = performance.now();
    this.upload(mesh), this.fadeReadMs = 0, this.startFade(from, zoom, (f) => {
      let t = performance.now(), along = f.paths ? alongFromSource(mesh, { paths: f.paths, zoom: f.zoom, scale: f.scale }, zoom, this.origin, this.unitsPerMercator) : null;
      return this.fadeReadMs = performance.now() - t, along;
    }), this.layout = layout, this.packed = null, this.built = { zoom, bounds, width, request: null }, this.dirty = !1, this.timings = { layoutMs: t1 - t0, meshMs: t2 - t1, renderThreadMs: performance.now() - t0, fadeMs: this.fadeMs, fadeReadMs: this.fadeReadMs }, this.finished();
  }
  layoutRequest(zoom, bounds, extent, routes) {
    let req = {
      kind: "layout",
      id: nextRequestId(),
      session: this.session,
      zoom,
      style: checkedSizes(this.sizes, zoom),
      smooth: this.smooth,
      openFolds: this.openFolds,
      mergeBelowBundleWidths: this.mergeBelow,
      mergeLaneChangeFactor: this.mergeChange,
      mergeMaxEdgePx: this.mergeMax,
      bounds,
      extent
    };
    return routes && (req.routes = routes), this.sentGraph || (req.graph = toTransfer(this.graph), req.origin = this.origin, req.unitsPerMercator = this.unitsPerMercator, this.looksDirty = !0, this.sentGraph = !0), this.looksDirty && (req.looks = this.lookTable(), this.looksDirty = !1), req;
  }
  unsent(req) {
    req.graph && (this.sentGraph = !1), req.looks !== void 0 && (this.looksDirty = !0);
  }
  sendLayout(zoom, bounds) {
    let req = this.layoutRequest(zoom, bounds, "built");
    if (this.dashFade) {
      req.keepPhase = !0;
      let from = this.fadeCandidates(zoom);
      from.length && (req.fadeFrom = from);
    }
    let sent = sendToWorker(req);
    return sent ? (this.inFlight = { id: req.id }, sent.then((res) => this.onLayout(res)), !0) : (this.unsent(req), this.useWorker = !1, !1);
  }
  onLayout(res) {
    if (!this.inFlight || res.id !== this.inFlight.id) return;
    if (this.inFlight = null, res.session !== this.session) {
      this.dirty = !0, this.map?.triggerRepaint();
      return;
    }
    if (res.needGraph) {
      this.sentGraph = !1, this.dirty = !0, this.map?.triggerRepaint();
      return;
    }
    if (res.error) {
      console.warn("maplibre-gl-lanes: layout in the worker failed, building on the main thread:", res.error), this.useWorker = !1, this.dirty = !0, this.map?.triggerRepaint();
      return;
    }
    if (this.dirty) {
      this.map?.triggerRepaint();
      return;
    }
    if (!this.gl) return;
    let from = this.fadeSource(res.zoom, !1), t0 = performance.now();
    this.upload(res), this.fadeReadMs = res.fadeMs ?? 0, this.startFade(from, res.zoom, (f) => {
      let i = f.request === null || !res.fadeFrom ? -1 : res.fadeFrom.indexOf(f.request);
      return i < 0 ? null : res.along[i];
    }), this.packed = res, this.layout = null, this.built = { zoom: res.zoom, bounds: res.bounds, width: checkedSizes(this.sizes, res.zoom).width, request: res.id }, this.timings = { layoutMs: res.layoutMs, meshMs: res.meshMs, renderThreadMs: performance.now() - t0, fadeMs: this.fadeMs, fadeReadMs: this.fadeReadMs }, this.finished(), this.map?.triggerRepaint();
  }
  /** The listener runs in a microtask, never inside the render call. */
  finished() {
    this.builds++;
    let listener = this.onBuild;
    if (!listener) return;
    let info = this.getBuildInfo();
    queueMicrotask(() => {
      this.map && listener(info);
    });
  }
  /** In the worker's reading order: edges, then each edge's routes. */
  lookTable() {
    let laneStyle = this.laneStyle;
    if (!laneStyle) return null;
    let out = [];
    for (let e of this.graph.edges) for (let r of e.routes) out.push(laneStyle(e, r) ?? null);
    return out;
  }
  closeSession() {
    this.fullPending.clear(), this.inFlight = null, this.sentGraph && (this.sentGraph = !1, sendToWorker({ kind: "dispose", id: nextRequestId(), session: this.session }));
  }
  /**
   * What a build for `zoom` would fade from, and since when. Mid-fade, a build at the same zoom
   * (a pan) or one landing in the first half carries the fade on, from where it stands; one in
   * the second half fades afresh from the mesh on screen. Either way the pattern jumps by at most
   * half a fade. Null for no fade: none asked, nothing drawn yet, the same zoom, or a new graph,
   * whose mesh has its own tile. `withPaths` is for a build on this thread, which reads the phase
   * itself; a worker reads it from the build it kept.
   */
  fadeSource(zoom, withPaths) {
    if (!this.dashFade || !this.built || !this.builtWith || this.builtWith.graph !== this.graph) return null;
    let f = this.fade;
    if (f && (this.built.zoom === zoom || (performance.now() - f.start) / f.duration < 0.5)) return f;
    if (this.built.zoom === zoom) return null;
    let layout = withPaths ? this.getLayout() : null;
    return withPaths && !layout ? null : { from: {
      zoom: this.built.zoom,
      width: this.built.width,
      request: this.built.request,
      scale: layout ? layout.scale : 512 * Math.pow(2, this.built.zoom),
      paths: layout ? layout.paths : null
    }, start: NaN, duration: this.dashFade };
  }
  /**
   * The builds a worker build for `zoom` may fade from, as `fadeSource` will choose when it
   * lands: the source of a fade under way, and the build on screen. Both are read when both may
   * be chosen, because which one depends on when the build lands.
   */
  fadeCandidates(zoom) {
    let out = [];
    if (!this.built || !this.builtWith || this.builtWith.graph !== this.graph) return out;
    let f = this.fade;
    return f && f.from.request !== null && out.push(f.from.request), this.built.zoom !== zoom && this.built.request !== null && !out.includes(this.built.request) && out.push(this.built.request), out;
  }
  /** `read` gives the fade's source phase per vertex of the new mesh, uploaded already. */
  startFade(fade, zoom, read) {
    if (this.fade = null, this.fadeMs = 0, !fade || fade.from.zoom === zoom || !this.gl) return;
    let t0 = performance.now(), along = read(fade.from);
    if (!along) return;
    let gl = this.gl;
    gl.bindVertexArray(null), gl.bindBuffer(gl.ARRAY_BUFFER, this.obo), gl.bufferData(gl.ARRAY_BUFFER, along, gl.DYNAMIC_DRAW), this.fade = Number.isNaN(fade.start) ? { ...fade, start: performance.now() } : fade, this.fadeMs = performance.now() - t0;
  }
  upload(mesh) {
    let gl = this.gl;
    gl.bindVertexArray(null), gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo), gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.DYNAMIC_DRAW), gl.bindBuffer(gl.ARRAY_BUFFER, this.cbo), gl.bufferData(gl.ARRAY_BUFFER, mesh.colors, gl.DYNAMIC_DRAW), gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo), gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW), this.mesh = mesh, this.builtWith = { graph: this.graph, tile: this.tile, unitsPerMercator: this.unitsPerMercator };
  }
  render(anyGl, args) {
    let gl = this.gl;
    if (!this.map || !this.vbo || !gl) return;
    let zoom = this.map.getZoom();
    this.restPending && this.built && this.built.zoom === zoom && (this.restPending = !1), (this.dirty || !this.built || !this.serves(this.built, zoom) || this.restPending) && this.rebuild(zoom);
    let mesh = this.mesh, frame = this.builtWith;
    if (!mesh || !mesh.indexCount || !frame) return;
    let entry = this.programFor(gl, args.shaderData);
    if (!entry) return;
    let { program, vao, uniforms, alongOld } = entry, tileID = { canonical: frame.tile, wrap: 0 }, pd = args.getProjectionData ? args.getProjectionData({ tileID, applyGlobeMatrix: !0 }) : this.map.transform.getProjectionData({ overscaledTileID: tileID, applyGlobeMatrix: !0 }), dpr = this.map.getPixelRatio(), style = checkedSizes(this.sizes, zoom), built = this.built ? this.built.zoom : zoom, dashStyle = built === zoom ? style : checkedSizes(this.sizes, built), alongScale = Math.pow(2, zoom - built), unitsPerPx = frame.unitsPerMercator / (512 * Math.pow(2, zoom));
    gl.useProgram(program), gl.bindVertexArray(vao), gl.uniformMatrix4fv(uniforms.u_projection_matrix, !1, pd.mainMatrix), gl.uniformMatrix4fv(uniforms.u_projection_fallback_matrix, !1, pd.fallbackMatrix), gl.uniform4f(uniforms.u_projection_tile_mercator_coords, ...pd.tileMercatorCoords), gl.uniform4f(uniforms.u_projection_clipping_plane, ...pd.clippingPlane), gl.uniform1f(uniforms.u_projection_transition, pd.projectionTransition), gl.uniform1f(uniforms.u_units_per_px, unitsPerPx), gl.uniform1f(uniforms.u_along_scale, alongScale), gl.uniform1f(uniforms.u_blur, 1 / dpr), gl.uniform1f(uniforms.u_opacity, this.opacity), gl.uniform1f(uniforms.u_cover, COVER_ALL);
    let fade = this.fade, fadeT = fade ? (performance.now() - fade.start) / fade.duration : 1;
    fade && !(fadeT < 1) && (fade = this.fade = null), alongOld >= 0 && (fade ? gl.enableVertexAttribArray(alongOld) : (gl.disableVertexAttribArray(alongOld), gl.vertexAttrib2f(alongOld, 0, 0))), gl.uniform1f(uniforms.u_fade, fade ? Math.max(0, fadeT) : 1), fade && gl.uniform1f(uniforms.u_along_scale_old, Math.pow(2, zoom - fade.from.zoom));
    let place = this.map.getLayersOrder ? this.map.getLayersOrder().indexOf(this.id) : -1;
    if (place < 0 || place !== this.depthPlace) {
      let range = gl.getParameter(gl.DEPTH_RANGE);
      this.depthBase = range ? range[0] : 1 - DEPTH_GAP, this.depthPlace = place;
    }
    this.depthAt(gl, 0), gl.enable(gl.DEPTH_TEST), gl.depthFunc(gl.LEQUAL), gl.depthMask(!1), gl.disable(gl.STENCIL_TEST), gl.disable(gl.CULL_FACE), gl.enable(gl.BLEND), this.applyBlend(gl);
    let aa = 0.5 / dpr;
    gl.uniform2f(uniforms.u_dash, 0, 0), gl.uniform1f(uniforms.u_cap, 0);
    let runs = [];
    for (let gi = 0; gi < mesh.groupRoutes.length; ) {
      let route = mesh.groupRoutes[gi], run = [];
      for (; gi < mesh.groupRoutes.length && mesh.groupRoutes[gi] === route; )
        mesh.groups[gi][1] && run.push(gi), gi++;
      run.length && runs.push(run);
    }
    let hl = this.highlightStyle, liftedRuns = [], lifted = /* @__PURE__ */ new Set();
    if (hl)
      for (let route of this.highlight) {
        let run = runs.find((r) => mesh.groupRoutes[r[0]] === route);
        if (run) {
          liftedRuns.push(run);
          for (let gi of run) lifted.add(gi);
        }
      }
    let dimmed = !!hl && hl.dim < 1, translucent = this.opacity < 1 || dimmed, once = !!this.casing && (this.casing[3] < 1 || translucent), marks = once || translucent || this.blend !== "normal", offscreen = marks ? acquireOffscreen(gl) : null;
    offscreen || (once = marks = !1);
    let mapFramebuffer = null, casingOffscreen = offscreen && this.blend !== "normal" && this.casing ? acquireOffscreen(gl, "casing") : null, splitCasing = !!casingOffscreen, clearTarget = (target, white) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer), gl.clearColor(white ? 1 : 0, white ? 1 : 0, white ? 1 : 0, 0), gl.clearDepth(1), gl.depthMask(!0), gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT), gl.depthMask(!1), this.depthAt(gl, 0), gl.depthFunc(gl.LEQUAL);
    };
    offscreen && (mapFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING), clearTarget(offscreen.target, this.blend === "darken" || this.blend === "multiply"));
    let split = dimmed && hl.bright.size > 0 ? this.splitFor(mesh, hl) : null, restOpacity = dimmed ? this.opacity * hl.dim : this.opacity, opacities = split ? { dimmed: restOpacity, bright: this.opacity, split } : null, drawPass = (part) => {
      gl.uniform1f(uniforms.u_cover, COVER_ALL), gl.uniform2f(uniforms.u_dash, 0, 0), gl.uniform1f(uniforms.u_cap, 0), dimmed && gl.uniform1f(uniforms.u_opacity, restOpacity);
      for (let run of runs)
        lifted.has(run[0]) || this.drawRoute(gl, uniforms, run, style, dashStyle, aa, once, marks, restOpacity, opacities, part);
      if (hl && liftedRuns.length) {
        if (gl.uniform1f(uniforms.u_opacity, this.opacity), part !== "casing") {
          let outlineEdge = style.width / 2 + style.casingWidth + widthAt(hl.outlineWidth, zoom), lift = () => {
            for (let gi of lifted) gl.drawElements(gl.TRIANGLES, mesh.groups[gi][1], gl.UNSIGNED_INT, mesh.groups[gi][0] * 4);
            if (once) {
              gl.depthFunc(gl.ALWAYS), gl.depthMask(!0), this.depthAt(gl, DEPTH_CLEAR), gl.colorMask(!1, !1, !1, !1);
              for (let gi of lifted) gl.drawElements(gl.TRIANGLES, mesh.groups[gi][1], gl.UNSIGNED_INT, mesh.groups[gi][0] * 4);
              gl.colorMask(!0, !0, !0, !0), gl.depthMask(!1), gl.depthFunc(gl.LEQUAL), this.depthAt(gl, 0);
            }
          };
          hl.halo && (gl.uniform1f(uniforms.u_blur, Math.max(1 / dpr, widthAt(hl.haloBlur, zoom))), gl.uniform1f(uniforms.u_outset, outlineEdge + widthAt(hl.haloWidth, zoom) + aa), gl.uniform4fv(uniforms.u_override, hl.halo), lift(), gl.uniform1f(uniforms.u_blur, 1 / dpr)), hl.outline && (gl.uniform1f(uniforms.u_outset, outlineEdge + aa), gl.uniform4fv(uniforms.u_override, hl.outline), lift());
        }
        for (let run of liftedRuns) this.drawRoute(gl, uniforms, run, style, dashStyle, aa, once, marks, this.opacity, null, part);
      }
    };
    if (offscreen && splitCasing ? (this.applyBlend(gl), drawPass("fill"), gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]), clearTarget(casingOffscreen.target, !1), this.applyBlend(gl, "normal"), drawPass("casing"), gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT])) : (drawPass("all"), offscreen && gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT])), offscreen) {
      this.applyBlend(gl, "normal"), gl.bindFramebuffer(gl.FRAMEBUFFER, mapFramebuffer);
      let composite = (target, comp) => {
        gl.useProgram(comp.program), gl.bindVertexArray(comp.vao), gl.activeTexture(gl.TEXTURE0), gl.bindTexture(gl.TEXTURE_2D, target.color), gl.uniform1i(comp.color, 0), gl.depthFunc(gl.LEQUAL), gl.depthMask(!1), this.depthAt(gl, 0), gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      splitCasing && composite(casingOffscreen.target, casingOffscreen.composite), composite(offscreen.target, offscreen.composite);
    }
    this.applyBlend(gl, "normal"), gl.depthFunc(gl.LEQUAL), gl.depthMask(!1), gl.depthRange(this.depthBase, this.depthBase), gl.bindVertexArray(null), fade && this.map.triggerRepaint();
  }
  /**
   * Set the GL blend state for a mode. The lanes are premultiplied, so
   * screen is `ONE, ONE_MINUS_SRC_COLOR`; alpha always composites normally.
   * MapLibre's own state is restored after the layer (see `render`).
   */
  applyBlend(gl, mode = this.blend) {
    switch (mode) {
      case "screen":
        gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD), gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        break;
      case "plus-lighter":
        gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD), gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        break;
      case "lighten":
        gl.blendEquationSeparate(gl.MAX, gl.FUNC_ADD), gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        break;
      case "darken":
        gl.blendEquationSeparate(gl.MIN, gl.FUNC_ADD), gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        break;
      case "multiply":
        gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD), gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        break;
      default:
        gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD), gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }
  /** Draw at an offset behind this layer's depth, in units of the gap (see `DEPTH_GAP`). */
  depthAt(gl, offset) {
    let d = this.depthBase + offset * DEPTH_GAP;
    gl.depthRange(d, d);
  }
  /** The bright split of every group, worked out once per mesh and highlight. */
  splitFor(mesh, hl) {
    let cached = this.brightSplit;
    if (cached && cached.mesh === mesh && cached.style === hl) return cached.groups;
    let groups = [];
    for (let gi = 0; gi < mesh.groups.length; gi++) {
      let ribbon = splitRanges(mesh.groups[gi], mesh.groupPieces[gi], hl.bright), dots = splitRanges(mesh.groupDots[gi], mesh.groupDotPieces[gi], hl.bright);
      groups.push(ribbon.bright.length || dots.bright.length ? { dimmed: ribbon.dimmed, bright: ribbon.bright, dotsDimmed: dots.dimmed, dotsBright: dots.bright } : null);
    }
    return this.brightSplit = { mesh, style: hl, groups }, groups;
  }
  /**
   * Every casing before any fill, or a group's casing would seam over its
   * neighbor's fill. `dashStyle` is in the mesh's build pixels.
   *
   * With `opacities`, the pieces on bright edges draw at full opacity in
   * the same passes as the rest of the route, so they keep its place in
   * the drawing order and its once-only casing. Their casings go after
   * the dimmed ones: where a bright cap reaches into a dimmed neighbor,
   * the neighbor's own casing already holds the mark, so a full-strength
   * casing never shows through the neighbor's translucent fill. Their
   * fills go last, so they cover the dimmed caps that reach into them.
   *
   * A translucent fill paints each pixel once (`DEPTH_FILL`), over all of
   * one side's groups, and the mark is cleared only after them, so a
   * connector meeting a lane of another look counts as one too. The groups
   * go last first, since the first full fragment keeps its pixel, so the
   * one on top stays the one on top.
   */
  drawRoute(gl, uniforms, run, style, dashStyle, aa, once, marks, opacity, opacities = null, part = "all") {
    let mesh = this.mesh, meta = (this.builtWith?.graph ?? this.graph).routes.get(mesh.groupRoutes[run[0]]), periodOf = (look) => look.dash ? [look.dash[0] * dashStyle.width, look.dash[1] * dashStyle.width] : [0, 0], fade = this.fade, split = opacities ? opacities.split : null, ribbon = (gi, pass) => {
      let sp = split && split[gi];
      return sp ? pass === "bright" ? sp.bright : sp.dimmed : pass === "bright" ? [] : [mesh.groups[gi]];
    }, dotRanges = (gi, pass) => {
      let sp = split && split[gi];
      return sp ? pass === "bright" ? sp.dotsBright : sp.dotsDimmed : pass === "bright" ? [] : [mesh.groupDots[gi]];
    }, drawAll = (ranges) => {
      for (let [first, count] of ranges) count && gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4);
    }, draw = (gi, pass) => drawAll(ribbon(gi, pass)), drawDashes = (gi, look, pass) => {
      let dots = mesh.groupDots[gi];
      if (look.dash[0] === 0 && dots && dots[1] && !fade) {
        drawAll(dotRanges(gi, pass));
        return;
      }
      let period = periodOf(look);
      gl.uniform2f(uniforms.u_dash, period[0], period[1]), fade && gl.uniform2f(uniforms.u_dash_old, look.dash[0] * fade.from.width, look.dash[1] * fade.from.width), draw(gi, pass), gl.uniform2f(uniforms.u_dash, 0, 0);
    }, lit = !!split && run.some((gi) => split[gi]), passes = lit ? ["dimmed", "bright"] : ["all"], setOpacity = (pass) => {
      lit && gl.uniform1f(uniforms.u_opacity, pass === "bright" ? opacities.bright : opacities.dimmed);
    };
    if (part !== "fill" && this.casing && meta?.casing !== !1) {
      gl.uniform1f(uniforms.u_outset, style.width / 2 + style.casingWidth + aa), gl.uniform4fv(uniforms.u_override, this.casing);
      for (let pass of passes) for (let gi of run) {
        if (pass === "bright" && !split[gi]) continue;
        setOpacity(pass);
        let look = mesh.groupLooks[gi], drawCasing = !!look.dash && look.dash[0] === 0 && !look.dashColor ? () => drawDashes(gi, look, pass) : () => draw(gi, pass);
        once ? (gl.depthFunc(gl.LESS), this.depthAt(gl, DEPTH_MARK), gl.depthMask(!0), gl.uniform1f(uniforms.u_cover, COVER_FULL), drawCasing(), gl.depthMask(!1), gl.uniform1f(uniforms.u_cover, COVER_PARTIAL), drawCasing(), gl.uniform1f(uniforms.u_cover, COVER_ALL)) : drawCasing();
      }
    }
    if (once && (gl.depthFunc(gl.LEQUAL), this.depthAt(gl, 0)), part === "casing") return;
    gl.uniform1f(uniforms.u_outset, style.width / 2 + aa);
    let fillPasses = lit ? ["dimmed", "bright"] : ["all"];
    for (let pass of fillPasses) {
      let groups = pass === "bright" ? run.filter((gi) => split[gi]) : run, paintOnce = marks && (this.blend !== "normal" || (pass === "all" ? opacity : pass === "bright" ? opacities.bright : opacities.dimmed) < 1), fill = (paint, depth) => {
        if (!paintOnce) {
          paint();
          return;
        }
        gl.depthFunc(gl.LESS), this.depthAt(gl, depth), gl.depthMask(!0), gl.uniform1f(uniforms.u_cover, COVER_FULL), paint(), gl.depthMask(!1), gl.uniform1f(uniforms.u_cover, COVER_PARTIAL), paint(), gl.uniform1f(uniforms.u_cover, COVER_ALL);
      };
      setOpacity(pass);
      for (let gi of paintOnce ? [...groups].reverse() : groups) {
        let look = mesh.groupLooks[gi], dash = look.dash;
        gl.uniform1f(uniforms.u_cap, look.dashCap === "round" ? 1 : 0), dash && look.dashColor && paintOnce ? (gl.depthFunc(gl.LESS), this.depthAt(gl, DEPTH_FILL), gl.depthMask(!0), gl.uniform1f(uniforms.u_cover, COVER_FULL), gl.uniform4f(uniforms.u_override, 0, 0, 0, -1), drawDashes(gi, look, pass), gl.uniform4fv(uniforms.u_override, this.dashColor(look.dashColor)), fill(() => draw(gi, pass), DEPTH_FILL), this.depthAt(gl, DEPTH_FILL_OVER), gl.uniform1f(uniforms.u_cover, COVER_PARTIAL), gl.uniform4f(uniforms.u_override, 0, 0, 0, -1), drawDashes(gi, look, pass), gl.uniform1f(uniforms.u_cover, COVER_ALL)) : dash && look.dashColor ? (gl.uniform4fv(uniforms.u_override, this.dashColor(look.dashColor)), draw(gi, pass), gl.uniform4f(uniforms.u_override, 0, 0, 0, -1), drawDashes(gi, look, pass)) : dash ? (gl.uniform4f(uniforms.u_override, 0, 0, 0, -1), fill(() => drawDashes(gi, look, pass), DEPTH_FILL)) : (gl.uniform4f(uniforms.u_override, 0, 0, 0, -1), fill(() => draw(gi, pass), DEPTH_FILL));
      }
      if (once || paintOnce) {
        gl.depthFunc(gl.ALWAYS), gl.colorMask(!1, !1, !1, !1), gl.depthMask(!0), this.depthAt(gl, DEPTH_CLEAR), gl.uniform1f(uniforms.u_cover, COVER_HALF);
        for (let gi of groups) {
          let look = mesh.groupLooks[gi];
          look.dash && !look.dashColor ? drawDashes(gi, look, pass) : draw(gi, pass);
        }
        gl.uniform1f(uniforms.u_cover, COVER_ALL), gl.depthMask(!1), gl.colorMask(!0, !0, !0, !0), gl.depthFunc(gl.LEQUAL), this.depthAt(gl, 0);
      }
    }
    lit && gl.uniform1f(uniforms.u_opacity, opacities.dimmed);
  }
}, EXTENT = 8192, nextSession = 1, dashColorCache = /* @__PURE__ */ new Map();
function segNearest(px, py, ax, ay, bx, by) {
  let dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0, x = ax + dx * t, y = ay + dy * t;
  return [(px - x) * (px - x) + (py - y) * (py - y), x, y];
}
function isWebGL2(gl) {
  return typeof gl.createVertexArray == "function";
}
function acquireOffscreen(gl, slot = "fill") {
  let share = offscreens.get(gl);
  if (!share) return null;
  let width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, target = slot === "casing" ? share.casing : share.target, stale = target && (target.width !== width || target.height !== height);
  return target && stale && (releaseOffscreen(gl, target), target = null, slot === "casing" ? share.casing = null : share.target = null), target || (target = createOffscreen(gl, width, height), slot === "casing" ? share.casing = target : share.target = target), share.composite === void 0 && (share.composite = buildComposite(gl)), target && share.composite ? { target, composite: share.composite } : null;
}
function createOffscreen(gl, width, height) {
  let color = gl.createTexture(), depth = gl.createRenderbuffer(), framebuffer = gl.createFramebuffer();
  if (!color || !depth || !framebuffer) return null;
  gl.bindTexture(gl.TEXTURE_2D, color), gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST), gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST), gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE), gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE), gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null), gl.bindRenderbuffer(gl.RENDERBUFFER, depth), gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
  let bound = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer), gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0), gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
  let complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
  let target = { framebuffer, color, depth, width, height };
  return complete ? target : (releaseOffscreen(gl, target), null);
}
function releaseOffscreen(gl, target) {
  gl.deleteFramebuffer(target.framebuffer), gl.deleteTexture(target.color), gl.deleteRenderbuffer(target.depth);
}
function buildComposite(gl) {
  try {
    let program = gl.createProgram();
    if (gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, COMPOSITE_VERTEX_SHADER)), gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, COMPOSITE_FRAGMENT_SHADER)), gl.linkProgram(program), !gl.getProgramParameter(program, gl.LINK_STATUS))
      return gl.deleteProgram(program), null;
    let vao = gl.createVertexArray();
    return { program, vao, color: gl.getUniformLocation(program, "u_color") };
  } catch {
    return null;
  }
}
function rgba(c) {
  return new Float32Array([c[0] / 255, c[1] / 255, c[2] / 255, c[3] / 255]);
}
function compile(gl, type, src) {
  let s = gl.createShader(type);
  if (gl.shaderSource(s, src), gl.compileShader(s), !gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    let log = gl.getShaderInfoLog(s);
    throw gl.deleteShader(s), new Error(`shader compile failed: ${log}`);
  }
  return s;
}
export {
  LaneLayer,
  LayoutCache,
  applyLaneOrders,
  buildLineGraph,
  disposeWorkers,
  filterGraph,
  layoutAtZoom,
  lngLatToMercator,
  mercatorToLngLat,
  orderLanes,
  orderLanesAsync,
  seedFromSnapshot,
  snapshotLaneOrders,
  stabilizeLanes,
  warmWorkers
};
//# sourceMappingURL=maplibre-gl-lanes.js.map
