import { describe, expect, it } from "vitest";
import { straightLine, type Pt } from "../src/lib/whiteboard/core";

describe("hold-to-straighten", () => {
  it("snaps a slightly wobbly line to its two end points", () => {
    const pts: Pt[] = Array.from({ length: 30 }, (_, i) => [i * 10, 100 + (i % 2 ? 3 : -3), 0.5]);
    expect(straightLine(pts)?.map(p => [p[0], p[1]])).toEqual([[0, 97], [290, 103]]);
  });
  it("leaves curves alone", () => {
    const pts: Pt[] = Array.from({ length: 30 }, (_, i) => [i * 10, 100 + Math.sin(i / 9.5 * Math.PI) * 80, 0.5]);
    expect(straightLine(pts)).toBeNull();
  });
  it("leaves tiny marks alone", () => {
    expect(straightLine([[0, 0, 0.5], [10, 1, 0.5]])).toBeNull();
  });
});
