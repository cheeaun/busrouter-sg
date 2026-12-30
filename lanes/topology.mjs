// Binary line-graph format for lanes/data/*.bin. The graph carries its full
// lane order from the build-time solver; the page only filters it to the
// visible services and recomputes the small per-node transitions and bases.
//
// Layout (little endian, all sections sequential):
//   header: "BRL1" (4 bytes), uint32 version, uint32 routeCount,
//           uint32 nodeCount, uint32 edgeCount
//   nodes:  per node: float64 x, float64 y, uint32 portCount,
//           per port: uint32 edge, uint8 end (0 = a, 1 = b)
//   edges:  per edge: uint32 a, uint32 b, uint32 routeCount,
//           uint32 interiorCount,
//           per route: uint16 routeIndex, int8 direction,
//           uint16 orderRank, uint16 pathCount,
//           then pathCount * uint16 path ids,
//           then interiorCount * (float32 dx, float32 dy)
//
// Edge coordinates start and end at the exact node positions. Only interior
// points are stored, as float32 offsets from node a, which keeps shared
// endpoints exact and cuts the coordinate payload.

export const GRAPH_VERSION = 2;

const MAGIC = [0x42, 0x52, 0x4c, 0x31]; // "BRL1"
const HEADER_SIZE = 20;
const UINT16_MAX = 65535;

export const packGraph = (graph, routeIndex) => {
  const routeCount = routeIndex.size;
  let totalBytes = HEADER_SIZE;

  const preparedNodes = graph.nodes.map((node) => {
    totalBytes += 8 + 8 + 4 + node.ports.length * 5;
    return node;
  });

  const preparedEdges = graph.edges.map((edge) => {
    const routeIds = edge.routes.map((route) => {
      const index = routeIndex.get(route);
      if (index === undefined) {
        throw new Error(`Unknown route in graph: ${route}`);
      }
      if (index > UINT16_MAX) throw new Error(`Route index too large: ${index}`);
      return index;
    });
    if (routeIds.length > UINT16_MAX) {
      throw new Error(`Too many routes on edge: ${routeIds.length}`);
    }
    const directions = edge.routes.map(
      (route) => edge.direction.get(route) ?? 0,
    );
    const order =
      edge.order.length === edge.routes.length ? edge.order : edge.routes;
    const orderRanks = new Array(routeIds.length);
    order.forEach((route, rank) => {
      const index = edge.routes.indexOf(route);
      if (index === -1) {
        throw new Error(`Order route missing from edge: ${route}`);
      }
      if (orderRanks[index] !== undefined) {
        throw new Error(`Duplicate route in edge order: ${route}`);
      }
      orderRanks[index] = rank;
    });
    if (orderRanks.some((rank) => rank === undefined)) {
      throw new Error('Edge order does not cover every route');
    }
    const paths = edge.routes.map((route) => {
      const list = edge.paths?.get(route) ?? [];
      if (list.length > UINT16_MAX) {
        throw new Error(`Too many paths on edge: ${route}`);
      }
      return list.map((path) => {
        if (!Number.isInteger(path) || path < 0 || path > UINT16_MAX) {
          throw new Error(`Invalid path id: ${path}`);
        }
        return path;
      });
    });
    if (edge.coords.length % 2 !== 0 || edge.coords.length < 4) {
      throw new Error('Edge coordinates are not a valid polyline');
    }
    const pointCount = edge.coords.length / 2;
    const interiorCount = Math.max(0, pointCount - 2);
    const nodeA = preparedNodes[edge.a];
    const nodeB = preparedNodes[edge.b];
    if (
      Math.abs(edge.coords[0] - nodeA.x) > 1e-9 ||
      Math.abs(edge.coords[1] - nodeA.y) > 1e-9 ||
      Math.abs(edge.coords[edge.coords.length - 2] - nodeB.x) > 1e-9 ||
      Math.abs(edge.coords[edge.coords.length - 1] - nodeB.y) > 1e-9
    ) {
      throw new Error('Edge endpoints do not match their nodes');
    }
    totalBytes += 16 + routeIds.length * 7 + interiorCount * 8;
    routeIds.forEach((_, index) => {
      totalBytes += paths[index].length * 2;
    });
    return {
      edge,
      routeIds,
      directions,
      orderRanks,
      paths,
      interiorCount,
    };
  });

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  let offset = 0;
  MAGIC.forEach((byte) => {
    view.setUint8(offset, byte);
    offset += 1;
  });
  view.setUint32(offset, GRAPH_VERSION, true);
  offset += 4;
  view.setUint32(offset, routeCount, true);
  offset += 4;
  view.setUint32(offset, preparedNodes.length, true);
  offset += 4;
  view.setUint32(offset, preparedEdges.length, true);
  offset += 4;

  preparedNodes.forEach((node) => {
    view.setFloat64(offset, node.x, true);
    offset += 8;
    view.setFloat64(offset, node.y, true);
    offset += 8;
    view.setUint32(offset, node.ports.length, true);
    offset += 4;
    node.ports.forEach((port) => {
      view.setUint32(offset, port.edge, true);
      offset += 4;
      view.setUint8(offset, port.end === 'a' ? 0 : 1);
      offset += 1;
    });
  });

  preparedEdges.forEach(
    ({ edge, routeIds, directions, orderRanks, paths, interiorCount }) => {
      view.setUint32(offset, edge.a, true);
      offset += 4;
      view.setUint32(offset, edge.b, true);
      offset += 4;
      view.setUint32(offset, routeIds.length, true);
      offset += 4;
      view.setUint32(offset, interiorCount, true);
      offset += 4;
      const nodeA = preparedNodes[edge.a];
      for (let i = 0; i < routeIds.length; i += 1) {
        view.setUint16(offset, routeIds[i], true);
        offset += 2;
        view.setInt8(offset, directions[i]);
        offset += 1;
        view.setUint16(offset, orderRanks[i], true);
        offset += 2;
        view.setUint16(offset, paths[i].length, true);
        offset += 2;
        paths[i].forEach((path) => {
          view.setUint16(offset, path, true);
          offset += 2;
        });
      }
      for (let i = 0; i < interiorCount; i += 1) {
        const index = (i + 1) * 2;
        view.setFloat32(offset, edge.coords[index] - nodeA.x, true);
        offset += 4;
        view.setFloat32(offset, edge.coords[index + 1] - nodeA.y, true);
        offset += 4;
      }
    },
  );

  return buffer;
};

export const unpackGraph = (packed, serviceList) => {
  const view = ArrayBuffer.isView(packed)
    ? new DataView(packed.buffer, packed.byteOffset, packed.byteLength)
    : packed instanceof ArrayBuffer
      ? new DataView(packed)
      : null;
  if (
    !view ||
    view.byteLength < HEADER_SIZE ||
    MAGIC.some((byte, index) => view.getUint8(index) !== byte)
  ) {
    throw new Error('Unsupported lanes graph data');
  }
  let offset = 4;
  const version = view.getUint32(offset, true);
  offset += 4;
  if (version !== GRAPH_VERSION) {
    throw new Error('Unsupported lanes graph data');
  }
  const routeCount = view.getUint32(offset, true);
  offset += 4;
  const nodeCount = view.getUint32(offset, true);
  offset += 4;
  const edgeCount = view.getUint32(offset, true);
  offset += 4;

  const routes = new Map(
    serviceList.map((service) => [
      service.number,
      { id: service.number, color: service.color, name: service.name },
    ]),
  );
  const routeIds = serviceList.map((service) => service.number);
  if (routeCount > routeIds.length) {
    throw new Error('Lanes graph has more routes than the service list');
  }

  const nodes = new Array(nodeCount);
  for (let id = 0; id < nodeCount; id += 1) {
    const x = view.getFloat64(offset, true);
    offset += 8;
    const y = view.getFloat64(offset, true);
    offset += 8;
    const portCount = view.getUint32(offset, true);
    offset += 4;
    const ports = new Array(portCount);
    for (let i = 0; i < portCount; i += 1) {
      const edge = view.getUint32(offset, true);
      offset += 4;
      const end = view.getUint8(offset) ? 'b' : 'a';
      offset += 1;
      ports[i] = { edge, end };
    }
    nodes[id] = { id, x, y, ports, transitions: [] };
  }

  const edges = new Array(edgeCount);
  for (let id = 0; id < edgeCount; id += 1) {
    const a = view.getUint32(offset, true);
    offset += 4;
    const b = view.getUint32(offset, true);
    offset += 4;
    const routesOnEdge = view.getUint32(offset, true);
    offset += 4;
    const interiorCount = view.getUint32(offset, true);
    offset += 4;
    const edgeRoutes = new Array(routesOnEdge);
    const directions = new Array(routesOnEdge);
    const orderRanks = new Array(routesOnEdge);
    const paths = new Map();
    for (let i = 0; i < routesOnEdge; i += 1) {
      const routeIndex = view.getUint16(offset, true);
      offset += 2;
      if (routeIndex >= routeIds.length) {
        throw new Error(`Route index out of range: ${routeIndex}`);
      }
      const route = routeIds[routeIndex];
      const direction = view.getInt8(offset);
      offset += 1;
      const orderRank = view.getUint16(offset, true);
      offset += 2;
      const pathCount = view.getUint16(offset, true);
      offset += 2;
      edgeRoutes[i] = route;
      directions[i] = direction;
      orderRanks[i] = orderRank;
      if (pathCount) {
        const list = new Array(pathCount);
        for (let j = 0; j < pathCount; j += 1) {
          list[j] = view.getUint16(offset, true);
          offset += 2;
        }
        paths.set(route, list);
      }
    }
    if (a >= nodeCount || b >= nodeCount) {
      throw new Error('Edge endpoint out of range');
    }
    const order = new Array(routesOnEdge);
    for (let i = 0; i < routesOnEdge; i += 1) {
      const rank = orderRanks[i];
      if (rank >= routesOnEdge || order[rank] !== undefined) {
        throw new Error('Invalid edge order');
      }
      order[rank] = edgeRoutes[i];
    }
    const nodeA = nodes[a];
    const nodeB = nodes[b];
    const coords = new Array((interiorCount + 2) * 2);
    coords[0] = nodeA.x;
    coords[1] = nodeA.y;
    let position = 2;
    for (let i = 0; i < interiorCount; i += 1) {
      const dx = view.getFloat32(offset, true);
      offset += 4;
      const dy = view.getFloat32(offset, true);
      offset += 4;
      coords[position] = nodeA.x + dx;
      coords[position + 1] = nodeA.y + dy;
      position += 2;
    }
    coords[position] = nodeB.x;
    coords[position + 1] = nodeB.y;
    edges[id] = {
      id,
      a,
      b,
      coords,
      routes: edgeRoutes,
      direction: new Map(
        edgeRoutes.map((route, index) => [route, directions[index]]),
      ),
      order,
      ...(paths.size ? { paths } : {}),
    };
  }

  return { nodes, edges, routes, chains: new Map() };
};
