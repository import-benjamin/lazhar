import { describe, expect, test } from "bun:test";
import { layeredLayout } from "./layout";

const nodes = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `n${index}`, width: 180, height: 54 }));

function expectNoOverlaps(positions: Record<string, { x: number; y: number }>, count: number) {
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const a = positions[`n${i}`]!;
      const b = positions[`n${j}`]!;
      const overlaps = a.x < b.x + 180 && a.x + 180 > b.x && a.y < b.y + 54 && a.y + 54 > b.y;
      expect(overlaps).toBe(false);
    }
  }
}

describe("layeredLayout", () => {
  test("does not overlap when a layer wraps to another subcolumn", () => {
    const count = 20;
    const positions = layeredLayout(nodes(count), []);
    expectNoOverlaps(positions, count);
  });

  test("keeps deep chains in separate non-overlapping bands", () => {
    const count = 12;
    const edges = Array.from({ length: count - 1 }, (_, index) => ({
      id: `e${index}`,
      source: `n${index}`,
      target: `n${index + 1}`,
    }));
    const positions = layeredLayout(nodes(count), edges);
    expectNoOverlaps(positions, count);
  });
});
