// Build-time domain helpers for the lanes page, shared with the build script.
// The page loads the packed model from lanes/data/lanes.json. Stops, service
// stop sequences and service metadata are stored; stop service sets and
// stations are derived from them when the page unpacks the file.

import { sortServices } from '../assets/utils/bus.js';
import { serviceColor } from '../assets/utils/serviceColor.js';
import { metresBetween } from './geo.mjs';

export const MODEL_VERSION = 2;
export const STATION_MERGE_DISTANCE = 40; // metres

// Service metadata in panel order: sorted by service number and with the
// vivid OKLCH colours the lanes use. The page renders these directly.
export const buildServiceList = (services) =>
  Object.keys(services)
    .sort(sortServices)
    .map((number) => ({
      number,
      name: services[number].name || '',
      color: serviceColor(number, services[number].name || '', {
        vivid: true,
      }),
    }));

// One entry per stop that some service calls at, busiest first, so the panel
// opens on the busiest interchange instead of a pole with one service.
export const buildStopList = (services, stops) => {
  const stopServices = new Map();
  Object.entries(services).forEach(([number, service]) => {
    (service.routes || []).forEach((route) => {
      route.forEach((code) => {
        if (!stops[code]) return;
        let set = stopServices.get(code);
        if (!set) {
          set = new Set();
          stopServices.set(code, set);
        }
        set.add(number);
      });
    });
  });

  return [...stopServices.entries()]
    .map(([code, set]) => {
      const [lng, lat, name] = stops[code];
      return { code, lng, lat, name: name || code, services: set };
    })
    .sort(
      (a, b) =>
        b.services.size - a.services.size || a.name.localeCompare(b.name),
    );
};

// Several stop records often describe one physical station: the poles on each
// side of a road, or the stops around an interchange. Merge the ones a few
// metres apart so the station gets one circle, not one circle per pole. The
// stop list already carries each stop's service set.
export const buildStationsFromStopList = (stopList) => {
  const byCode = new Map(stopList.map((stop) => [stop.code, stop]));
  const positions = stopList.map((stop) => [stop.lng, stop.lat]);
  const parents = positions.map((_, index) => index);

  const find = (index) => {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  };

  const sharedService = (a, b) => {
    const other = byCode.get(stopList[b].code).services;
    for (const service of stopList[a].services) {
      if (other.has(service)) return true;
    }
    return false;
  };

  const cell = (STATION_MERGE_DISTANCE / 111320) * 1.5;
  const buckets = new Map();
  positions.forEach((position, index) => {
    const key = `${Math.floor(position[0] / cell)},${Math.floor(position[1] / cell)}`;
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, (bucket = []));
    bucket.push(index);
  });

  positions.forEach((position, index) => {
    const x = Math.floor(position[0] / cell);
    const y = Math.floor(position[1] / cell);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = buckets.get(`${x + dx},${y + dy}`);
        if (!bucket) continue;
        bucket.forEach((other) => {
          if (other <= index) return;
          const distance = metresBetween(position, positions[other]);
          // Stops on different roads merge only when they nearly touch, so a
          // station never pools two unrelated streets.
          if (
            distance >
            (sharedService(index, other) ? STATION_MERGE_DISTANCE : 25)
          ) {
            return;
          }
          const rootA = find(index);
          const rootB = find(other);
          if (rootA !== rootB) parents[rootA] = rootB;
        });
      }
    }
  });

  const merged = new Map();
  stopList.forEach((stop, index) => {
    const root = find(index);
    let station = merged.get(root);
    if (!station) {
      station = {
        lng: 0,
        lat: 0,
        stops: 0,
        services: new Set(),
        codes: new Set(),
        name: '',
        nameWeight: -1,
      };
      merged.set(root, station);
    }
    station.lng += stop.lng;
    station.lat += stop.lat;
    station.stops += 1;
    station.codes.add(stop.code);
    // An interchange is several records; tooltips use the name of the
    // busiest record, which is the one the stop is usually known by.
    if (stop.services.size > station.nameWeight) {
      station.name = stop.name;
      station.nameWeight = stop.services.size;
    }
    stop.services.forEach((service) => station.services.add(service));
  });

  return [...merged.values()].map((station) => ({
    lng: station.lng / station.stops,
    lat: station.lat / station.stops,
    services: station.services,
    codes: station.codes,
    name: station.name,
  }));
};

// Stop codes in travel order for each service path. The lanes page uses this
// to find which direction of a service calls at the selected stop, so that
// direction can be drawn first and win the label slot.
export const buildServiceStops = (services) =>
  Object.keys(services)
    .sort(sortServices)
    .map((number) => [
      number,
      (services[number].routes || []).map((route) => [...route]),
    ]);

// Packed into lanes/data/lanes.json. Stops keep only their code, name and
// position; the page derives the stop service sets from serviceStops, and
// builds stations from the stop list.
export const packModel = ({
  serviceList,
  stopList,
  skeleton,
  serviceStops = [],
}) => ({
  version: MODEL_VERSION,
  services: serviceList.map((service) => [
    service.number,
    service.name,
    service.color,
  ]),
  serviceStops: serviceStops.map(([number, routes]) => [
    number,
    routes.map((route) => [...route]),
  ]),
  stops: stopList.map((stop) => [stop.code, stop.name, stop.lng, stop.lat]),
  ...(skeleton
    ? {
        skeleton: {
          runs: skeleton.runs,
          metres: Math.round(skeleton.metres),
        },
      }
    : {}),
});

export const unpackModel = (data) => {
  if (!data || data.version !== MODEL_VERSION) {
    throw new Error('Unsupported lanes data');
  }
  const serviceStops = new Map(
    (data.serviceStops || []).map(([number, routes]) => [number, routes]),
  );
  const stopList = data.stops.map(([code, name, lng, lat]) => ({
    code,
    name,
    lng,
    lat,
    services: new Set(),
  }));
  const stopsByCode = new Map(stopList.map((stop) => [stop.code, stop]));
  serviceStops.forEach((routes, number) => {
    routes.forEach((route) => {
      route.forEach((code) => {
        stopsByCode.get(code)?.services.add(number);
      });
    });
  });
  stopList.forEach((stop) => {
    stop.services = new Set([...stop.services].sort(sortServices));
  });
  stopList.sort(
    (a, b) =>
      b.services.size - a.services.size || a.name.localeCompare(b.name),
  );
  return {
    serviceList: data.services.map(([number, name, color]) => ({
      number,
      name,
      color,
    })),
    stopList,
    stations: buildStationsFromStopList(stopList),
    skeleton: data.skeleton || null,
    serviceStops,
  };
};
