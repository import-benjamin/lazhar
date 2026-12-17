/**
 * Lazhar Layout Plugin
 *
 * Provides automatic diagram layout algorithms:
 * - Layered layout (ELK-like): top-down hierarchical layout
 * - Force-directed layout: physics-based spring layout for pleasing general graphs
 *
 * The layout algorithm:
 * 1. Computes layers using longest-path layering
 * 2. Orders nodes within layers to minimize edge crossings
 * 3. Positions nodes with proper spacing
 */

/**
 * Layout a graph using a layered algorithm.
 *
 * @param nodes - Array of nodes with id, width, height
 * @param edges - Array of edges with source and target
 * @param options - Layout options
 * @returns Positions for each node
 */
export function layeredLayout(nodes, edges, options = {}) {
  const { layerGap = 280, nodeGap = 92, originX = 80, originY = 80, maxRowsPerLayer = 7 } = options;

  if (nodes.length === 0) return {};

  // Build adjacency list
  const nodeIds = nodes.map((n) => n.id);
  const nodeSet = new Set(nodeIds);
  const incoming = new Map(nodeIds.map((id) => [id, []]));

  for (const edge of edges) {
    if (nodeSet.has(edge.source) && nodeSet.has(edge.target)) {
      incoming.get(edge.target).push(edge.source);
    }
  }

  // Step 1: Compute layers using longest-path layering
  const layer = new Map(nodeIds.map((id) => [id, 0]));
  const maxIterations = nodeIds.length;

  for (let i = 0; i < maxIterations; i++) {
    let changed = false;
    for (const edge of edges) {
      if (!nodeSet.has(edge.source) || !nodeSet.has(edge.target)) continue;
      const newLayer = layer.get(edge.source) + 1;
      if (newLayer > layer.get(edge.target)) {
        layer.set(edge.target, newLayer);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Cap layers that are too deep (cycles or very long chains)
  for (const [id, l] of layer) {
    if (l > maxRowsPerLayer) {
      layer.set(id, maxRowsPerLayer);
    }
  }

  // Step 2: Group nodes by layer
  const layers = new Map();
  for (const [id, l] of layer) {
    const list = layers.get(l) || [];
    list.push(id);
    layers.set(l, list);
  }

  // Step 3: Order nodes within each layer (barycenter heuristic)
  const sortedLayers = [...layers.entries()].sort((a, b) => a[0] - b[0]);
  const orderedLayers = [];

  for (const [layerNum, nodeList] of sortedLayers) {
    const nodesInLayer = nodeList.map((id) => ({
      id,
      barycenter: computeBarycenter(id, incoming, layer),
    }));

    // Sort by barycenter (nodes with no incoming edges go first)
    nodesInLayer.sort((a, b) => {
      if (a.barycenter === null && b.barycenter === null) return 0;
      if (a.barycenter === null) return -1;
      if (b.barycenter === null) return 1;
      return a.barycenter - b.barycenter;
    });

    orderedLayers.push({
      layer: layerNum,
      nodes: nodesInLayer.map((n) => n.id),
    });
  }

  // Step 4: Position nodes
  const positions = {};
  const columnWidth = layerGap;
  const rowHeight = nodeGap;

  for (const { layer: layerNum, nodes: nodeList } of orderedLayers) {
    const col = Math.floor(layerNum / maxRowsPerLayer);
    const rowInCol = layerNum % maxRowsPerLayer;

    nodeList.forEach((id, index) => {
      const row = Math.floor(index / maxRowsPerLayer);
      const colOffset = row * (columnWidth / 2);

      positions[id] = {
        x: originX + col * columnWidth + colOffset,
        y: originY + (rowInCol + row * maxRowsPerLayer) * rowHeight,
      };
    });
  }

  return positions;
}

/**
 * Compute the barycenter of a node (average layer of its predecessors).
 * Returns null if the node has no predecessors.
 */
function computeBarycenter(nodeId, incoming, layer) {
  const preds = incoming.get(nodeId) || [];
  if (preds.length === 0) return null;

  const sum = preds.reduce((acc, pred) => acc + (layer.get(pred) || 0), 0);
  return sum / preds.length;
}

/**
 * Force-directed layout (Fruchterman–Reingold style).
 *
 * Aesthetically pleasing for general graphs: nodes repel each other
 * (node-size aware, so boxes never overlap), edges act as springs pulling
 * connected nodes to an ideal distance, and a weak gravity keeps the diagram
 * centered. Starts from the nodes' current x/y when provided, so running it
 * on an existing diagram tidies it in place instead of reshuffling blindly.
 *
 * @param nodes - [{ id, width, height, x?, y? }]
 * @param edges - [{ id, source, target }]
 * @param options - { width, height, iterations, edgeLength, nodePadding, originX, originY, seed }
 * @returns Positions for each node
 */
export function forceDirectedLayout(nodes, edges, options = {}) {
  const {
    width = 1800,
    height = 1200,
    iterations = 400,
    edgeLength = 300,
    nodePadding = 44,
    originX = 80,
    originY = 80,
    gravity = 0.08,
    initialTemperature = 90,
    cooling = 0.96,
    seed = 42,
  } = options;

  const n = nodes.length;
  if (n === 0) return {};

  const nodeSet = new Set(nodes.map((nd) => nd.id));
  const cleanEdges = edges.filter((e) => nodeSet.has(e.source) && nodeSet.has(e.target) && e.source !== e.target);

  // deterministic PRNG (mulberry32) so re-running on the same input is stable
  let rngState = seed >>> 0;
  const rand = () => {
    rngState |= 0;
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // start from current positions when given, else a jittered circle
  const pos = new Map();
  nodes.forEach((nd, i) => {
    if (Number.isFinite(nd.x) && Number.isFinite(nd.y)) {
      pos.set(nd.id, { x: nd.x, y: nd.y });
    } else {
      const angle = (2 * Math.PI * i) / n + rand() * 0.6;
      const r = Math.min(width, height) / 2.6;
      pos.set(nd.id, { x: width / 2 + Math.cos(angle) * r, y: height / 2 + Math.sin(angle) * r });
    }
  });

  // effective radius per node (half the box diagonal-ish) + breathing room
  const radius = new Map(nodes.map((nd) => [nd.id, Math.max(nd.width || 180, nd.height || 54) / 2 + nodePadding]));

  const ideal = Math.min(Math.max(edgeLength, Math.sqrt((width * height) / Math.max(n, 1)) * 0.9), edgeLength * 1.8);
  let temperature = initialTemperature;
  const disp = new Map(nodes.map((nd) => [nd.id, { x: 0, y: 0 }]));

  for (let iter = 0; iter < iterations; iter++) {
    // repulsion between every pair (O(n^2) is fine for editor-sized graphs)
    for (const a of nodes) {
      const pa = pos.get(a.id);
      const da = disp.get(a.id);
      for (const b of nodes) {
        if (a.id === b.id) continue;
        const pb = pos.get(b.id);
        let dx = pa.x - pb.x;
        let dy = pa.y - pb.y;
        let dist = Math.hypot(dx, dy);
        if (dist < 0.01) {
          dx = (rand() - 0.5) * 2;
          dy = (rand() - 0.5) * 2;
          dist = Math.hypot(dx, dy) || 1;
        }
        // node-size aware: never let boxes overlap
        const minDist = radius.get(a.id) + radius.get(b.id) + 24;
        const d = Math.max(dist, minDist * 0.6);
        const force = (ideal * ideal) / d;
        da.x += (dx / dist) * force;
        da.y += (dy / dist) * force;
      }
    }
    // spring attraction along edges
    for (const e of cleanEdges) {
      const ps = pos.get(e.source);
      const pt = pos.get(e.target);
      const dx = ps.x - pt.x;
      const dy = ps.y - pt.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const force = (dist * dist) / ideal;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      disp.get(e.source).x -= fx;
      disp.get(e.source).y -= fy;
      disp.get(e.target).x += fx;
      disp.get(e.target).y += fy;
    }
    // weak gravity toward the canvas center keeps the diagram compact
    const cx = width / 2;
    const cy = height / 2;
    for (const nd of nodes) {
      const p = pos.get(nd.id);
      const d = disp.get(nd.id);
      d.x += (cx - p.x) * gravity;
      d.y += (cy - p.y) * gravity;
    }
    // apply displacements capped by the cooling temperature, hard-clamped to
    // the frame so the diagram always stays inside the target canvas
    for (const nd of nodes) {
      const p = pos.get(nd.id);
      const d = disp.get(nd.id);
      const len = Math.hypot(d.x, d.y) || 0.01;
      const capped = Math.min(len, temperature);
      p.x = Math.min(Math.max(p.x + (d.x / len) * capped, 0), width);
      p.y = Math.min(Math.max(p.y + (d.y / len) * capped, 0), height);
      d.x = 0;
      d.y = 0;
    }
    temperature *= cooling;
  }

  // resolve box overlaps, then shrink into the frame, repeating until both
  // hold (shrinking can re-introduce overlaps, resolving can grow the box)
  const margin = 18;
  const boxOf = new Map(nodes.map((nd) => [nd.id, { w: nd.width || 180, h: nd.height || 54 }]));
  const resolveOverlaps = () => {
    for (let iter = 0; iter < 800; iter++) {
      const push = new Map(nodes.map((nd) => [nd.id, { x: 0, y: 0 }]));
      let any = false;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const pa = pos.get(a.id);
          const pb = pos.get(b.id);
          const ba = boxOf.get(a.id);
          const bb = boxOf.get(b.id);
          const dx = pb.x - pa.x;
          const dy = pb.y - pa.y;
          const overlapX = (ba.w + bb.w) / 2 + margin - Math.abs(dx);
          const overlapY = (ba.h + bb.h) / 2 + margin - Math.abs(dy);
          if (overlapX <= 0 || overlapY <= 0) continue; // boxes don't intersect
          any = true;
          // separate along the axis with the smaller overlap
          if (overlapX < overlapY) {
            const s = dx >= 0 ? 1 : -1;
            push.get(a.id).x -= s * overlapX * 0.5;
            push.get(b.id).x += s * overlapX * 0.5;
          } else {
            const s = dy >= 0 ? 1 : -1;
            push.get(a.id).y -= s * overlapY * 0.5;
            push.get(b.id).y += s * overlapY * 0.5;
          }
        }
      }
      if (!any) break;
      for (const nd of nodes) {
        const p = pos.get(nd.id);
        const v = push.get(nd.id);
        p.x += v.x;
        p.y += v.y;
      }
    }
  };
  const bbox = () => {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const p of pos.values()) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    return { minX, minY, maxX, maxY, w: Math.max(maxX - minX, 1), h: Math.max(maxY - minY, 1) };
  };
  for (let round = 0; round < 12; round++) {
    resolveOverlaps();
    const b = bbox();
    if (b.w <= width && b.h <= height) break;
    const s = Math.min(width / b.w, height / b.h) * 0.95;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    for (const p of pos.values()) {
      p.x = cx + (p.x - cx) * s;
      p.y = cy + (p.y - cy) * s;
    }
  }
  resolveOverlaps();

  // normalize so the diagram's top-left lands at the origin (no rescaling:
  // scaling down would re-introduce the overlaps the pass just removed; the
  // editor's fit-to-content handles any resulting size)
  let minX = Infinity;
  let minY = Infinity;
  for (const p of pos.values()) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
  }
  const out = {};
  for (const [id, p] of pos) {
    out[id] = { x: originX + p.x - minX, y: originY + p.y - minY };
  }
  return out;
}

/**
 * Workflow step handler for auto layout.
 * Takes a model and metamodel, returns positions for all elements.
 */
export const autoLayoutStep = {
  async run(inputs) {
    const model = inputs.model;

    if (!model || !model.elements) {
      throw new Error("Invalid model: missing elements");
    }

    // Convert model to layout graph
    const nodes = model.elements.map((el) => ({
      id: el.id,
      width: 180,
      height: 54,
    }));

    const edges = model.relationships.map((rel) => ({
      id: rel.id,
      source: rel.source,
      target: rel.target,
    }));

    // Run layered layout
    const positions = layeredLayout(nodes, edges, {
      layerGap: 280,
      nodeGap: 92,
      originX: 80,
      originY: 80,
      maxRowsPerLayer: 7,
    });

    return { positions };
  },
};

/**
 * Layout handler for the plugin system.
 */
export const layouts = {
  layered: {
    layout(graph, options, _ctx) {
      const positions = layeredLayout(graph.nodes, graph.edges, options);
      return { positions };
    },
  },
  "force-directed": {
    layout(graph, options, _ctx) {
      const positions = forceDirectedLayout(graph.nodes, graph.edges, options);
      return { positions };
    },
  },
};

/**
 * Steps handler for the plugin system.
 */
export const steps = {
  "auto-layout": autoLayoutStep,
};
