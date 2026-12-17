import type { ModelDoc } from "@repo/core";
import type { StepDef } from "@repo/workflow";

/**
 * Auto-layout workflow step: computes positions for all elements in a model
 * using a layered (ELK-like) layout algorithm.
 *
 * Pure: output depends only on the model and metamodel inputs.
 */
export const autoLayoutStep = (): StepDef => ({
  qid: "lazhar/steps/auto-layout",
  version: "1",
  pure: true,
  inputs: {
    model: { type: "model" },
    metamodel: { type: "metamodel" },
  },
  outputs: {
    positions: { type: "json" },
  },
  async run(inputs) {
    const model = inputs.model as ModelDoc;

    if (!model.elements || model.elements.length === 0) {
      return { positions: {} };
    }

    // Build graph from model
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
    const positions = layeredLayout(nodes, edges);

    return { positions };
  },
});

/**
 * Layered layout algorithm (ELK-like).
 *
 * Algorithm:
 * 1. Compute layers using longest-path layering
 * 2. Order nodes within layers using barycenter heuristic
 * 3. Position nodes with proper spacing
 */
export function layeredLayout(
  nodes: { id: string; width: number; height: number }[],
  edges: { id: string; source: string; target: string }[],
  options: {
    layerGap?: number;
    nodeGap?: number;
    originX?: number;
    originY?: number;
    maxRowsPerLayer?: number;
  } = {}
): Record<string, { x: number; y: number }> {
  const { layerGap = 280, nodeGap = 92, originX = 80, originY = 80, maxRowsPerLayer = 7 } = options;

  if (nodes.length === 0) return {};

  const nodeIds = nodes.map((n) => n.id);
  const nodeSet = new Set(nodeIds);
  const incoming = new Map<string, string[]>(nodeIds.map((id) => [id, []]));

  for (const edge of edges) {
    if (nodeSet.has(edge.source) && nodeSet.has(edge.target)) {
      incoming.get(edge.target)!.push(edge.source);
    }
  }

  // Step 1: Compute layers using longest-path layering
  const layer = new Map<string, number>(nodeIds.map((id) => [id, 0]));
  const maxIterations = nodeIds.length;

  for (let i = 0; i < maxIterations; i++) {
    let changed = false;
    for (const edge of edges) {
      if (!nodeSet.has(edge.source) || !nodeSet.has(edge.target)) continue;
      const newLayer = layer.get(edge.source)! + 1;
      if (newLayer > layer.get(edge.target)!) {
        layer.set(edge.target, newLayer);
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Step 2: Group nodes by layer
  const layers = new Map<number, string[]>();
  for (const [id, l] of layer) {
    const list = layers.get(l) || [];
    list.push(id);
    layers.set(l, list);
  }

  // Step 3: Order nodes within each layer (barycenter heuristic)
  const sortedLayers = [...layers.entries()].sort((a, b) => a[0] - b[0]);
  const orderedLayers: { layer: number; nodes: string[] }[] = [];

  for (const [layerNum, nodeList] of sortedLayers) {
    const nodesWithBarycenter = nodeList.map((id) => ({
      id,
      barycenter: computeBarycenter(id, incoming, layer),
    }));

    // Sort by barycenter (nodes with no incoming edges go first)
    nodesWithBarycenter.sort((a, b) => {
      if (a.barycenter === null && b.barycenter === null) return 0;
      if (a.barycenter === null) return -1;
      if (b.barycenter === null) return 1;
      return a.barycenter - b.barycenter;
    });

    orderedLayers.push({
      layer: layerNum,
      nodes: nodesWithBarycenter.map((n) => n.id),
    });
  }

  // Step 4: Position nodes in non-overlapping depth bands. A layer with more
  // than maxRowsPerLayer nodes gets additional subcolumns, and each depth band
  // reserves enough horizontal space for all of its subcolumns.
  const positions: Record<string, { x: number; y: number }> = {};
  const nodeWidth = Math.max(1, ...nodes.map((node) => node.width));
  const nodeHeight = Math.max(1, ...nodes.map((node) => node.height));
  const horizontalStep = Math.max(layerGap, nodeWidth + 20);
  const verticalStep = Math.max(nodeGap, nodeHeight + 20);
  let bandOffset = 0;

  for (const { nodes: nodeList } of orderedLayers) {
    const subcolumns = Math.max(1, Math.ceil(nodeList.length / maxRowsPerLayer));
    nodeList.forEach((id, index) => {
      const subcolumn = Math.floor(index / maxRowsPerLayer);
      const row = index % maxRowsPerLayer;
      positions[id] = {
        x: originX + bandOffset + subcolumn * horizontalStep,
        y: originY + row * verticalStep,
      };
    });
    bandOffset += (subcolumns + 1) * horizontalStep;
  }

  return positions;
}

/**
 * Compute the barycenter of a node (average layer of its predecessors).
 * Returns null if the node has no predecessors.
 */
function computeBarycenter(nodeId: string, incoming: Map<string, string[]>, layer: Map<string, number>): number | null {
  const preds = incoming.get(nodeId) || [];
  if (preds.length === 0) return null;

  const sum = preds.reduce((acc, pred) => acc + (layer.get(pred) || 0), 0);
  return sum / preds.length;
}
