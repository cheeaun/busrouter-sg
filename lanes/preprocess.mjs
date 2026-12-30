import polyline from '@mapbox/polyline';
import { sortServices } from '../assets/utils/bus.js';
import { metresBetween } from './geo.mjs';
import { sizes } from './sizes.mjs';

const { decode } = polyline;

const COORD_PRECISION = 1e6;
const METRES_PER_DEGREE = 111320;

const roundCoord = (value) =>
  Math.round(value * COORD_PRECISION) / COORD_PRECISION;

const decodePath = (encoded) =>
  decode(encoded).map(([lat, lng]) => [roundCoord(lng), roundCoord(lat)]);

// The lane layer merges routes only where their lines share exact points.
// Lines of different services (and the several paths of one service) often
// run a few metres apart without shared points: a divided road's two
// carriageways, a route that draws its own line down a corridor others share.
// This pass snaps nearby points to one common point, and inserts that point
// into the other lines, so the lane layer can merge the shared stretches.
//
// The tolerance is wide because the gap it closes is the gap between
// carriageways, not between GPS readings: below about 20 m the two sides of
// a divided road stay separate and the layer draws two bundles over each
// other along the whole street.
const CONFLATE_TOLERANCE = 20 / 111320; // about 20 m, in degrees
// Moving a *vertex* to a shared node is cheap: the clustering pass averages
// the result, so a generous 20 m is fine and it is what merges a divided
// road. *Inserting* a shared node into the middle of a segment is different:
// it bends the line's path, and a neighbouring route's point that happens to
// sit within 20 m of a curve gets pulled into it, turning a smooth bend into
// a sharp corner. So insertion uses a much tighter tolerance — it only has to
// close the gap between lines that really do run on the same tarmac.
const INSERT_TOLERANCE = 8 / 111320; // about 8 m, in degrees
// A shared node this close to a segment's own end is that end's vertex, not a
// point in the middle of the segment. Inserting it anyway makes the line run
// out to the node and straight back — the little X/W spike that appears where
// a curve should be.
const ENDPOINT_GUARD = 12 / 111320; // about 12 m, in degrees
// Clustering joins the near-coincident results of that snap, which can be up
// to two tolerances apart (A snapped onto B, B onto A).
const CLUSTER_TOLERANCE = 22 / 111320; // about 22 m, in degrees
// Only merge lines that run the same way. A road that crosses another at a
// wide angle keeps its own points, so the crossing stays clean.
const MIN_PARALLEL_COS = Math.cos((25 * Math.PI) / 180);

const isParallel = (from, to, a, b) => {
  const length1 = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const length2 = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!length1 || !length2) return false;
  const cosine =
    ((to[0] - from[0]) * (b[0] - a[0]) +
      (to[1] - from[1]) * (b[1] - a[1])) /
    (length1 * length2);
  return Math.abs(cosine) >= MIN_PARALLEL_COS;
};

const distanceToSegment = (x, y, ax, ay, bx, by) => {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  let t = lengthSquared
    ? ((x - ax) * dx + (y - ay) * dy) / lengthSquared
    : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
};

const conflateGeometry = (features) => {
  const tolerance = CONFLATE_TOLERANCE;
  const cell = tolerance * 4;
  const grid = new Map();
  const cellKey = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;

  // Put each segment in every cell it crosses, not only in the cell of its
  // midpoint. A long segment can pass close to a point far from its middle.
  features.forEach((feature, index) => {
    const coordinates = feature.geometry.coordinates;
    for (let i = 0; i < coordinates.length - 1; i += 1) {
      const a = coordinates[i];
      const b = coordinates[i + 1];
      const steps = Math.max(
        1,
        Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.5)),
      );
      const segment = { index, position: i, a, b };
      const seen = new Set();
      for (let s = 0; s <= steps; s += 1) {
        const key = cellKey(
          a[0] + ((b[0] - a[0]) * s) / steps,
          a[1] + ((b[1] - a[1]) * s) / steps,
        );
        if (seen.has(key)) continue;
        seen.add(key);
        const bucket = grid.get(key);
        if (bucket) bucket.push(segment);
        else grid.set(key, [segment]);
      }
    }
  });

  const nearbySegments = (point) => {
    const x = Math.floor(point[0] / cell);
    const y = Math.floor(point[1] / cell);
    const found = [];
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = grid.get(`${x + dx},${y + dy}`);
        if (bucket) found.push(...bucket);
      }
    }
    return found;
  };

  // Snap to the nearer end when the point is close to it, so two lines get
  // the same node instead of a very short edge. Otherwise project onto the
  // segment. Never return t = 1 for a point that is not near b: that clamps
  // a point just past the end onto b and, once inserted, makes the line
  // double back over the segment it just travelled.
  const project = (point, a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSquared = dx * dx + dy * dy;
    let t = lengthSquared
      ? ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared
      : 0;
    t = Math.max(0, Math.min(1, t));
    if (t <= 1e-6) return { t: 0, point: a };
    if (t >= 1 - 1e-6) return { t: 1, point: b };
    return { t, point: [a[0] + t * dx, a[1] + t * dy] };
  };

  const inserts = features.map(() => new Map());
  const snapped = features.map((feature) =>
    feature.geometry.coordinates.slice(),
  );

  const addInsert = (index, position, t, point, a, b) => {
    // An insert at either end belongs to that end's vertex. Adding it here
    // would put a point before the segment's own end vertex and fold the
    // line back on itself.
    if (t <= 1e-6 || t >= 1 - 1e-6) return;
    // Same idea, but for a node that is merely *near* an end rather than
    // exactly on it: it is still that vertex, and inserting it makes the line
    // detour out to the node and come back. That detour is the spike that
    // reads as an X or W where the road curves.
    if (
      metresBetween(point, a) <= ENDPOINT_GUARD ||
      metresBetween(point, b) <= ENDPOINT_GUARD
    ) {
      return;
    }
    const forLine = inserts[index];
    let list = forLine.get(position);
    if (!list) {
      list = [];
      forLine.set(position, list);
    }
    if (list.some((item) => Math.abs(item.t - t) < 1e-9)) return;
    list.push({ t, point });
  };

  features.forEach((feature, index) => {
    const coordinates = feature.geometry.coordinates;
    coordinates.forEach((vertex, position) => {
      // Compare direction with the line's own segments beside this vertex,
      // not with the chord across it. A route with sparse vertices can have
      // a 100 m step, and the chord from the previous vertex to the next one
      // points diagonally across the road it actually follows, so every
      // comparison with a finely-vertexed line fails and the two never
      // merge. Testing both adjacent segments matches whichever one the
      // vertex really belongs to.
      const mine = [];
      if (position > 0) {
        mine.push([coordinates[position - 1], coordinates[position]]);
      }
      if (position < coordinates.length - 1) {
        mine.push([coordinates[position], coordinates[position + 1]]);
      }
      const sameWay = (a, b) =>
        mine.some(([from, to]) => isParallel(from, to, a, b));

      let nearest = null;
      for (const segment of nearbySegments(vertex)) {
        if (segment.index === index) continue;
        if (!sameWay(segment.a, segment.b)) continue;
        const projection = project(vertex, segment.a, segment.b);
        const distance = Math.hypot(
          projection.point[0] - vertex[0],
          projection.point[1] - vertex[1],
        );
        if (distance > tolerance) continue;
        if (!nearest || distance < nearest.distance) {
          nearest = { distance, point: projection.point, index: segment.index };
        }
      }
      if (!nearest) return;

      snapped[index][position] = nearest.point;
      // Give the shared point to every line that runs through it. Stopping at
      // the first one or two leaves the third and fourth line on a busy road
      // with vertices of their own, and the lane layer then draws each of
      // them as a separate bundle centred on the same few pixels.
      const shared = nearest.point;
      for (const segment of nearbySegments(shared)) {
        if (segment.index === index) continue;
        if (!sameWay(segment.a, segment.b)) continue;
        const projection = project(shared, segment.a, segment.b);
        if (
          Math.hypot(
            projection.point[0] - shared[0],
            projection.point[1] - shared[1],
          ) > INSERT_TOLERANCE
        ) {
          continue;
        }
        addInsert(
          segment.index,
          segment.position,
          projection.t,
          shared,
          segment.a,
          segment.b,
        );
      }
    });
  });

  return features
    .map((feature, index) => {
      const coordinates = snapped[index];
      const forLine = inserts[index];
      const result = [];
      coordinates.forEach((coordinate, position) => {
        result.push(coordinate);
        const list = forLine.get(position);
        if (!list) return;
        list.sort((a, b) => a.t - b.t);
        for (const item of list) {
          const previous = result[result.length - 1];
          if (
            Math.abs(previous[0] - item.point[0]) < 1e-9 &&
            Math.abs(previous[1] - item.point[1]) < 1e-9
          ) {
            continue;
          }
          result.push(item.point);
        }
      });
      const unique = result.filter((coordinate, position) => {
        if (position === 0) return true;
        const previous = result[position - 1];
        return !(
          Math.abs(previous[0] - coordinate[0]) < 1e-9 &&
          Math.abs(previous[1] - coordinate[1]) < 1e-9
        );
      });
      if (unique.length < 2) return null;
      return {
        ...feature,
        geometry: { type: 'LineString', coordinates: unique },
      };
    })
    .filter(Boolean);
};

// The snap above leaves small clusters of near-coincident vertices: line A's
// vertex snapped onto line B, line B's vertex snapped onto line A, and the
// two results are a few metres apart rather than one point. The lane layer
// needs one exact node, so merge vertices that are within the tolerance of
// each other and run in the same direction into a single averaged point.
// Without this, every such cluster is a spot where two bundles sit on top of
// each other and fan apart again.
const clusterVertices = (features) => {
  const tolerance = CLUSTER_TOLERANCE;
  const cell = tolerance * 2;

  const nodes = [];
  const nodeAt = features.map(() => []);
  features.forEach((feature, index) => {
    const coordinates = feature.geometry.coordinates;
    coordinates.forEach((coordinate, position) => {
      const segments = [];
      if (position > 0) {
        segments.push([coordinates[position - 1], coordinates[position]]);
      }
      if (position < coordinates.length - 1) {
        segments.push([coordinates[position], coordinates[position + 1]]);
      }
      const node = {
        index,
        position,
        point: coordinate,
        segments,
        parent: null,
      };
      nodeAt[index][position] = node;
      nodes.push(node);
    });
  });

  const sameWay = (node, other) =>
    node.segments.some(([from, to]) =>
      other.segments.some(([a, b]) => isParallel(from, to, a, b)),
    );

  const find = (node) => {
    let root = node;
    while (root.parent) root = root.parent;
    // Path compression keeps a long cluster chain cheap to resolve.
    let walk = node;
    while (walk !== root) {
      const next = walk.parent;
      walk.parent = root;
      walk = next;
    }
    return root;
  };

  const grid = new Map();
  const cellKey = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (const node of nodes) {
    const key = cellKey(node.point[0], node.point[1]);
    let bucket = grid.get(key);
    if (!bucket) grid.set(key, (bucket = []));
    bucket.push(node);
  }

  for (const node of nodes) {
    const gx = Math.floor(node.point[0] / cell);
    const gy = Math.floor(node.point[1] / cell);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = grid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (const other of bucket) {
          // Only different lines: a line may legitimately double back on
          // itself, and joining its own two vertices would delete the loop.
          if (other.index === node.index) continue;
          if (find(other) === find(node)) continue;
          if (
            Math.hypot(
              other.point[0] - node.point[0],
              other.point[1] - node.point[1],
            ) > tolerance
          ) {
            continue;
          }
          if (!sameWay(node, other)) continue;
          find(node).parent = find(other);
        }
      }
    }
  }

  const clusters = new Map();
  for (const node of nodes) {
    const root = find(node);
    let cluster = clusters.get(root);
    if (!cluster) clusters.set(root, (cluster = { n: 0, x: 0, y: 0 }));
    cluster.n += 1;
    cluster.x += node.point[0];
    cluster.y += node.point[1];
  }

  return features
    .map((feature, index) => {
      const result = [];
      feature.geometry.coordinates.forEach((coordinate, position) => {
        const root = find(nodeAt[index][position]);
        const cluster = clusters.get(root);
        const point =
          cluster.n > 1
            ? [cluster.x / cluster.n, cluster.y / cluster.n]
            : coordinate;
        const previous = result[result.length - 1];
        if (
          previous &&
          Math.abs(previous[0] - point[0]) < 1e-9 &&
          Math.abs(previous[1] - point[1]) < 1e-9
        ) {
          return;
        }
        result.push(point);
      });
      if (result.length < 2) return null;
      return {
        ...feature,
        geometry: { type: 'LineString', coordinates: result },
      };
    })
    .filter(Boolean);
};

// Two services on one road are often digitized as two polylines a few metres
// apart with no shared points, and the source geometry is sparse (a vertex
// every 60 m is typical). Conflation can only join vertices that already sit
// near each other, so most of the stretch between them stays as two separate
// lines and the lane layer lays out two bundles that interleave. This pass
// makes shared corridors one skeleton: the lowest-numbered service on a
// stretch is the reference, and every other service there is rewritten onto
// the reference's own vertices. The lane layer then orders all of them across
// one edge, so they stay exactly parallel with even spacing.
const SKELETON_TOLERANCE = 26; // metres: same road, not the next one
const SKELETON_MIN_RUN = 45; // metres: shorter joins are left to the fork pass
const SKELETON_MAX_BEND = 75; // degrees: a sharper join reads as a kink
const SKELETON_MIN_COS = Math.cos((25 * Math.PI) / 180);
const SKELETON_CELL = 50; // metres
// A run this close to the reference is already shared; leave it alone. This
// also keeps the pass off the thousands of kilometres the source data already
// draws on one line, so it only pays for the stretches that really differ.
const SKELETON_ALREADY_SHARED = 0.4; // metres
const SKELETON_SAMPLE = 15; // metres between shape checks along a run

const vectorMetres = (from, to) => {
  const lat = ((from[1] + to[1]) / 2) * (Math.PI / 180);
  return [
    (to[0] - from[0]) * Math.cos(lat) * METRES_PER_DEGREE,
    (to[1] - from[1]) * METRES_PER_DEGREE,
  ];
};

// Distance from a point to a segment, in metres, and where on the segment the
// nearest point falls (0 at a, 1 at b).
const pointToSegment = (point, a, b) => {
  const [ax, ay] = vectorMetres(point, a);
  const [bx, by] = vectorMetres(point, b);
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared
    ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared))
    : 0;
  return {
    distance: Math.hypot(ax + dx * t, ay + dy * t),
    t,
  };
};

const pointToPolyline = (point, coordinates, from, to) => {
  let best = Infinity;
  for (let i = from; i < to; i += 1) {
    const { distance } = pointToSegment(point, coordinates[i], coordinates[i + 1]);
    if (distance < best) best = distance;
  }
  return best;
};

// Resample a stretch of a line by arc length, with the direction of the
// segment at each sample. Two stretches can then be compared at the same
// fraction, which catches a short detour that stays inside the distance
// tolerance but takes a different path.
const sampleStretch = (coordinates, from, to, count) => {
  const cumulative = [0];
  for (let i = from; i < to; i += 1) {
    cumulative.push(
      cumulative[cumulative.length - 1] +
        metresBetween(coordinates[i], coordinates[i + 1]),
    );
  }
  const total = cumulative[cumulative.length - 1];
  if (!total) return null;

  const points = [];
  const tangents = [];
  let segment = 0;
  for (let step = 0; step <= count; step += 1) {
    const target = (total * step) / count;
    while (
      segment < cumulative.length - 2 &&
      cumulative[segment + 1] < target
    ) {
      segment += 1;
    }
    const length = cumulative[segment + 1] - cumulative[segment] || 1;
    const t = Math.max(
      0,
      Math.min(1, (target - cumulative[segment]) / length),
    );
    const a = coordinates[from + segment];
    const b = coordinates[from + segment + 1];
    points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    const [dx, dy] = vectorMetres(a, b);
    const size = Math.hypot(dx, dy) || 1;
    tangents.push([dx / size, dy / size]);
  }
  return { points, tangents };
};

const skeletonizeSharedSegments = (features) => {
  if (features.length < 2) return { features, runs: 0, metres: 0 };

  // The reference service is the lowest-numbered one, the same order the
  // panel lists them in, so the choice is stable from view to view.
  const ranks = new Map();
  [...new Set(features.map((feature) => feature.properties.route))]
    .sort(sortServices)
    .forEach((route, index) => ranks.set(route, index));

  const cell = SKELETON_CELL / METRES_PER_DEGREE;
  const cellKey = (lng, lat) =>
    `${Math.floor(lng / cell)},${Math.floor(lat / cell)}`;

  // Index every segment in each cell it crosses, so a vertex query finds a
  // neighbouring line even when its nearest vertex is far away.
  const grid = new Map();
  features.forEach((feature, index) => {
    const coordinates = feature.geometry.coordinates;
    for (let i = 0; i < coordinates.length - 1; i += 1) {
      const a = coordinates[i];
      const b = coordinates[i + 1];
      const steps = Math.max(
        1,
        Math.ceil(metresBetween(a, b) / (SKELETON_CELL * 0.5)),
      );
      let previous = '';
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        const key = cellKey(
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
        );
        if (key === previous) continue;
        previous = key;
        let bucket = grid.get(key);
        if (!bucket) grid.set(key, (bucket = []));
        bucket.push({ feature: index, segment: i });
      }
    }
  });

  const prefixes = features.map((feature) => {
    const coordinates = feature.geometry.coordinates;
    const prefix = new Float64Array(coordinates.length);
    for (let i = 1; i < coordinates.length; i += 1) {
      prefix[i] =
        prefix[i - 1] + metresBetween(coordinates[i - 1], coordinates[i]);
    }
    return prefix;
  });

  const vertexDirection = (coordinates, index) => {
    const from = coordinates[index > 0 ? index - 1 : index];
    const to =
      coordinates[index < coordinates.length - 1 ? index + 1 : index];
    const [dx, dy] = vectorMetres(from, to);
    const length = Math.hypot(dx, dy);
    return length ? [dx / length, dy / length] : [1, 0];
  };

  const segmentDirection = (coordinates, index) => {
    const [dx, dy] = vectorMetres(coordinates[index], coordinates[index + 1]);
    const length = Math.hypot(dx, dy);
    return length ? [dx / length, dy / length] : [1, 0];
  };

  // For every reference vertex, remember the nearest segment of every lower-
  // ranked line it runs beside. Grouping afterwards turns these into runs.
  const matches = new Map();
  features.forEach((featureA, aIndex) => {
    const A = featureA.geometry.coordinates;
    const rankA = ranks.get(featureA.properties.route);
    for (let vertex = 0; vertex < A.length; vertex += 1) {
      const [ax, ay] = vertexDirection(A, vertex);
      const gx = Math.floor(A[vertex][0] / cell);
      const gy = Math.floor(A[vertex][1] / cell);
      const nearest = new Map();
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const bucket = grid.get(`${gx + dx},${gy + dy}`);
          if (!bucket) continue;
          for (const item of bucket) {
            if (item.feature === aIndex) continue;
            const featureB = features[item.feature];
            if (
              featureB.properties.route === featureA.properties.route
            ) {
              continue;
            }
            if (rankA >= ranks.get(featureB.properties.route)) continue;
            const B = featureB.geometry.coordinates;
            const [bx, by] = segmentDirection(B, item.segment);
            if (Math.abs(ax * bx + ay * by) < SKELETON_MIN_COS) continue;
            const hit = pointToSegment(
              A[vertex],
              B[item.segment],
              B[item.segment + 1],
            );
            if (hit.distance > SKELETON_TOLERANCE) continue;
            const known = nearest.get(item.feature);
            if (known && known.distance <= hit.distance) continue;
            const prefix = prefixes[item.feature];
            const bPoint = [
              B[item.segment][0] +
                (B[item.segment + 1][0] - B[item.segment][0]) * hit.t,
              B[item.segment][1] +
                (B[item.segment + 1][1] - B[item.segment][1]) * hit.t,
            ];
            const [bxMetres, byMetres] = vectorMetres(
              A[vertex],
              bPoint,
            );
            // Signed sideways displacement of B from A at this vertex.
            const offset = bxMetres * -ay + byMetres * ax;
            nearest.set(item.feature, {
              vertex,
              segment: item.segment,
              distance: hit.distance,
              position:
                prefix[item.segment] +
                hit.t * (prefix[item.segment + 1] - prefix[item.segment]),
              offset,
            });
          }
        }
      }
      nearest.forEach((hit, bIndex) => {
        const key = `${aIndex}|${bIndex}`;
        let list = matches.get(key);
        if (!list) matches.set(key, (list = []));
        list.push(hit);
      });
    }
  });

  const vertexAt = (prefix, position) => {
    let low = 0;
    let high = prefix.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (prefix[middle] <= position) low = middle + 1;
      else high = middle;
    }
    return Math.max(0, low - 1);
  };

  const edits = features.map(() => []);
  matches.forEach((list, key) => {
    const [aIndex, bIndex] = key.split('|').map(Number);
    list.sort((a, b) => a.vertex - b.vertex);

    const consider = (run) => {
      if (run.length < 2) return;
      const A = features[aIndex].geometry.coordinates;
      const B = features[bIndex].geometry.coordinates;
      const first = run[0];
      const last = run[run.length - 1];
      const ascending = last.position >= first.position;
      for (let i = 1; i < run.length; i += 1) {
        const previous = run[i - 1].position;
        const current = run[i].position;
        if (ascending ? current <= previous : current >= previous) return;
      }

      const startPosition = Math.min(first.position, last.position);
      const endPosition = Math.max(first.position, last.position);
      if (endPosition - startPosition < SKELETON_MIN_RUN) return;

      let runLength = 0;
      for (let i = 1; i < run.length; i += 1) {
        runLength += metresBetween(A[run[i - 1].vertex], A[run[i].vertex]);
      }
      if (runLength < SKELETON_MIN_RUN) return;
      const ratio = (endPosition - startPosition) / runLength;
      if (ratio < 0.7 || ratio > 1.45) return;
      if (run.every((item) => item.distance < SKELETON_ALREADY_SHARED)) return;

      const prefixB = prefixes[bIndex];
      const startVertex = vertexAt(prefixB, startPosition);
      const endVertex = vertexAt(prefixB, endPosition);
      if (endVertex <= startVertex) return;

      // The replacement may only swap a stretch where both lines really do
      // follow the same road: every B vertex inside the span must sit on the
      // A run, and every A run segment must sit on the B span. Otherwise the
      // skeleton would cut across a bend or a short detour.
      for (let i = startVertex + 1; i < endVertex + 1; i += 1) {
        if (
          pointToPolyline(B[i], A, first.vertex, last.vertex) >
          SKELETON_TOLERANCE * 1.5
        ) {
          return;
        }
      }
      for (let i = 1; i < run.length; i += 1) {
        const a = A[run[i - 1].vertex];
        const b = A[run[i].vertex];
        const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (
          pointToPolyline(middle, B, startVertex, endVertex + 1) >
          SKELETON_TOLERANCE * 1.5
        ) {
          return;
        }
      }

      // Checking vertices alone lets a short detour through: it stays within
      // the distance tolerance while taking a different path, and adopting
      // the reference's vertices then turns the detour into a kink in the
      // other line. Resample both stretches and require them to agree in
      // position and direction the whole way.
      const steps = Math.max(
        8,
        Math.ceil(
          Math.max(runLength, endPosition - startPosition) /
            SKELETON_SAMPLE,
        ),
      );
      const reference = sampleStretch(
        A,
        first.vertex,
        last.vertex,
        steps,
      );
      const other = sampleStretch(B, startVertex, endVertex + 1, steps);
      if (!reference || !other) return;
      // The two lines may run opposite ways; compare them start to start.
      if (!ascending) {
        other.points.reverse();
        other.tangents.reverse();
      }
      for (let step = 0; step <= steps; step += 1) {
        if (
          metresBetween(reference.points[step], other.points[step]) >
          SKELETON_TOLERANCE * 0.9
        ) {
          return;
        }
        const a = reference.tangents[step];
        const b = other.tangents[step];
        if (Math.abs(a[0] * b[0] + a[1] * b[1]) < SKELETON_MIN_COS) {
          return;
        }
      }

      const vertices = run.map((item) => item.vertex);
      const offsets = run.map((item) => item.offset);
      if (!ascending) {
        vertices.reverse();
        offsets.reverse();
      }
      const points = vertices.map((vertex) => A[vertex]);

      const previousPoint = B[startVertex];
      const nextPoint = B[endVertex + 1];
      const startTurn =
        metresBetween(previousPoint, points[0]) > 1
          ? angleBetween(previousPoint, points[0], points[1])
          : 0;
      const endTurn =
        metresBetween(points[points.length - 1], nextPoint) > 1
          ? angleBetween(
              points[points.length - 2],
              points[points.length - 1],
              nextPoint,
            )
          : 0;
      if (
        !Number.isFinite(startTurn) ||
        !Number.isFinite(endTurn) ||
        startTurn > SKELETON_MAX_BEND ||
        endTurn > SKELETON_MAX_BEND
      ) {
        return;
      }

      edits[bIndex].push({
        start: startPosition,
        end: endPosition,
        startVertex,
        endVertex,
        sourceIndex: aIndex,
        vertices,
        offsets,
        priority: ranks.get(features[aIndex].properties.route),
      });
    };

    let run = [];
    for (const item of list) {
      const previous = run[run.length - 1];
      if (previous && item.vertex === previous.vertex + 1) {
        run.push(item);
      } else {
        consider(run);
        run = [item];
      }
    }
    consider(run);
  });

  // Resolve conflicts first: where two references claim the same stretch,
  // the lower-numbered one wins; overlapping rewrites would pull the line in
  // two directions.
  const acceptedByFeature = edits.map((list) => {
    if (!list.length) return list;
    list.sort(
      (a, b) =>
        a.priority - b.priority || b.end - b.start - (a.end - a.start),
    );
    const accepted = [];
    for (const edit of list) {
      let conflict = false;
      for (const existing of accepted) {
        if (
          edit.start < existing.end - 0.5 &&
          edit.end > existing.start + 0.5
        ) {
          conflict = true;
          break;
        }
      }
      if (!conflict) accepted.push(edit);
    }
    accepted.sort((a, b) => a.start - b.start);
    return accepted;
  });

  // Transit's pixel skeleton finds the centreline of a corridor, not one
  // side's line. Each reference vertex moves to the average sideways
  // position of itself and the lines that were folded onto it, so a divided
  // road ends up between its two carriageways instead of on one of them.
  const shiftX = features.map(
    (feature) =>
      new Float64Array(feature.geometry.coordinates.length),
  );
  const shiftY = features.map(
    (feature) =>
      new Float64Array(feature.geometry.coordinates.length),
  );
  const shiftCount = features.map(
    (feature) => new Uint16Array(feature.geometry.coordinates.length),
  );
  acceptedByFeature.forEach((accepted) => {
    accepted.forEach((edit) => {
      const A = features[edit.sourceIndex].geometry.coordinates;
      const sx = shiftX[edit.sourceIndex];
      const sy = shiftY[edit.sourceIndex];
      const count = shiftCount[edit.sourceIndex];
      edit.vertices.forEach((vertex, index) => {
        const [ax, ay] = vertexDirection(A, vertex);
        const nx = -ay;
        const ny = ax;
        if (count[vertex] === 0) count[vertex] = 1;
        sx[vertex] += nx * edit.offsets[index];
        sy[vertex] += ny * edit.offsets[index];
        count[vertex] += 1;
      });
    });
  });
  // Mean displacement per vertex, then a light smoothing pass along each
  // matched run so a neighbour joining or leaving the match set tapers the
  // shift instead of making a sideways step in the curve. Boundaries keep
  // their own shift (the unmatched neighbours stand for the vertex itself).
  const meanX = shiftX.map((values, index) =>
    values.map((value, vertex) =>
      shiftCount[index][vertex] > 1 ? value / shiftCount[index][vertex] : 0,
    ),
  );
  const meanY = shiftY.map((values, index) =>
    values.map((value, vertex) =>
      shiftCount[index][vertex] > 1 ? value / shiftCount[index][vertex] : 0,
    ),
  );
  for (let pass = 0; pass < 2; pass += 1) {
    features.forEach((feature, index) => {
      const count = shiftCount[index];
      const sx = meanX[index];
      const sy = meanY[index];
      const nextX = sx.slice();
      const nextY = sy.slice();
      for (let vertex = 0; vertex < count.length; vertex += 1) {
        if (count[vertex] <= 1) continue;
        const prev = vertex > 0 && count[vertex - 1] > 1 ? sx[vertex - 1] : sx[vertex];
        const next =
          vertex + 1 < count.length && count[vertex + 1] > 1
            ? sx[vertex + 1]
            : sx[vertex];
        const prevY =
          vertex > 0 && count[vertex - 1] > 1 ? sy[vertex - 1] : sy[vertex];
        const nextYv =
          vertex + 1 < count.length && count[vertex + 1] > 1
            ? sy[vertex + 1]
            : sy[vertex];
        nextX[vertex] = (2 * sx[vertex] + prev + next) / 4;
        nextY[vertex] = (2 * sy[vertex] + prevY + nextYv) / 4;
      }
      meanX[index] = nextX;
      meanY[index] = nextY;
    });
  }
  const shifted = features.map((feature, index) => {
    const coordinates = feature.geometry.coordinates;
    const count = shiftCount[index];
    const sx = meanX[index];
    const sy = meanY[index];
    let moved = false;
    const result = coordinates.map((point, vertex) => {
      if (count[vertex] <= 1) return point;
      moved = true;
      const shiftEast = sx[vertex];
      const shiftNorth = sy[vertex];
      const cosLat = Math.cos((point[1] * Math.PI) / 180);
      return [
        point[0] + shiftEast / (cosLat * METRES_PER_DEGREE),
        point[1] + shiftNorth / METRES_PER_DEGREE,
      ];
    });
    return moved
      ? {
          ...feature,
          geometry: { type: 'LineString', coordinates: result },
        }
      : feature;
  });

  let runs = 0;
  let metres = 0;
  const result = features.map((feature, bIndex) => {
    const accepted = acceptedByFeature[bIndex];
    if (!accepted.length) return shifted[bIndex];

    const coordinates = shifted[bIndex].geometry.coordinates;
    const merged = [];
    const push = (point) => {
      const previous = merged[merged.length - 1];
      if (previous && samePoint(previous, point)) return;
      merged.push(point);
    };
    let cursor = 0;
    for (const edit of accepted) {
      const source =
        shifted[edit.sourceIndex].geometry.coordinates;
      for (; cursor <= edit.startVertex; cursor += 1) {
        push(coordinates[cursor]);
      }
      for (const vertex of edit.vertices) push(source[vertex]);
      cursor = Math.max(cursor, edit.endVertex + 1);
      runs += 1;
      metres += edit.end - edit.start;
    }
    for (; cursor < coordinates.length; cursor += 1) {
      push(coordinates[cursor]);
    }
    if (merged.length < 2) return shifted[bIndex];
    return {
      ...feature,
      geometry: { type: 'LineString', coordinates: merged },
    };
  });

  return { features: result, runs, metres };
};

// A corridor's lower-numbered services are snapped first, so a second pass
// folds the rest onto the geometry the first one settled on. Two passes are
// enough for the three or four services a road usually carries.
const skeletonizeCorridors = (features) => {
  let current = features;
  let runs = 0;
  let metres = 0;
  for (let pass = 0; pass < 2; pass += 1) {
    const result = skeletonizeSharedSegments(current);
    if (!result.runs) break;
    runs += result.runs;
    metres += result.metres;
    current = result.features;
  }
  return { features: current, runs, metres };
};

// A last cleanup for the out-and-back spikes conflation can still leave: the
// line runs out to a point and immediately back to the same one, which draws
// as a little X or W on top of a bend that should be smooth. Collapse
// A -> B -> A into A, but only when the spike is short; a long out-and-back is
// a real terminal loop and is kept.
const MAX_SPIKE = 60; // metres

const samePoint = (a, b) =>
  Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

const collapseSpikes = (features) =>
  features
    .map((feature) => {
      const coordinates = feature.geometry.coordinates;
      const keep = coordinates.map(() => true);
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = 1; i < coordinates.length - 1; i += 1) {
          if (!keep[i] || !keep[i - 1] || !keep[i + 1]) continue;
          if (!samePoint(coordinates[i - 1], coordinates[i + 1])) continue;
          if (metresBetween(coordinates[i - 1], coordinates[i]) > MAX_SPIKE) {
            continue;
          }
          keep[i] = false;
          changed = true;
        }
      }
      return {
        ...feature,
        geometry: {
          type: 'LineString',
          coordinates: coordinates.filter((_, index) => keep[index]),
        },
      };
    })
    .filter((feature) => feature.geometry.coordinates.length >= 2);

// Two services that leave a junction on the same road can have their polylines
// on two nearly parallel lines a few metres apart, with the next vertex
// hundreds of metres away. Conflation works vertex by vertex, so it has
// nothing to snap: each line is laid out as its own bundle and the two overlap
// and interleave down the whole shared stretch. Merge the two lines into one
// stem near the junction, tapering back onto their own lines as the roads
// separate. Only long, straight segments leaving an exact shared vertex are
// merged, which is the sparse-geometry case that causes this.
const STEM_DIVERGENCE = 20; // metres: where the lines are far enough to split
const STEM_MIN_LENGTH = 8; // metres: ignore a stub
const STEM_MAX_COS = Math.cos((30 * Math.PI) / 180); // treat up to 30° as one road
const STEM_SEGMENT_MIN = 25; // metres: only merge segments this long
const STEM_MAX_BEND = 80; // degrees: skip merges that would kink the line
const STEM_CUT_FRACTION = 0.5; // merge over the first half of the stem

// Turn angle at b for the polyline a→b→c, in degrees.
const angleBetween = (a, b, c) => {
  const lat = ((b[1] + a[1] + c[1]) / 3) * (Math.PI / 180);
  const x1 = (b[0] - a[0]) * Math.cos(lat);
  const y1 = b[1] - a[1];
  const x2 = (c[0] - b[0]) * Math.cos(lat);
  const y2 = c[1] - b[1];
  const cos = (x1 * x2 + y1 * y2) / (Math.hypot(x1, y1) * Math.hypot(x2, y2));
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
};

const mergeForkStems = (features) => {
  const keyOf = (point) => `${point[0].toFixed(9)},${point[1].toFixed(9)}`;
  const vertices = new Map();
  features.forEach((feature, index) => {
    feature.geometry.coordinates.forEach((point, position) => {
      const key = keyOf(point);
      let list = vertices.get(key);
      if (!list) vertices.set(key, (list = []));
      list.push({ index, position });
    });
  });

  const splits = features.map(() => new Map());

  const addSplit = (index, position, neighbour, point) => {
    const key = `${Math.min(position, neighbour)},${Math.max(position, neighbour)}`;
    // One inserted point per segment: a segment can be paired with several
    // neighbours, and stacking their points would zigzag the line.
    splits[index].set(key, point);
  };

  vertices.forEach((list) => {
    if (list.length < 2) return;
    // Group the segments leaving this vertex by their exact next vertex, so
    // the many services that share one road collapse into a single group.
    for (const direction of [1, -1]) {
      const groups = new Map();
      for (const item of list) {
        const coordinates = features[item.index].geometry.coordinates;
        const neighbour = item.position + direction;
        if (neighbour < 0 || neighbour >= coordinates.length) continue;
        const point = coordinates[item.position];
        const next = coordinates[neighbour];
        const length = metresBetween(point, next);
        if (length < STEM_SEGMENT_MIN) continue;
        const nextKey = keyOf(next);
        let group = groups.get(nextKey);
        if (!group) {
          const dx = next[0] - point[0];
          const dy = next[1] - point[1];
          const size = Math.hypot(dx, dy);
          group = {
            point,
            next,
            dx: dx / size,
            dy: dy / size,
            length,
            items: [],
            indices: new Set(),
          };
          groups.set(nextKey, group);
        }
        group.items.push({ index: item.index, position: item.position, neighbour });
        group.indices.add(item.index);
      }

      const entries = [...groups.values()];
      for (let a = 0; a < entries.length; a += 1) {
        for (let b = a + 1; b < entries.length; b += 1) {
          const first = entries[a];
          const second = entries[b];
          // A route that doubles back through the vertex supplies both
          // segments; merging them would delete its own turn.
          let overlaps = false;
          for (const index of first.indices) {
            if (second.indices.has(index)) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;
          const dot = first.dx * second.dx + first.dy * second.dy;
          if (dot < STEM_MAX_COS) continue;
          const spread = Math.hypot(first.dx - second.dx, first.dy - second.dy);
          if (spread < 1e-6) continue;
          const limit = Math.min(first.length, second.length) * 0.9;
          const cut = Math.min(STEM_DIVERGENCE / spread, limit);
          if (cut < STEM_MIN_LENGTH) continue;
          // The shared point sits part-way along each line; beyond it the two
          // lines keep their own vertices and split as the roads diverge.
          const along = (group, metres) => {
            const t = Math.min(1, metres / group.length);
            return [
              group.point[0] + (group.next[0] - group.point[0]) * t,
              group.point[1] + (group.next[1] - group.point[1]) * t,
            ];
          };
          const firstCut = along(first, cut);
          const secondCut = along(second, cut);
          const midpoint = [
            (firstCut[0] + secondCut[0]) / 2,
            (firstCut[1] + secondCut[1]) / 2,
          ];
          // Inserting the shared point bends each line towards the middle of
          // the pair. Where the cut lands near the next vertex that bend is
          // sharp enough to read as a kink, so leave those pairs alone: the
          // merge is only worth it when it is a gentle convergence.
          const bends = (group) =>
            angleBetween(group.point, midpoint, group.next) <= STEM_MAX_BEND;
          if (!bends(first) || !bends(second)) continue;
          // Merge only the first half: at the divergence point itself the
          // sideways shift is large enough to kink a short segment.
          const sharedMetres = cut * STEM_CUT_FRACTION;
          const firstShared = along(first, sharedMetres);
          const secondShared = along(second, sharedMetres);
          const shared = [
            (firstShared[0] + secondShared[0]) / 2,
            (firstShared[1] + secondShared[1]) / 2,
          ];
          for (const item of first.items) {
            addSplit(
              item.index,
              item.position,
              item.neighbour,
              shared.slice(),
            );
          }
          for (const item of second.items) {
            addSplit(
              item.index,
              item.position,
              item.neighbour,
              shared.slice(),
            );
          }
        }
      }
    }
  });

  return features.map((feature, index) => {
    const forFeature = splits[index];
    if (!forFeature.size) return feature;
    const coordinates = feature.geometry.coordinates;
    const result = [];
    for (let i = 0; i < coordinates.length - 1; i += 1) {
      result.push(coordinates[i]);
      const split = forFeature.get(`${i},${i + 1}`);
      if (split) result.push(split);
    }
    result.push(coordinates[coordinates.length - 1]);
    return {
      ...feature,
      geometry: { type: 'LineString', coordinates: result },
    };
  });
};

// Keep the first path whole. A second path that is not the return trip (a
// one-way loop or a branch) is trimmed to the parts that run away from it.
//
// Bus routes in Singapore often use dual carriageways: the two directions
// are 10-40 m apart, not a few metres. A tolerance that only catches points
// sitting on the first direction therefore keeps the whole return trip, and
// the viewer sees two lanes for one service that cross and overlap wherever
// a busy bundle fans out. Measure the distance to the first direction as a
// whole (its segments, not only its vertices, which can be 100 m apart) and
// use a tolerance wide enough for a divided road.
const DIRECTION_TOLERANCE = 30 / 111320; // about 30 m, in degrees
// A short gap between two stretches that run together is not a separate
// branch: keeping it leaves a stub that starts and ends in the middle of a
// road. Only keep a detached run when it is long enough to be a real detour.
const MIN_DIRECTION_RUN = 60 / 111320; // about 60 m, in degrees
// A detached run that never gets further than this from the first direction is
// the other carriageway of the same road, not a separate branch. Keeping it
// draws a short second lane beside the bundle that stops in the middle of the
// road, which reads as a lane that is missing.
const MIN_RUN_CLEARANCE = 45 / 111320; // about 45 m, in degrees

const splitAwayFrom = (coordinates, reference) => {
  const cell = DIRECTION_TOLERANCE * 4;
  const grid = new Map();
  const cellKey = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;

  // Index whole segments of the first direction, spread over every cell they
  // cross. Indexing only vertices makes a sparse reference miss the line that
  // runs right beside it between two vertices.
  for (let i = 0; i < reference.length - 1; i += 1) {
    const a = reference[i];
    const b = reference[i + 1];
    const steps = Math.max(
      1,
      Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.5)),
    );
    const seen = new Set();
    for (let s = 0; s <= steps; s += 1) {
      const key = cellKey(
        a[0] + ((b[0] - a[0]) * s) / steps,
        a[1] + ((b[1] - a[1]) * s) / steps,
      );
      if (seen.has(key)) continue;
      seen.add(key);
      const bucket = grid.get(key);
      if (bucket) bucket.push([a, b]);
      else grid.set(key, [[a, b]]);
    }
  }

  // How far a point is from the reference line. A stretch that only crosses
  // the tolerance because two carriageways drift apart for a moment is not a
  // separate branch; drawing it leaves a stub that starts and ends in the
  // middle of a road, inside the bundle. So a run also has to clear the
  // reference by a real margin to be kept.
  const clearanceOf = ([x, y]) => {
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    let nearest = Infinity;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = grid.get(`${gx + dx},${gy + dy}`);
        if (!bucket) continue;
        for (const [a, b] of bucket) {
          const distance = distanceToSegment(x, y, a[0], a[1], b[0], b[1]);
          if (distance < nearest) nearest = distance;
        }
      }
    }
    return nearest;
  };

  const lengthOf = (points) => {
    let length = 0;
    for (let i = 1; i < points.length; i += 1) {
      length += Math.hypot(
        points[i][0] - points[i - 1][0],
        points[i][1] - points[i - 1][1],
      );
    }
    return length;
  };

  const runs = [];
  let run = [];
  let peak = 0;
  let startIndex = 0;
  const flush = (endIndex) => {
    if (
      run.length > 1 &&
      lengthOf(run) >= MIN_DIRECTION_RUN &&
      peak >= MIN_RUN_CLEARANCE
    ) {
      // Keep the point on each side that lies in the shared corridor. The
      // clearance can jump on a long segment, so without these points a run
      // starts and ends far from the reference and `mergeInto` cannot reach
      // it. The run then hangs in the middle of the road.
      const points = run.slice();
      const first = startIndex > 0 ? startIndex - 1 : startIndex;
      if (first < startIndex) points.unshift(coordinates[first]);
      if (endIndex < coordinates.length) points.push(coordinates[endIndex]);
      runs.push({ points, startIndex: first, endIndex });
    }
    run = [];
    peak = 0;
  };
  for (let i = 0; i < coordinates.length; i += 1) {
    const point = coordinates[i];
    const clearance = clearanceOf(point);
    if (clearance <= DIRECTION_TOLERANCE) {
      flush(i);
    } else {
      if (!run.length) startIndex = i;
      run.push(point);
      if (clearance > peak) peak = clearance;
    }
  }
  flush(coordinates.length);
  return runs;
};

// A run cut out of a longer path stops where it enters the corridor the two
// directions share, which on the ground is the width of a divided road (tens of
// metres) and on screen at street zoom is a gap wide enough to read as a lane
// that is missing. Extend the cut end to the nearest point on the first
// direction so the lane visibly merges into the bundle instead of stopping in
// the middle of the road. Only a real end of the path is left hanging, and that
// is a terminal where a bus actually turns around.
const closestPointOnLine = (point, line) => {
  let best = null;
  let bestDistance = Infinity;
  for (let i = 0; i < line.length - 1; i += 1) {
    const a = line[i];
    const b = line[i + 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared
      ? Math.max(
          0,
          Math.min(
            1,
            ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared,
          ),
        )
      : 0;
    const x = a[0] + dx * t;
    const y = a[1] + dy * t;
    const distance = Math.hypot(point[0] - x, point[1] - y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = [x, y];
    }
  }
  return bestDistance <= DIRECTION_TOLERANCE ? best : null;
};

const MERGE_MIN_LENGTH = 1 / 111320; // 1 m: ignore a connector shorter than this

const mergeInto = (points, reference, startIndex, endIndex, total) => {
  const merged = [];
  if (startIndex > 0) {
    const start = closestPointOnLine(points[0], reference);
    if (
      start &&
      Math.hypot(start[0] - points[0][0], start[1] - points[0][1]) >
        MERGE_MIN_LENGTH
    ) {
      merged.push(start);
    }
  }
  merged.push(...points);
  if (endIndex < total) {
    const end = closestPointOnLine(points[points.length - 1], reference);
    if (
      end &&
      Math.hypot(
        end[0] - points[points.length - 1][0],
        end[1] - points[points.length - 1][1],
      ) > MERGE_MIN_LENGTH
    ) {
      merged.push(end);
    }
  }
  return merged;
};

// One feature per path of a service, carrying that path's index. The paths are
// trimmed later, once the view is known: in the services view every direction
// is kept, but a stop view must draw only the direction that calls there, and
// the trimming tries each kept path against the first kept one, not against a
// direction that is not on screen.
const buildFeatures = (serviceList, routes) => {
  const features = [];
  for (const service of serviceList) {
    const paths = routes[service.number] || [];
    paths.forEach((codes, pathIndex) => {
      const coordinates = decodePath(codes);
      if (coordinates.length < 2) return;
      features.push({
        type: 'Feature',
        properties: {
          route: service.number,
          name: service.name,
          color: service.color,
          pathIndex,
        },
        geometry: { type: 'LineString', coordinates },
      });
    });
  }
  return features;
};

// Every path of a service is kept, but each one after the first is trimmed to
// the stretches that run away from the first: the parts that retrace it are
// dropped. A return trip mostly retraces its outbound, so this keeps one lane
// per service on the roads both directions share, and still draws the parts of
// the return that go somewhere else. Measured on the live data, dropping
// return trips outright throws away 4,084 km of line, but only 862 km of that
// is road the outbound does not already cover; keeping the distinct stretches
// recovers about 636 km of it.
//
// The first feature of a route in the input is the reference, so the caller can
// choose which direction a service is drawn around: the whole network keeps
// path 0 (they arrive in that order), and the stop view puts the direction
// that calls at the selected stop first.
const trimPaths = (features) => {
  const byRoute = new Map();
  for (const feature of features) {
    const route = feature.properties.route;
    const list = byRoute.get(route);
    if (list) list.push(feature);
    else byRoute.set(route, [feature]);
  }

  const trimmed = [];
  for (const list of byRoute.values()) {
    if (list.length === 1) {
      trimmed.push(list[0]);
      continue;
    }
    const [first, ...rest] = list;
    trimmed.push(first);
    const reference = first.geometry.coordinates;
    for (const feature of rest) {
      const coordinates = feature.geometry.coordinates;
      const runs = splitAwayFrom(coordinates, reference);
      for (const run of runs) {
        trimmed.push({
          type: 'Feature',
          properties: feature.properties,
          geometry: {
            type: 'LineString',
            coordinates: mergeInto(
              run.points,
              reference,
              run.startIndex,
              run.endIndex,
              coordinates.length,
            ),
          },
        });
      }
    }
  }
  return trimmed;
};

export const preprocessFeatures = (
  features,
  { skeleton = true } = {},
) => {
  const conflated = clusterVertices(conflateGeometry(features));
  const skeletonized = skeleton
    ? skeletonizeCorridors(conflated)
    : { features: conflated, runs: 0, metres: 0 };
  return {
    features: collapseSpikes(mergeForkStems(skeletonized.features)),
    skeleton: {
      runs: skeletonized.runs,
      metres: skeletonized.metres,
    },
  };
};

export {
  sizes,
  metresBetween,
  buildFeatures,
  trimPaths,
  conflateGeometry,
  clusterVertices,
  skeletonizeCorridors,
  collapseSpikes,
  mergeForkStems,
};
