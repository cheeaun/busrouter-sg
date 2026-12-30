import maplibregl from 'maplibre-gl';
import {
  LaneLayer,
  filterGraph,
  stabilizeLanes,
  warmWorkers,
} from './vendor/maplibre-gl-lanes/lib/maplibre-gl-lanes.js';
import { serviceColor } from '../assets/utils/serviceColor';
import { sizes } from './sizes.mjs';
import { unpackModel } from './model.mjs';
import { unpackGraph } from './topology.mjs';
import lanesDataPath from './data/lanes.json';
import untrimmedGraphPath from './data/untrimmed.bin.json';
import trimmedGraphPath from './data/trimmed.bin.json';

// How overlapping lanes mix where routes cross. MapLibre 6's
// `line-layer-blend` modes are recreated inside the custom lane layer, since
// a custom layer owns its GL state. `normal` gives the flat Transit-map look,
// `darken` and `multiply` fold crossings toward the darker colour, while
// `lighten`, `screen` and `plus-lighter` keep the brighter one. The choice
// sticks in localStorage and can be shared in the hash, after the camera:
// #stops/03129@103.85,1.27,17?blend=multiply. Normal is the default and is
// left out of the link.
const BLEND_KEY = 'lanes-blend-v3';
// Lanes normally sit centred on their edge, so a bundle that splits keeps its
// branches centred on the shared node and they overlap in the fork. Let the
// per-edge baseline move far enough to keep a route on the side it arrived
// from (a 22-lane trunk cut into 12 and 10 needs 5 and 6 lanes).
const LANE_DRIFT_LANES = 6;
const BLENDS = [
  'normal',
  'lighten',
  'darken',
  'multiply',
  'screen',
  'plus-lighter',
];
// The lane view lives in the hash, so its options do too:
// #stops/03129@103.85,1.27,17?blend=screen. `?blend=` in the search is still
// read for older shared links.
const storage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Blocked cookies or private mode: the page still works without saving.
    }
  },
};
const hashQuery = () => {
  const raw = (window.location.hash || '').replace(/^#/, '');
  const at = raw.indexOf('?');
  return new URLSearchParams(at < 0 ? '' : raw.slice(at + 1));
};
const readBlend = () => {
  const query = hashQuery().get('blend');
  const legacy = new URLSearchParams(window.location.search).get('blend');
  const hasView = /^#(stops|services)(?:\/|$)/.test(window.location.hash || '');
  const saved = storage.get(BLEND_KEY);
  // A view link is self-contained: no blend means Normal. A bare /lanes/
  // still honours the last choice saved on this device.
  const value = query || legacy || (hasView ? null : saved) || 'normal';
  return BLENDS.includes(value) ? value : 'normal';
};
let blend = readBlend();
// Debug escape hatch: `?trim=0` draws every path whole (the untrimmed graph)
// so a lane problem can be compared against the untrimmed source geometry.
const TRIM_ENABLED =
  new URLSearchParams(window.location.search).get('trim') !== '0';
const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const DEFAULT_VISIBLE_COUNT = 10;
// The graphs are binary data with a .bin.json name. Netlify compresses JSON
// assets with Brotli or gzip; .bin can be served as application/octet-stream
// without compression. The page reads them with arrayBuffer().
const GRAPH_PATHS = {
  untrimmed: untrimmedGraphPath,
  trimmed: trimmedGraphPath,
};
const fetchJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
};
const fetchBinary = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.arrayBuffer();
};
const prefersReducedMotion = window.matchMedia(
  '(prefers-reduced-motion: reduce)',
);

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');




const map = new maplibregl.Map({
  container: 'map',
  style: STYLE_URL,
  center: [103.85, 1.35],
  zoom: 11.5,
  minZoom: 10,
  // OpenFreeMap's Positron tiles go to z14 and MapLibre overzooms them from
  // there, so the basemap stays sharp. The lanes have no such limit, but the
  // basemap's symbol code throws a collision error at z24, and at z23 a
  // single road already fills the viewport, so that is the ceiling.
  maxZoom: 23,
  attributionControl: { compact: true },
});

map.addControl(
  new maplibregl.NavigationControl({ showCompass: false }),
  'bottom-right',
);

window._map = map;

// Wait for the style, not for every tile. The map does not finish loading
// its tiles in a hidden tab, and the lanes do not need the tiles.
const mapReady = new Promise((resolve) => {
  if (map.getStyle()) {
    resolve();
    return;
  }
  map.once('style.load', resolve);
});

const panel = document.getElementById('panel');
const collapseButton = document.getElementById('collapse');
const showAllButton = document.getElementById('show-all');
const hideAllButton = document.getElementById('hide-all');
const countElement = document.getElementById('count');
const blendSelect = document.getElementById('blend');
const listElement = document.getElementById('services');
const stopsListElement = document.getElementById('stops');
const tabStopsButton = document.getElementById('tab-stops');
const tabServicesButton = document.getElementById('tab-services');
const loadingElement = document.getElementById('loading');
const loadingTitleElement = loadingElement.querySelector('.loading-title');
const loadingStatusElement = loadingElement.querySelector('.loading-status');
const tooltipElement = document.getElementById('lane-tooltip');

let layer = null;
let graphs = { untrimmed: null, trimmed: null };
let serviceList = [];
let totalServices = 0;
// Until the first view is applied there is nothing worth writing to the URL.
let hashReady = false;
const graphRequests = new Map();

// Load a graph the first time its view needs it. Stops uses the untrimmed
// graph and Services uses the trimmed one, so a visitor who only opens one
// view downloads only that graph.
const loadGraph = (name) => {
  if (graphs[name]) return Promise.resolve(graphs[name]);
  if (!graphRequests.has(name)) {
    const request = fetchBinary(GRAPH_PATHS[name])
      .then((packed) => {
        graphs[name] = unpackGraph(packed, serviceList);
        window._lanesGraphs = graphs;
        return graphs[name];
      })
      .finally(() => graphRequests.delete(name));
    graphRequests.set(name, request);
  }
  return graphRequests.get(name);
};

// The overlap control lives in the panel footer. It can change before the
// lane layer exists (during the first fetch), so it only sets the variable
// then; the layer is built with that value. A blend from a shared link is
// applied without saving it, so it does not replace the device's own choice.
const applyBlend = (value, { persist = true } = {}) => {
  const next = BLENDS.includes(value) ? value : 'normal';
  if (next === blend) {
    blendSelect.value = next;
    return;
  }
  blend = next;
  blendSelect.value = next;
  if (persist) storage.set(BLEND_KEY, next);
  layer?.setBlend(next);
};

blendSelect.value = blend;
blendSelect.addEventListener('change', () => {
  applyBlend(blendSelect.value);
  writeHash();
});

// A tooltip at the cursor, naming the lane or stop under it. It replaces the
// old behaviour of highlighting the service's row in the panel: the row is
// often scrolled out of sight, and on a dense map the thing you are pointing
// at is what you want named, in place.
let tooltipKey = null;

const hideTooltip = () => {
  tooltipKey = null;
  tooltipElement.hidden = true;
};

const showTooltip = (key, html, point) => {
  if (tooltipKey !== key) {
    tooltipElement.innerHTML = html;
    tooltipKey = key;
  }
  tooltipElement.hidden = false;
  // Keep it inside the viewport: flip to the other side of the cursor when
  // there is no room on the right or below.
  const rect = tooltipElement.getBoundingClientRect();
  const gap = 14;
  let left = point.x + gap;
  let top = point.y + gap;
  if (left + rect.width > window.innerWidth - 8) {
    left = point.x - gap - rect.width;
  }
  if (top + rect.height > window.innerHeight - 8) {
    top = point.y - gap - rect.height;
  }
  tooltipElement.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(
    8,
    top,
  )}px)`;
};

const setStatus = (text, title = 'Drawing bus lanes') => {
  loadingElement.hidden = !text;
  if (!text) return;
  loadingTitleElement.textContent = title;
  loadingStatusElement.textContent = text;
};

// The panel shows either the stops or the services. One stop at a time is
// drawn: the stop itself, and the lanes of every service that calls there.
let mode = 'stops';
let selectedStop = null;
let stopList = [];
let stopsByCode = new Map();

const LABELS_SOURCE = 'lanes-labels';
const LABELS_LAYER = 'lanes-labels';

// Only the Services view enforces this limit: it can show every service at
// once. The Stops view shows one stop's services (52 at UIC Bldg), so it
// keeps labels on and lets MapLibre drop the ones that collide.
const LABEL_SERVICE_LIMIT = 14;
let visibleServiceCount = 0;

// Stops are plain white circles with a dark outline, at the station's own
// coordinates. They follow the services on screen, never the lane layout, so
// they stay put while the lanes are re-laid out at each zoom.
const SHOW_STOPS = true;
const STOP_MIN_ZOOM = 11;

const STOPS_SOURCE = 'lanes-stops';
const STOPS_LAYER = 'lanes-stops-dot';
const WASH_LAYER = 'lanes-wash';
const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };

let stations = [];
// Service number -> {name, color}, for the lane tooltip.
const serviceInfo = new Map();
// Service number -> route stop sequences, used to order stop-view labels.
let serviceStops = new Map();
// For the selected stop: service -> set of path indexes that call there.
let selectedStopCalls = new Map();
let currentGraph = null;
// Visible service numbers from the last refresh, shared with move handlers.
let visibleServices = new Set();

const labelData = () => {
  if (
    !layer ||
    (mode === 'services' && visibleServiceCount > LABEL_SERVICE_LIMIT)
  ) {
    return { type: 'FeatureCollection', features: [] };
  }
  const features = layer
    .laneFeatures()
    .features.filter((f) => f.properties.kind === 'lane');
  // In the stop view, put the direction that calls at the selected stop
  // first, so its label wins the collision slot against the other direction.
  if (mode === 'stops' && selectedStop && selectedStopCalls.size && currentGraph) {
    const callsAtStop = (feature) => {
      const edge = currentGraph.edges[feature.properties.edge];
      const paths = edge?.paths?.get(feature.properties.route);
      if (!paths) return false;
      const calling = selectedStopCalls.get(feature.properties.route);
      return !!calling && paths.some((path) => calling.has(path));
    };
    features.sort((a, b) => Number(callsAtStop(b)) - Number(callsAtStop(a)));
  }
  return { type: 'FeatureCollection', features };
};

const refreshLabels = () => {
  const source = map.getSource(LABELS_SOURCE);
  if (!source || !layer) return;
  source.setData(labelData());
};

const clearLabels = () => {
  const source = map.getSource(LABELS_SOURCE);
  if (source) source.setData({ type: 'FeatureCollection', features: [] });
};

const stopColour = (route) =>
  serviceInfo.get(route)?.color || serviceColor(route, '');


// Stops are plain white circles with a black outline: one per station, at the
// station's own coordinates. The circle is never snapped onto a lane — the
// lanes are re-laid out at every zoom, so a route can sit in an outer lane one
// zoom and a central one the next, and snapping made circles hop hundreds of
// pixels and sometimes vanish. A station is drawn when one of its services is
// on screen; the stop view filters the paths to the ones that call there
// before it gets here, so it does not mark the direction it filtered out. The
// circle is drawn above the lanes (it is inserted before the labels, which are
// above the lane layer).
const refreshStops = () => {
  const source = map.getSource(STOPS_SOURCE);
  if (!source) return;

  const zoom = map.getZoom();
  // A station that drops out goes back to its true position rather than
  // staying at the last place it was drawn.
  if (mode === 'stops' && selectedStop) selectedStop.stationPosition = null;
  if (!stations.length) {
    source.setData(EMPTY_COLLECTION);
    refreshSelectedStop();
    return;
  }

  // The circle grows with the zoom, not with the lane pitch: a stop is a fixed
  // piece of the map, and at a busy stop the lanes are thin even when the view
  // is close.
  const circleRadius = Math.max(3, (zoom - 12) * 0.9);
  map.setPaintProperty(STOPS_LAYER, 'circle-radius', [
    'case',
    ['has', 'selected'],
    circleRadius * 1.6,
    circleRadius,
  ]);
  map.setPaintProperty(STOPS_LAYER, 'circle-stroke-width', [
    'case',
    ['has', 'selected'],
    Math.min(2.4, Math.max(1.3, circleRadius * 0.32)),
    Math.min(2.2, Math.max(1.2, circleRadius * 0.28)),
  ]);

  // Pad the viewport so a circle does not pop in only once its centre crosses
  // the edge.
  const bounds = map.getBounds();
  const padLng = (bounds.getEast() - bounds.getWest()) * 0.08;
  const padLat = (bounds.getNorth() - bounds.getSouth()) * 0.08;
  const west = bounds.getWest() - padLng;
  const east = bounds.getEast() + padLng;
  const south = bounds.getSouth() - padLat;
  const north = bounds.getNorth() + padLat;

  const features = [];
  stations.forEach((station) => {
    if (
      station.lng < west ||
      station.lng > east ||
      station.lat < south ||
      station.lat > north
    ) {
      return;
    }
    // Only a station with one of its services on screen is a stop on this map.
    let calling = false;
    for (const service of station.services) {
      if (visibleServices.has(service)) {
        calling = true;
        break;
      }
    }
    if (!calling) return;
    const selected =
      mode === 'stops' &&
      selectedStop &&
      station.codes.has(selectedStop.code);
    if (selected) selectedStop.stationPosition = [station.lng, station.lat];
    features.push({
      type: 'Feature',
      properties: selected
        ? { selected: true, name: station.name }
        : { name: station.name },
      geometry: {
        type: 'Point',
        coordinates: [station.lng, station.lat],
      },
    });
  });

  source.setData({ type: 'FeatureCollection', features });
  refreshSelectedStop();
};

const addStopLayers = () => {
  if (!SHOW_STOPS || map.getSource(STOPS_SOURCE)) return;
  map.addSource(STOPS_SOURCE, { type: 'geojson', data: EMPTY_COLLECTION });
  map.addLayer(
    {
      id: STOPS_LAYER,
      type: 'circle',
      source: STOPS_SOURCE,
      minzoom: STOP_MIN_ZOOM,
      paint: {
        'circle-radius': 2.5,
        'circle-color': '#ffffff',
        'circle-stroke-color': '#000000',
        'circle-stroke-width': 1,
      },
    },
    LABELS_LAYER,
  );
  refreshStops();
};

// A white veil over the basemap, so the streets do not compete with the lanes.
const addWash = () => {
  if (map.getLayer(WASH_LAYER)) return;
  map.addLayer(
    {
      id: WASH_LAYER,
      type: 'background',
      paint: { 'background-color': 'rgba(255, 255, 255, 0.18)' },
    },
    'lanes',
  );
};

const addLabels = () => {
  if (map.getSource(LABELS_SOURCE)) return;
  map.addSource(LABELS_SOURCE, { type: 'geojson', data: labelData() });
  map.addLayer({
    id: LABELS_LAYER,
    type: 'symbol',
    source: LABELS_SOURCE,
    layout: {
      'symbol-placement': 'line',
      'text-field': ['get', 'route'],
      'text-font': ['Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, 8, 16, 10.5],
      'text-letter-spacing': 0.03,
      'text-padding': 3,
      'text-max-angle': 25,
      'text-rotation-alignment': 'map',
      'text-keep-upright': true,
      'symbol-spacing': 320,
    },
    paint: {
      'text-color': '#1b2733',
      'text-halo-color': 'rgba(255, 255, 255, 0.96)',
      'text-halo-width': 2.2,
    },
  });
  map.on('moveend', () => {
    refreshStops();
    refreshLabels();
  });
  layer.setOnBuild(() => {
    refreshStops();
    if (!map.isMoving()) refreshLabels();
  });
  addSelectedStopLayers();
};

// The one stop on screen: its name, hung under the circle `refreshStops`
// places at the selected station's own coordinates. The circle itself is one
// of the stops layer, marked selected, so a selected stop is a bigger circle
// rather than a second marker beside it.
const SELECTED_STOP_SOURCE = 'lanes-selected-stop';
const SELECTED_STOP_LABEL_LAYER = 'lanes-selected-stop-label';

const selectedStopData = () => ({
  type: 'FeatureCollection',
  features:
    mode === 'stops' && selectedStop
      ? [
          {
            type: 'Feature',
            properties: {
              name: selectedStop.name,
              code: selectedStop.code,
            },
            geometry: {
              type: 'Point',
              coordinates: selectedStop.stationPosition || [
                selectedStop.lng,
                selectedStop.lat,
              ],
            },
          },
        ]
      : [],
});

const refreshSelectedStop = () => {
  const source = map.getSource(SELECTED_STOP_SOURCE);
  if (source) source.setData(selectedStopData());
};

const addSelectedStopLayers = () => {
  if (map.getSource(SELECTED_STOP_SOURCE)) return;
  map.addSource(SELECTED_STOP_SOURCE, {
    type: 'geojson',
    data: selectedStopData(),
  });
  map.addLayer({
    id: SELECTED_STOP_LABEL_LAYER,
    type: 'symbol',
    source: SELECTED_STOP_SOURCE,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-anchor': 'top',
      'text-offset': [0, 0.7],
      'text-allow-overlap': true,
    },
    paint: {
      'text-color': '#1f2933',
      'text-halo-color': 'rgba(255, 255, 255, 0.92)',
      'text-halo-width': 1.6,
    },
  });
};

const buildStopRows = () => {
  stopsListElement.innerHTML = stopList
    .map(
      (stop) => `
      <li data-code="${escapeHtml(stop.code)}">
        <button type="button" title="${escapeHtml(stop.name)} — ${
          stop.services.size
        } services">
          <span class="stop-name">${escapeHtml(stop.name)}</span>
          <span class="stop-code">${escapeHtml(stop.code)}</span>
          <span class="stop-services">${stop.services.size}</span>
        </button>
      </li>`,
    )
    .join('');
};

const markStopRow = (code, selected) => {
  const row = stopsListElement.querySelector(
    `li[data-code="${CSS.escape(code)}"]`,
  );
  if (!row) return;
  row.classList.toggle('selected', selected);
  const button = row.querySelector('button');
  if (!button) return;
  if (selected) button.setAttribute('aria-current', 'true');
  else button.removeAttribute('aria-current');
};

const selectStop = (
  stop,
  { focus = true, refresh = true, syncHash = true } = {},
) => {
  const previous = selectedStop;
  selectedStop = stop;
  selectedStopCalls = new Map();
  for (const [service, paths] of serviceStops) {
    const calling = new Set();
    paths.forEach((codes, pathIndex) => {
      if (codes.includes(stop.code)) calling.add(pathIndex);
    });
    if (calling.size) selectedStopCalls.set(service, calling);
  }
  if (previous && previous.code !== stop.code) {
    markStopRow(previous.code, false);
  }
  markStopRow(stop.code, true);
  stopsListElement
    .querySelector(`li[data-code="${CSS.escape(stop.code)}"]`)
    ?.scrollIntoView({ block: 'nearest' });
  if (focus) {
    map.easeTo({
      center: [stop.lng, stop.lat],
      zoom: Math.max(map.getZoom(), STOP_MIN_ZOOM + 1),
      duration: prefersReducedMotion.matches ? 0 : 700,
    });
  }
  if (syncHash) writeHash();
  if (refresh) requestRefresh();
};

// The page keeps its state in the hash so a view can be linked and reloaded:
// #stops/08031 shows one stop, #services/193,194,198 shows exactly those
// services, and a trailing @lng,lat,zoom pins the map, in the same
// [lng, lat] order MapLibre uses for its own `hash: true` centre:
//
//   #stops/08031@103.84957,1.27807,17
//   #services/10,11,12@103.84957,1.27807,17
//
// Five decimals is about a metre, which is enough to point at a junction;
// the zoom keeps two so the URL does not churn on every tiny float change.
// Writes go through replaceState, so the back button leaves the page instead
// of walking through every checkbox clicked or every pan.
const parseCamera = (text) => {
  const parts = text.split(',');
  if (parts.length !== 3) return null;
  const [lng, lat, zoom] = parts.map(Number);
  if (![lng, lat, zoom].every(Number.isFinite)) return null;
  if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
  if (zoom < 0 || zoom > 24) return null;
  return { lng, lat, zoom };
};

const parseHash = () => {
  let raw = (window.location.hash || '').replace(/^#/, '');
  const queryAt = raw.indexOf('?');
  const query = new URLSearchParams(
    queryAt < 0 ? '' : raw.slice(queryAt + 1),
  );
  if (queryAt >= 0) raw = raw.slice(0, queryAt);
  const at = raw.indexOf('@');
  const view = at < 0 ? raw : raw.slice(0, at);
  const camera = at < 0 ? null : parseCamera(raw.slice(at + 1));
  const [name, ...rest] = view.split('/');
  let value = rest.join('/');
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep a malformed escape as typed instead of failing the whole page.
  }
  const requestedBlend = query.get('blend');
  const hashBlend = BLENDS.includes(requestedBlend) ? requestedBlend : null;
  if (name === 'stops') {
    return { mode: 'stops', value, camera, blend: hashBlend };
  }
  if (name === 'services') {
    return { mode: 'services', value, camera, blend: hashBlend };
  }
  return { mode: null, value: '', camera, blend: hashBlend };
};

const formatCamera = () => {
  const { lng, lat } = map.getCenter();
  return `${lng.toFixed(5)},${lat.toFixed(5)},${map.getZoom().toFixed(2)}`;
};

// True while the camera is being set from the URL, so the moveend that
// follows jumps back into the hash instead of being written out again.
let applyingHash = false;

const applyCamera = (camera) => {
  if (!camera) return;
  applyingHash = true;
  map.jumpTo({
    center: [camera.lng, camera.lat],
    zoom: Math.min(Math.max(camera.zoom, map.getMinZoom()), map.getMaxZoom()),
  });
  applyingHash = false;
};

const getCheckedServices = () =>
  [...listElement.querySelectorAll('input[type="checkbox"]')]
    .filter((input) => input.checked)
    .map((input) => input.value);

const currentHash = () => {
  const camera = `@${formatCamera()}`;
  // Normal is the default, so it stays out of the link entirely.
  const options = blend === 'normal' ? '' : `?blend=${blend}`;
  if (mode === 'stops') {
    return `${
      selectedStop ? `#stops/${selectedStop.code}` : '#stops'
    }${camera}${options}`;
  }
  const services = getCheckedServices();
  return `${
    services.length ? `#services/${services.join(',')}` : '#services'
  }${camera}${options}`;
};

// The view part of the hash, without the camera, for telling a camera-only
// edit (pan/zoom or a hand-edited position) from a change of selection.
const currentViewValue = () => {
  if (mode === 'stops') return selectedStop ? selectedStop.code : '';
  return getCheckedServices().join(',');
};

const writeHash = () => {
  if (!hashReady) return;
  const next = currentHash();
  const url = new URL(window.location.href);
  // Options now live in the hash; drop the old search copy so a stale
  // `?blend=` cannot override a clean, Normal link.
  url.searchParams.delete('blend');
  const target = `${url.pathname}${url.search}${next}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (current === target) return;
  history.replaceState(null, '', target);
};

// Tick exactly the given services and leave the rest unticked. Numbers that
// are not in the list (a typo in a shared link) are ignored.
const setCheckedServices = (numbers) => {
  const wanted = new Set(numbers);
  listElement.querySelectorAll('input[type="checkbox"]').forEach((input) => {
    input.checked = wanted.has(input.value);
  });
};

const applyHash = ({ refresh = true, normalize = false } = {}) => {
  const parsed = parseHash();
  const { mode: hashMode, value, camera } = parsed;
  // A view link without `?blend` is Normal; the old search parameter is still
  // accepted for links shared before options moved into the hash.
  const requestedBlend =
    parsed.blend ??
    new URLSearchParams(window.location.search).get('blend') ??
    'normal';
  if (hashMode === 'stops') {
    const stop = stopsByCode.get(value);
    if (!stop) return false;
    applyBlend(requestedBlend, { persist: false });
    setMode('stops', { refresh: false, syncHash: false });
    // A pinned camera wins over the "fly to the stop" convenience; a bare
    // #stops/08031 link still eases over to it.
    selectStop(stop, {
      focus: !camera,
      refresh: false,
      syncHash: false,
    });
    applyCamera(camera);
    if (refresh) requestRefresh();
    return true;
  }
  if (hashMode === 'services') {
    const numbers = value
      .split(',')
      .map((number) => number.trim())
      .filter((number) => serviceInfo.has(number));
    applyBlend(requestedBlend, { persist: false });
    setMode('services', { refresh: false, syncHash: false });
    // A bare #services keeps the default selection rather than clearing it.
    if (numbers.length) setCheckedServices(numbers);
    applyCamera(camera);
    // Drop unknown numbers or extra spaces from the address bar.
    if (normalize && numbers.join(',') !== value) writeHash();
    if (refresh) requestRefresh();
    return true;
  }
  return false;
};

const setMode = (next, { refresh = true, syncHash = true } = {}) => {
  mode = next;
  const stops = mode === 'stops';
  tabStopsButton.setAttribute('aria-selected', String(stops));
  tabServicesButton.setAttribute('aria-selected', String(!stops));
  tabStopsButton.tabIndex = stops ? 0 : -1;
  tabServicesButton.tabIndex = stops ? -1 : 0;
  panel.classList.toggle('mode-stops', stops);
  stopsListElement.hidden = !stops;
  listElement.hidden = stops;
  refreshSelectedStop();
  if (syncHash) writeHash();
  if (refresh) requestRefresh();
};

const getVisibleServices = () => {
  if (mode === 'stops') {
    return new Set(selectedStop ? selectedStop.services : []);
  }
  return new Set(getCheckedServices());
};

const refresh = () => {
  const refreshStart = performance.now();
  hideTooltip();
  visibleServices = getVisibleServices();
  visibleServiceCount = visibleServices.size;
  const total = totalServices;
  countElement.textContent = `${visibleServiceCount}/${total}`;
  countElement.title =
    mode === 'stops'
      ? `${visibleServiceCount} services call at this stop`
      : `${visibleServiceCount} of ${total} services shown`;

  // The stop view draws every path of every service that calls there, whole.
  // The services view draws the trimmed graph, where each service's return
  // paths are cut back to the stretches that run away from its first path.
  const useTrimmed = mode === 'services' && TRIM_ENABLED;

  if (!visibleServiceCount) {
    currentGraph = null;
    if (layer) layer.setOpacity(0);
    map.getCanvas().style.cursor = '';
    clearLabels();
    refreshStops();
    refreshSelectedStop();
    setStatus('');
    window._lanesTimings = {
      filter: 0,
      stabilize: 0,
      graphNodes: 0,
      graphEdges: 0,
      graph: useTrimmed ? 'trimmed' : 'untrimmed',
      total: Math.round(performance.now() - refreshStart),
    };
    return;
  }

  const graphName = useTrimmed ? 'trimmed' : 'untrimmed';
  if (!graphs[graphName]) {
    setStatus('Loading lanes…');
    loadGraph(graphName)
      .then(() => requestRefresh())
      .catch((error) => {
        setStatus(
          `Could not load the lanes: ${error.message}`,
          'Something went wrong',
        );
      });
    return;
  }
  setStatus('Drawing lanes…');
  const source = graphs[graphName];
  const filterStart = performance.now();
  const graph = filterGraph(source, (route) => visibleServices.has(route));
  const filterDone = performance.now();
  const query = new URLSearchParams(location.search);
  const rawDrift = query.get('drift');
  const parsedDrift = rawDrift === null ? NaN : Number(rawDrift);
  const drift = Number.isFinite(parsedDrift) ? parsedDrift : LANE_DRIFT_LANES;
  stabilizeLanes(graph, { maxDrift: drift });
  const stabilizeDone = performance.now();
  currentGraph = graph;
  window._lanesGraph = graph;
  window._lanesTimings = {
    filter: Math.round(filterDone - filterStart),
    stabilize: Math.round(stabilizeDone - filterDone),
    graphNodes: graph.nodes.length,
    graphEdges: graph.edges.length,
    graph: useTrimmed ? 'trimmed' : 'untrimmed',
  };
  setStatus(
    `Drawing ${visibleServiceCount} service${
      visibleServiceCount === 1 ? '' : 's'
    }…`,
  );

  if (!layer) {
    layer = new LaneLayer({
      id: 'lanes',
      graph,
      sizes,
      casingColor: '#ffffff',
      blend,
      restBuild: true,
    });
    map.addLayer(layer);
    window._lanes = layer;
    window._lanesSizes = sizes;
    addWash();
    addLabels();
    addStopLayers();
    map.on('mousemove', (event) => {
      // The layer keeps its last graph on screen while hidden (Services tab,
      // nothing ticked), so do not let a hidden lane answer the pointer.
      if (!visibleServiceCount) {
        hideTooltip();
        map.getCanvas().style.cursor = '';
        return;
      }
      // A stop is a small target, so give the pointer a few pixels of slack
      // before falling back to the lane under it.
      const { x, y } = event.point;
      const stops = map.getLayer(STOPS_LAYER)
        ? map.queryRenderedFeatures(
            [
              [x - 4, y - 4],
              [x + 4, y + 4],
            ],
            { layers: [STOPS_LAYER] },
          )
        : [];
      const stop = stops.find((feature) => feature.properties.name);
      if (stop) {
        const name = stop.properties.name;
        showTooltip(
          `stop:${name}`,
          `<span class="tooltip-stop"></span><span class="tooltip-name tooltip-stop-name">${escapeHtml(
            name,
          )}</span>`,
          event.point,
        );
        map.getCanvas().style.cursor = 'pointer';
        return;
      }
      const hit = layer.queryLane(event.point, 6);
      if (hit) {
        const info = serviceInfo.get(hit.route);
        const name = info?.name || '';
        const color = info?.color || stopColour(hit.route);
        showTooltip(
          `lane:${hit.route}`,
          `<span class="tooltip-swatch" style="background-color: ${color}"></span>
           <span class="tooltip-number">${escapeHtml(hit.route)}</span>
           ${name ? `<span class="tooltip-name">${escapeHtml(name)}</span>` : ''}`,
          event.point,
        );
        map.getCanvas().style.cursor = 'pointer';
      } else {
        hideTooltip();
        map.getCanvas().style.cursor = '';
      }
    });
    map.on('mouseout', () => {
      hideTooltip();
      map.getCanvas().style.cursor = '';
    });
    // A pan or zoom moves the lanes out from under the pointer, so the name
    // in the tooltip would be stale.
    map.on('movestart', hideTooltip);
  } else {
    layer.setGraph(graph);
    layer.setOpacity(1);
    refreshLabels();
  }
  refreshSelectedStop();
  setStatus('');
  window._lanesTimings.total = Math.round(performance.now() - refreshStart);
};

const requestRefresh = () => {
  try {
    refresh();
  } catch (error) {
    setStatus(
      `Could not draw the lanes: ${error.message}`,
      'Something went wrong',
    );
  }
};

// Keep the URL's camera in step with the map, so the address bar is always a
// link to what is on screen. replaceState does not fire hashchange.
map.on('moveend', () => {
  if (hashReady && !applyingHash) writeHash();
});

const setAllCheckboxes = (checked) => {
  if (!hashReady || mode !== 'services') return;
  listElement.querySelectorAll('input[type="checkbox"]').forEach((input) => {
    input.checked = checked;
  });
  writeHash();
  requestRefresh();
};

const renderServiceList = (serviceList) => {
  listElement.innerHTML = serviceList
    .map(
      (service, index) => `
      <li>
        <label title="${escapeHtml(service.name)}">
          <input type="checkbox" value="${escapeHtml(service.number)}" ${
            index < DEFAULT_VISIBLE_COUNT ? 'checked' : ''
          } />
          <span class="swatch" style="background-color: ${service.color}"></span>
          <span class="number">${escapeHtml(service.number)}</span>
          <span class="name">${escapeHtml(service.name)}</span>
        </label>
      </li>`,
    )
    .join('');
};

let anchorIndex = null;

stopsListElement.addEventListener('click', (event) => {
  if (!hashReady) return;
  const row = event.target.closest('li');
  if (!row) return;
  const stop = stopsByCode.get(row.dataset.code);
  if (stop && stop !== selectedStop) selectStop(stop);
});

const tabButton = (element) => () => {
  if (!hashReady) return;
  if ((element === tabStopsButton) !== (mode === 'stops')) {
    setMode(element === tabStopsButton ? 'stops' : 'services');
  }
};

tabStopsButton.addEventListener('click', tabButton(tabStopsButton));
tabServicesButton.addEventListener('click', tabButton(tabServicesButton));
document.getElementById('tabs').addEventListener('keydown', (event) => {
  if (!hashReady) return;
  const { key } = event;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  event.preventDefault();
  let next;
  if (key === 'Home') next = 'stops';
  else if (key === 'End') next = 'services';
  else next = mode === 'stops' ? 'services' : 'stops';
  if (next !== mode) setMode(next);
  (next === 'stops' ? tabStopsButton : tabServicesButton).focus();
});

listElement.addEventListener('click', (event) => {
  if (!hashReady) return;
  const input = event.target;
  if (input.type !== 'checkbox') return;
  const inputs = [...listElement.querySelectorAll('input[type="checkbox"]')];
  const index = inputs.indexOf(input);
  if (index < 0) return;

  if (event.shiftKey && anchorIndex !== null) {
    const from = Math.min(anchorIndex, index);
    const to = Math.max(anchorIndex, index);
    for (let i = from; i <= to; i += 1) {
      inputs[i].checked = input.checked;
    }
  } else {
    anchorIndex = index;
  }

  writeHash();
  requestRefresh();
});

showAllButton.addEventListener('click', () => setAllCheckboxes(true));
hideAllButton.addEventListener('click', () => setAllCheckboxes(false));

// Editing the hash by hand, or following a link, re-applies the view. Writes
// go through replaceState, which does not fire this, so there is no loop.
window.addEventListener('hashchange', () => {
  if (!hashReady) return;
  const { mode: hashMode, value, camera, blend: hashBlend } = parseHash();
  // A position-only change (the browser restores a hash, or someone edits the
  // numbers) should move the camera without rebuilding the lane graph.
  if (hashMode === mode && value === currentViewValue()) {
    applyCamera(camera);
    applyBlend(
      hashBlend ??
        new URLSearchParams(window.location.search).get('blend') ??
        'normal',
      { persist: false },
    );
    return;
  }
  if (!applyHash({ normalize: true })) writeHash();
});

collapseButton.addEventListener('click', () => {
  const collapsed = panel.classList.toggle('collapsed');
  collapseButton.setAttribute('aria-expanded', String(!collapsed));
  collapseButton.title = collapsed ? 'Expand panel' : 'Collapse panel';
});

const init = async () => {
  warmWorkers();
  setStatus('Loading stops, services and lanes…', 'Loading bus services');
  // Fetch only the graph the opening view needs. The other graph loads when
  // its tab or a link first asks for it.
  const initial = parseHash();
  const initialGraph =
    initial.mode === 'services' && TRIM_ENABLED ? 'trimmed' : 'untrimmed';
  const [packedModel, packedGraph] = await Promise.all([
    fetchJson(lanesDataPath),
    fetchBinary(GRAPH_PATHS[initialGraph]),
  ]);
  const model = unpackModel(packedModel);
  serviceList = model.serviceList;
  serviceInfo.clear();
  serviceList.forEach((service) => {
    serviceInfo.set(service.number, service);
  });
  serviceStops = model.serviceStops;
  totalServices = serviceList.length;
  stations = SHOW_STOPS ? model.stations : [];
  window._lanesStations = stations;
  window._lanesSkeleton = model.skeleton;
  stopList = model.stopList;
  stopsByCode = new Map(stopList.map((stop) => [stop.code, stop]));
  renderServiceList(serviceList);
  buildStopRows();
  graphs = { untrimmed: null, trimmed: null };
  graphs[initialGraph] = unpackGraph(packedGraph, serviceList);
  window._lanesGraphs = graphs;
  window._lanesData = { serviceList, stopList, stations, serviceStops };

  await mapReady;

  // Start from whatever the URL asks for. A shared #stops/08031 or
  // #services/193,194,198 link opens straight onto that view; with no hash,
  // open on the busiest stop, as before.
  if (!applyHash({ refresh: false })) {
    if (stopList.length) {
      selectStop(stopList[0], {
        focus: false,
        refresh: false,
        syncHash: false,
      });
    } else {
      setMode('services', { refresh: false, syncHash: false });
    }
    // A URL that only pins a position (#stops@lng,lat,zoom) still keeps it.
    applyCamera(initial.camera);
  }

  hashReady = true;
  requestRefresh();
  writeHash();
};

init().catch((error) => {
  setStatus(
    `Could not load the bus services: ${error.message}`,
    'Something went wrong',
  );
});
