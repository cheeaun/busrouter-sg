import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLineGraph,
  filterGraph,
  orderLanes,
} from '../lanes/vendor/maplibre-gl-lanes/lib/maplibre-gl-lanes.js';
import { packModel, unpackModel } from '../lanes/model.mjs';
import { trimPaths } from '../lanes/preprocess.mjs';
import { packGraph, unpackGraph } from '../lanes/topology.mjs';

const serviceList = [
  { number: '1', name: 'one', color: '#111111' },
  { number: '2', name: 'two', color: '#222222' },
  { number: '3', name: 'three', color: '#333333' },
];
const routeIndex = new Map(serviceList.map((s, i) => [s.number, i]));

const feature = (route, coordinates) => ({
  type: 'Feature',
  properties: { route, name: route, color: '#000' },
  geometry: { type: 'LineString', coordinates },
});

test('model metadata round-trips services, stops and stations', () => {
  const packed = packModel({
    serviceList,
    stopList: [
      {
        code: '01011',
        name: 'Alpha',
        lng: 103.8,
        lat: 1.3,
        services: new Set(['2', '1']),
      },
    ],
    serviceStops: [
      ['1', [['01011']]],
      ['2', [['01011']]],
    ],
    skeleton: { runs: 3, metres: 42.4 },
  });
  assert.equal(packed.stops[0].length, 4);
  assert.equal(packed.stations, undefined);
  const model = unpackModel(JSON.parse(JSON.stringify(packed)));
  assert.deepEqual(model.serviceList, serviceList);
  assert.equal(model.stopList.length, 1);
  assert.deepEqual([...model.stopList[0].services], ['1', '2']);
  assert.deepEqual([...model.stations[0].codes], ['01011']);
  assert.equal(model.stations[0].name, 'Alpha');
  assert.deepEqual(model.skeleton, { runs: 3, metres: 42 });
  assert.throws(() => unpackModel({ version: 99 }), /Unsupported lanes data/);
});

test('trimmed return runs connect back to their reference path', () => {
  const reference = [
    [103.8, 1.3],
    [103.81, 1.3],
    [103.82, 1.3],
    [103.83, 1.3],
  ];
  const detour = [
    [103.8, 1.3],
    [103.81, 1.3],
    [103.815, 1.305],
    [103.825, 1.305],
    [103.83, 1.3],
  ];
  const trimmed = trimPaths([feature('1', reference), feature('1', detour)]);
  assert.equal(trimmed.length, 2);
  const run = trimmed[1].geometry.coordinates;
  assert.deepEqual(run[0], reference[1]);
  assert.deepEqual(run[run.length - 1], reference[3]);
});

test('packed graph round-trips and filtering keeps the relative order', () => {
  const graph = buildLineGraph([
    feature('1', [
      [103.8, 1.3],
      [103.81, 1.3],
    ]),
    feature('2', [
      [103.8, 1.3],
      [103.81, 1.3],
    ]),
    feature('3', [
      [103.8, 1.3],
      [103.805, 1.301],
      [103.81, 1.301],
    ]),
  ]);
  orderLanes(graph, { exactComponents: 20000 });
  const packed = packGraph(graph, routeIndex);
  const unpacked = unpackGraph(packed, serviceList);
  assert.equal(unpacked.nodes.length, graph.nodes.length);
  assert.equal(unpacked.edges.length, graph.edges.length);
  for (let i = 0; i < graph.edges.length; i += 1) {
    assert.deepEqual(unpacked.edges[i].routes, graph.edges[i].routes);
    assert.deepEqual(unpacked.edges[i].order, graph.edges[i].order);
  }

  const filtered = filterGraph(unpacked, (route) => route !== '2');
  assert.ok(filtered.edges.length > 0);
  assert.ok(filtered.nodes.every((node, i) => node.id === i));
  for (const edge of filtered.edges) {
    assert.ok(!edge.routes.includes('2'));
    assert.equal(edge.order.length, edge.routes.length);
    const full = unpacked.edges.find(
      (candidate) =>
        candidate.coords.length === edge.coords.length &&
        candidate.coords.every(
          (value, i) => Math.abs(value - edge.coords[i]) < 1e-9,
        ),
    );
    assert.ok(full);
    assert.deepEqual(
      edge.order,
      full.order.filter((route) => route !== '2'),
    );
  }
});

test('exact component ordering never costs more than the heuristic', () => {
  const makeGraph = () =>
    buildLineGraph([
      feature('1', [
        [103.8, 1.3],
        [103.81, 1.3],
      ]),
      feature('2', [
        [103.8, 1.3],
        [103.81, 1.3],
      ]),
      feature('3', [
        [103.8, 1.3],
        [103.805, 1.301],
        [103.81, 1.301],
      ]),
      feature('4', [
        [103.8, 1.3],
        [103.805, 1.299],
        [103.81, 1.299],
      ]),
    ]);
  const heuristic = makeGraph();
  const heuristicCost = orderLanes(heuristic);
  const exact = makeGraph();
  const exactCost = orderLanes(exact, { exactComponents: 20000 });
  assert.ok(Number.isFinite(exactCost));
  assert.ok(exactCost <= heuristicCost + 1e-9);
  for (const edge of exact.edges) {
    assert.equal(edge.order.length, edge.routes.length);
    assert.deepEqual([...edge.order].sort(), [...edge.routes].sort());
  }
  const again = makeGraph();
  orderLanes(again, { exactComponents: 20000 });
  assert.deepEqual(
    exact.edges.map((edge) => edge.order),
    again.edges.map((edge) => edge.order),
  );
});
