import { describe, expect, it } from "vitest";
import { inLasso as _inLasso } from "../src/lib/whiteboard/core";
describe("lasso selection", () => {
  const square = [[0, 0], [100, 0], [100, 100], [0, 100]];
  it("selects a stroke drawn inside the lasso", () => {
    expect(_inLasso({ kind: "stroke", id: "a", page: "p", z: 1, color: "#000", width: 2, pts: [[10, 10, 0.5], [50, 50, 0.5], [90, 20, 0.5]] } as never, square)).toBe(true);
  });
  it("ignores a stroke outside the lasso", () => {
    expect(_inLasso({ kind: "stroke", id: "a", page: "p", z: 1, color: "#000", width: 2, pts: [[200, 200, 0.5], [300, 300, 0.5]] } as never, square)).toBe(false);
  });
  it("never lassoes a locked picture", () => {
    expect(_inLasso({ kind: "image", id: "i", page: "p", z: 1, x: 10, y: 10, w: 50, h: 50, src: "x", locked: true } as never, square)).toBe(false);
  });
  it("selects handwriting whose middle is inside even when the tails poke out", () => {
    expect(_inLasso({ kind: "stroke", id: "a", page: "p", z: 1, color: "#000", width: 2, pts: [[-40, 50, 0.5], [-20, 50, 0.5], [50, 50, 0.5], [60, 50, 0.5], [130, 50, 0.5], [150, 50, 0.5]] } as never, square)).toBe(true);
  });
});
