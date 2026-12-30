// Build the static data the lanes page loads. Run it when the live bus data
// changes:
//
//   node lanes/build-data.mjs
//
// It fetches stops, services and routes once, runs the expensive geometry
// pipeline (conflation, skeletonization, trimming, line-graph building) and
// orders each graph with the lane solver, then writes the model JSON and the
// two binary graphs under lanes/data/. Ordering the untrimmed graph takes a
// couple of minutes; the trimmed one is faster. The browser only filters these
// graphs to the visible services and stabilises them, so there is no ordering
// in the page.
//
// The graph files contain binary data but use the .bin.json extension. Netlify
// compresses application/json with Brotli or gzip, but it can serve .bin as
// application/octet-stream without compression. The page reads the files with
// arrayBuffer(), so the extension does not change the format.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildServiceList,
  buildServiceStops,
  buildStopList,
  buildStationsFromStopList,
  packModel,
} from './model.mjs';
import { buildFeatures, preprocessFeatures, trimPaths } from './preprocess.mjs';
import { packGraph } from './topology.mjs';
import {
  buildLineGraph,
  orderLanes,
} from './vendor/maplibre-gl-lanes/lib/maplibre-gl-lanes.js';

const DATA_ROOT = 'https://data.busrouter.sg/v1/';
const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
// Small components are cheap to solve by enumeration; the island-wide one is
// still solved by the local search. 20,000 orders covers every component that
// is not the main connected network (or a similarly large one).
const EXACT_COMPONENTS = 20000;
const GRAPH_EXT = '.bin.json';

const log = (...args) => console.log('[lanes-data]', ...args);

const fetchJson = async (name) => {
  const url = `${DATA_ROOT}${name}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }
  return response.json();
};

const writeJson = async (name, value) => {
  const target = path.join(DATA_DIR, name);
  const text = `${JSON.stringify(value)}\n`;
  await fs.writeFile(target, text);
  log(`wrote ${name} (${(text.length / 1024 / 1024).toFixed(2)} MB)`);
};

const writeBinary = async (name, buffer) => {
  const target = path.join(DATA_DIR, name);
  await fs.writeFile(target, Buffer.from(buffer));
  log(`wrote ${name} (${(buffer.byteLength / 1024 / 1024).toFixed(2)} MB)`);
};

const main = async () => {
  const started = performance.now();
  log('fetching stops, services and routes…');
  const [services, routes, stops] = await Promise.all([
    fetchJson('services.min.json'),
    fetchJson('routes.min.json'),
    fetchJson('stops.min.json'),
  ]);

  const serviceList = buildServiceList(services);
  const stopList = buildStopList(services, stops);
  const stationCount = buildStationsFromStopList(stopList).length;
  log(
    `${serviceList.length} services, ${stopList.length} stops, ${stationCount} stations`,
  );

  let t = performance.now();
  const processed = preprocessFeatures(buildFeatures(serviceList, routes), {
    skeleton: true,
  });
  log(
    `preprocessed ${processed.features.length} features in ${Math.round(performance.now() - t)} ms (skeleton ${processed.skeleton.runs} runs, ${Math.round(processed.skeleton.metres)} m)`,
  );

  t = performance.now();
  const trimmed = trimPaths(processed.features);
  log(
    `trimmed to ${trimmed.length} features in ${Math.round(performance.now() - t)} ms`,
  );

  const routeIndex = new Map(
    serviceList.map((service, index) => [service.number, index]),
  );
  const stats = {};
  for (const [name, features] of [
    ['untrimmed', processed.features],
    ['trimmed', trimmed],
  ]) {
    t = performance.now();
    const graph = buildLineGraph(features, {
      routeProperty: 'route',
      nameProperty: 'name',
      colorProperty: 'color',
      // The stop view uses the untrimmed graph and orders a calling
      // direction's labels first. The services view does not need path ids.
      ...(name === 'untrimmed' ? { pathProperty: 'pathIndex' } : {}),
    });
    const graphMs = Math.round(performance.now() - t);
    log(
      `${name}: ${graph.edges.length} edges, ${graph.nodes.length} nodes (built in ${graphMs} ms); ordering lanes…`,
    );
    t = performance.now();
    const cost = orderLanes(graph, { exactComponents: EXACT_COMPONENTS });
    const orderMs = Math.round(performance.now() - t);
    log(
      `${name}: ordered in ${(orderMs / 1000).toFixed(1)} s (cost ${cost.toFixed(2)})`,
    );
    await writeBinary(`${name}${GRAPH_EXT}`, packGraph(graph, routeIndex));
    stats[name] = {
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      cost: Number(cost.toFixed(3)),
    };
  }

  const model = packModel({
    serviceList,
    stopList,
    skeleton: processed.skeleton,
    serviceStops: buildServiceStops(services),
  });
  model.graphs = stats;
  await fs.mkdir(DATA_DIR, { recursive: true });
  await writeJson('lanes.json', model);
  log(`done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
};

await fs.mkdir(DATA_DIR, { recursive: true });
await main();
