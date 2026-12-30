import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLineGraph,
  layoutAtZoom,
  orderLanes,
  stabilizeLanes,
} from '../lanes/vendor/maplibre-gl-lanes/lib/maplibre-gl-lanes.js';
import { preprocessFeatures, trimPaths } from '../lanes/preprocess.mjs';

const SPACING = 10;
const STYLE = () => ({ spacing: SPACING, width: 6, casingWidth: 1 });
const ZOOM = 18;

const pointsOf = (path) => {
  const points = [];
  for (let i = 0; i < path.coords.length; i += 2) {
    points.push([path.coords[i], path.coords[i + 1]]);
  }
  return points;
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

const distanceToPolyline = (point, points) => {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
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
    const distance = Math.hypot(
      point[0] - a[0] - t * dx,
      point[1] - a[1] - t * dy,
    );
    if (distance < best) best = distance;
  }
  return best;
};

const maxTurnDegrees = (points) => {
  let maxTurn = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const ax = points[i][0] - points[i - 1][0];
    const ay = points[i][1] - points[i - 1][1];
    const bx = points[i + 1][0] - points[i][0];
    const by = points[i + 1][1] - points[i][1];
    const a = Math.hypot(ax, ay);
    const b = Math.hypot(bx, by);
    if (a < 1e-9 || b < 1e-9) continue;
    const turn =
      (Math.acos(
        Math.max(-1, Math.min(1, (ax * bx + ay * by) / (a * b))),
      ) *
        180) /
      Math.PI;
    if (turn > maxTurn) maxTurn = turn;
  }
  return maxTurn;
};

const hasDuplicateVertices = (points) => {
  for (let i = 1; i < points.length; i += 1) {
    if (
      Math.hypot(
        points[i][0] - points[i - 1][0],
        points[i][1] - points[i - 1][1],
      ) < 1e-3
    ) {
      return true;
    }
  }
  return false;
};

const selfIntersects = (points) => {
  const orient = (a, b, c) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < points.length - 1; i += 1) {
    for (let j = i + 2; j < points.length - 1; j += 1) {
      if (i === 0 && j === points.length - 2) continue;
      const a = points[i];
      const b = points[i + 1];
      const c = points[j];
      const d = points[j + 1];
      if (
        orient(a, b, c) * orient(a, b, d) < 0 &&
        orient(c, d, a) * orient(c, d, b) < 0
      ) {
        return true;
      }
    }
  }
  return false;
};

// A shared 90-degree bend: east, then north.
const BEND = [
  [103.8, 1.3],
  [103.8008, 1.3],
  [103.802, 1.3],
  [103.802, 1.3012],
];

const bentGraph = (count) => {
  const features = Array.from({ length: count }, (_, index) => ({
    type: 'Feature',
    properties: {
      route: String(index + 1),
      name: 'test',
      color: '#e4572e',
    },
    geometry: { type: 'LineString', coordinates: BEND },
  }));
  const graph = buildLineGraph(features);
  orderLanes(graph);
  return graph;
};

const bentLanes = (count) => {
  const graph = bentGraph(count);
  const layout = layoutAtZoom(graph, ZOOM, STYLE);
  const paths = layout.paths
    .filter((path) => path.kind === 'lane')
    .map((path) => ({ route: path.route, points: pointsOf(path) }));
  // Layout order is draw order, not lateral order; the first east-bound
  // coordinate's y sorts the lanes from one side of the bundle to the other.
  paths.sort((a, b) => a.points[0][1] - b.points[0][1]);
  return { graph, layout, paths };
};

test('lane spacing stays exact through a shared circular bend', () => {
  for (const count of [1, 3, 5, 8]) {
    const { paths } = bentLanes(count);
    assert.equal(paths.length, count);
    for (const path of paths) {
      assert.ok(path.points.length >= 4, 'bend has a rounded arc, not one corner');
      assert.ok(!hasDuplicateVertices(path.points), 'no zero-length vertices');
      assert.ok(!selfIntersects(path.points), 'bend does not cross itself');
      assert.ok(
        maxTurnDegrees(path.points) <= 20,
        `bend samples stay smooth (${maxTurnDegrees(path.points).toFixed(1)} deg)`,
      );
    }
    for (let i = 0; i < paths.length - 1; i += 1) {
      const inner = paths[i].points;
      const outer = paths[i + 1].points;
      for (const point of inner.slice(1, -1)) {
        const gap = distanceToPolyline(point, outer);
        assert.ok(
          Math.abs(gap - SPACING) < 0.5,
          `adjacent lanes stay ${SPACING} px apart, got ${gap.toFixed(2)}`,
        );
      }
      for (const point of outer.slice(1, -1)) {
        const gap = distanceToPolyline(point, inner);
        assert.ok(
          Math.abs(gap - SPACING) < 0.5,
          `adjacent lanes stay ${SPACING} px apart, got ${gap.toFixed(2)}`,
        );
      }
    }
  }
});

test('the bend minimum radius grows with the bundle width', () => {
  // cornerRadius = max(1.5 * spacing, widestOffset + 2 * spacing), and the
  // shortest path through a 90-degree arc of radius R loses
  // (2 - PI / 2) * R against the sharp legs. Odd bundles put the middle lane
  // on the centerline (offset 0), so only the bundle radius changes it.
  const lengths = [1, 3, 5].map((count) => {
    const { paths } = bentLanes(count);
    return lengthOf(paths[Math.floor(count / 2)].points);
  });
  const perTwoLanes = (2 - Math.PI / 2) * SPACING;
  assert.ok(
    Math.abs((lengths[0] - lengths[1]) - perTwoLanes) < 0.5,
    `3-lane bundle widens the bend by one radius (${(lengths[0] - lengths[1]).toFixed(2)})`,
  );
  assert.ok(
    Math.abs((lengths[1] - lengths[2]) - perTwoLanes) < 0.5,
    `5-lane bundle widens the bend by another radius (${(lengths[1] - lengths[2]).toFixed(2)})`,
  );
});

test('junction connectors stay smooth, simple and duplicate-free', () => {
  const west = [103.7985, 1.3];
  const centre = [103.8, 1.3];
  const north = [103.8005, 1.3012];
  const east = [103.802, 1.3];
  const graph = buildLineGraph([
    {
      type: 'Feature',
      properties: { route: 'A', name: 'a', color: '#e4572e' },
      geometry: { type: 'LineString', coordinates: [west, centre, north] },
    },
    {
      type: 'Feature',
      properties: { route: 'B', name: 'b', color: '#2e86ab' },
      geometry: { type: 'LineString', coordinates: [west, centre, east] },
    },
  ]);
  orderLanes(graph);
  const layout = layoutAtZoom(graph, ZOOM, STYLE);
  const connectors = layout.paths.filter((path) => path.kind === 'connector');
  assert.ok(connectors.length >= 2, 'the junction has connector curves');
  for (const connector of connectors) {
    const points = pointsOf(connector);
    assert.ok(points.length >= 4, 'short hooks still have a sampled curve');
    assert.ok(!hasDuplicateVertices(points), 'no repeated connector vertex');
    assert.ok(!selfIntersects(points), 'connector does not loop');
    assert.ok(
      maxTurnDegrees(points) <= 20,
      `connector turns smoothly (${maxTurnDegrees(points).toFixed(1)} deg)`,
    );
  }
});

test('a branch off a wide bundle clears the bundle offset without folding', () => {
  const west = [103.7985, 1.3];
  const centre = [103.8, 1.3];
  const north = [103.8005, 1.3012];
  const east = [103.802, 1.3];
  const feature = (route, coordinates) => ({
    type: 'Feature',
    properties: { route, name: route, color: '#333' },
    geometry: { type: 'LineString', coordinates },
  });
  const graph = buildLineGraph([
    feature('b', [west, centre, north]),
    ...Array.from({ length: 19 }, (_, i) =>
      feature(`r${i + 1}`, [west, centre, east]),
    ),
  ]);
  const shared = graph.edges.find((edge) => edge.routes.length === 20);
  const branch = graph.edges.find(
    (edge) => edge.routes.length === 1 && edge.routes[0] === 'b',
  );
  const straight = graph.edges.find((edge) => edge.routes.length === 19);
  shared.order = ['b', ...Array.from({ length: 19 }, (_, i) => `r${i + 1}`)];
  branch.order = ['b'];
  straight.order = Array.from({ length: 19 }, (_, i) => `r${i + 1}`);
  stabilizeLanes(graph, { maxDrift: 0 });
  const layout = layoutAtZoom(graph, ZOOM, STYLE);
  const sharedLane = layout.paths.find(
    (path) => path.route === 'b' && path.kind === 'lane' && path.edge === shared.id,
  );
  const branchLane = layout.paths.find(
    (path) => path.route === 'b' && path.kind === 'lane' && path.edge === branch.id,
  );
  const connectors = layout.paths.filter(
    (path) => path.route === 'b' && path.kind === 'connector' && path.node === shared.b,
  );
  assert.ok(connectors.length >= 1, 'the branch has a connector');
  const sharedPoints = pointsOf(sharedLane);
  const branchPoints = pointsOf(branchLane);
  const startsAtShared = connectors.find((path) => {
    const p = pointsOf(path);
    const end = sharedPoints[sharedPoints.length - 1];
    return Math.hypot(p[0][0] - end[0], p[0][1] - end[1]) < 1e-3;
  });
  const endsAtBranch = connectors.find((path) => {
    const p = pointsOf(path);
    const start = branchPoints[0];
    const end = p[p.length - 1];
    return Math.hypot(end[0] - start[0], end[1] - start[1]) < 1e-3;
  });
  assert.ok(startsAtShared, 'a connector starts at the shared lane cut');
  assert.ok(endsAtBranch, 'a connector ends at the branch lane cut');
  const leave = pointsOf(startsAtShared);
  const sharedDir = [
    sharedPoints[sharedPoints.length - 1][0] - sharedPoints[sharedPoints.length - 2][0],
    sharedPoints[sharedPoints.length - 1][1] - sharedPoints[sharedPoints.length - 2][1],
  ];
  const connDir = [leave[1][0] - leave[0][0], leave[1][1] - leave[0][1]];
  const arrival = pointsOf(endsAtBranch);
  const branchDir = [
    branchPoints[1][0] - branchPoints[0][0],
    branchPoints[1][1] - branchPoints[0][1],
  ];
  const arriveDir = [
    arrival[arrival.length - 1][0] - arrival[arrival.length - 2][0],
    arrival[arrival.length - 1][1] - arrival[arrival.length - 2][1],
  ];
  const dot = (a, b) =>
    (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b));
  assert.ok(dot(sharedDir, connDir) > 0.5, 'connector leaves along the shared lane');
  assert.ok(dot(branchDir, arriveDir) > 0.5, 'connector arrives along the branch lane');
  for (const connector of connectors) {
    const points = pointsOf(connector);
    assert.ok(!selfIntersects(points), 'branch connector does not fold back');
  }
});

test('forked bundles align lane-for-lane when the baseline may drift', () => {
  const centre = [103.85339, 1.28521];
  const west = [103.85335, 1.28545];
  const east = [103.85343, 1.28545];
  const south = [103.85339, 1.2838];
  const features = [
    ...Array.from({ length: 12 }, (_, index) => ({
      type: 'Feature',
      properties: {
        route: `w${index + 1}`,
        name: 'west',
        color: '#111',
      },
      geometry: {
        type: 'LineString',
        coordinates: [south, centre, west],
      },
    })),
    ...Array.from({ length: 10 }, (_, index) => ({
      type: 'Feature',
      properties: {
        route: `e${index + 1}`,
        name: 'east',
        color: '#222',
      },
      geometry: {
        type: 'LineString',
        coordinates: [south, centre, east],
      },
    })),
  ];
  const makeFork = () => {
    const graph = buildLineGraph(features);
    const westRoutes = Array.from({ length: 12 }, (_, i) => `w${i + 1}`);
    const eastRoutes = Array.from({ length: 10 }, (_, i) => `e${i + 1}`);
    graph.edges.find((edge) => edge.routes.length === 22).order = [
      ...westRoutes,
      ...eastRoutes,
    ];
    graph.edges.find((edge) => edge.routes.length === 12).order = [
      ...westRoutes,
    ];
    graph.edges.find((edge) => edge.routes.length === 10).order = [
      ...eastRoutes,
    ];
    return graph;
  };
  const residual = (graph) => {
    const position = (edge, route) =>
      (edge.order.length - 1) / 2 -
      edge.order.indexOf(route) +
      (edge.baseline ?? 0);
    let worst = 0;
    for (const node of graph.nodes) {
      for (const transition of node.transitions) {
        if (transition.from < 0 || transition.to < 0) continue;
        const portU = node.ports[transition.from];
        const portV = node.ports[transition.to];
        const edgeU = graph.edges[portU.edge];
        const edgeV = graph.edges[portV.edge];
        if (edgeU === edgeV) continue;
        const signU = portU.end === 'b' ? 1 : -1;
        const signV = portV.end === 'a' ? 1 : -1;
        worst = Math.max(
          worst,
          Math.abs(
            signU * position(edgeU, transition.route) -
              signV * position(edgeV, transition.route),
          ),
        );
      }
    }
    return worst;
  };

  const narrow = makeFork();
  stabilizeLanes(narrow, { maxDrift: 0.5 });
  assert.ok(
    residual(narrow) > 1,
    'a half-lane drift cannot line up a 12/10 split of a 22-lane trunk',
  );

  const wide = makeFork();
  stabilizeLanes(wide, { maxDrift: 6 });
  assert.ok(
    residual(wide) < 0.01,
    `all 22 routes keep their side through the fork (residual ${residual(wide)})`,
  );
  for (const edge of wide.edges) {
    assert.ok(Math.abs(edge.baseline) <= 6);
  }
});

test('shared preprocessing is deterministic and centres parallel corridors', () => {
  const offset = 10 / 111320; // 10 m apart, the divided-road gap
  const features = ['1', '2'].map((route, index) => ({
    type: 'Feature',
    properties: {
      route,
      name: route,
      color: '#333',
      pathIndex: 0,
    },
    geometry: {
      type: 'LineString',
      coordinates: [
        [103.8, 1.3 + (index ? offset : 0)],
        [103.804, 1.3 + (index ? offset : 0)],
      ],
    },
  }));
  const first = preprocessFeatures(features);
  const second = preprocessFeatures(features);
  assert.deepEqual(first, second, 'the pipeline is deterministic');
  assert.equal(first.features.length, 2);
  for (const feature of first.features) {
    for (const point of feature.geometry.coordinates) {
      assert.ok(Math.abs(point[1] - (1.3 + offset / 2)) < 1e-9);
    }
  }
  assert.deepEqual(
    first.features[0].geometry.coordinates,
    first.features[1].geometry.coordinates,
    'both services share one centred corridor line',
  );
  // Trimming a return path keeps the first direction whole.
  const outbound = first.features[0];
  const detour = {
    ...outbound,
    properties: { ...outbound.properties, pathIndex: 1 },
    geometry: {
      type: 'LineString',
      coordinates: [
        ...outbound.geometry.coordinates,
        [103.804, 1.302],
        [103.8, 1.302],
      ],
    },
  };
  const kept = trimPaths([outbound, detour]);
  assert.ok(kept.length >= 1);
  assert.equal(kept[0].properties.pathIndex, 0);
  for (const feature of kept) {
    assert.ok(feature.geometry.coordinates.length >= 2);
  }
});

test('ordering returns valid, deterministic permutations and greedyOnly works', () => {
  const makeGraph = () => {
    const a = [103.8, 1.3];
    const b = [103.801, 1.3];
    const c = [103.802, 1.3];
    const north = [103.801, 1.301];
    const south = [103.801, 1.299];
    return buildLineGraph([
      {
        type: 'Feature',
        properties: { route: '1', name: 'one', color: '#111' },
        geometry: { type: 'LineString', coordinates: [a, b, c] },
      },
      {
        type: 'Feature',
        properties: { route: '2', name: 'two', color: '#222' },
        geometry: { type: 'LineString', coordinates: [a, b, c] },
      },
      {
        type: 'Feature',
        properties: { route: '3', name: 'three', color: '#333' },
        geometry: { type: 'LineString', coordinates: [a, b, north] },
      },
      {
        type: 'Feature',
        properties: { route: '4', name: 'four', color: '#444' },
        geometry: { type: 'LineString', coordinates: [a, b, south] },
      },
      {
        type: 'Feature',
        properties: { route: '5', name: 'five', color: '#555' },
        geometry: { type: 'LineString', coordinates: [b, c] },
      },
    ]);
  };

  const checkOrders = (graph) => {
    for (const edge of graph.edges) {
      assert.equal(edge.order.length, edge.routes.length);
      assert.deepEqual([...edge.order].sort(), [...edge.routes].sort());
    }
  };

  const first = makeGraph();
  const cost = orderLanes(first);
  assert.ok(Number.isFinite(cost) && cost >= 0);
  checkOrders(first);

  const second = makeGraph();
  orderLanes(second);
  assert.deepEqual(
    first.edges.map((edge) => edge.order),
    second.edges.map((edge) => edge.order),
    'the solver is deterministic',
  );

  const greedy = makeGraph();
  const greedyCost = orderLanes(greedy, { greedyOnly: true });
  assert.ok(Number.isFinite(greedyCost) && greedyCost >= 0);
  checkOrders(greedy);
});
