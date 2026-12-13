import { describe, expect, it } from "vitest";
import { intentFor, isEraser, looksLikePalm, pen, setPrefs } from "../src/lib/whiteboard/pen";

const ev = (o: Partial<PointerEvent>) => ({ pointerType: "pen", button: 0, buttons: 1, width: 1, height: 1, ...o }) as PointerEvent;

describe("Surface Pen routing", () => {
  it("pen tip uses the selected tool", () => expect(intentFor(ev({}))).toBe("tool"));
  it("eraser end (button 5 / buttons 32) rubs out", () => {
    expect(isEraser(ev({ button: 5, buttons: 32 }))).toBe(true);
    expect(intentFor(ev({ button: -1, buttons: 32 }))).toBe("eraser");
  });
  it("barrel button follows the setting", () => {
    setPrefs({ barrel: "eraser" }); expect(intentFor(ev({ button: 2, buttons: 2 }))).toBe("eraser");
    setPrefs({ barrel: "lasso" }); expect(intentFor(ev({ button: 2, buttons: 2 }))).toBe("lasso");
    setPrefs({ barrel: "none" }); expect(intentFor(ev({ button: 2, buttons: 2 }))).toBe("tool");
    setPrefs({ barrel: "eraser" });
  });
  it("a finger is never treated as the eraser", () => expect(isEraser(ev({ pointerType: "touch", buttons: 32 }))).toBe(false));
  it("rejects palms near the pen, and large contacts", () => {
    const t = ev({ pointerType: "touch", width: 20, height: 20 });
    Object.assign(pen, { inking: false, inRange: false, lastUp: 0, lastSeen: 0 });
    expect(looksLikePalm(t, 10_000)).toBe(false);
    pen.inking = true; expect(looksLikePalm(t, 10_000)).toBe(true); pen.inking = false;
    pen.lastUp = 9_900; expect(looksLikePalm(t, 10_000)).toBe(true); pen.lastUp = 0;
    pen.inRange = true; pen.lastSeen = 9_500; expect(looksLikePalm(t, 10_000)).toBe(true); pen.inRange = false;
    expect(looksLikePalm(ev({ pointerType: "touch", width: 80, height: 60 }), 10_000)).toBe(true);
    setPrefs({ palmRejection: false }); pen.inking = true; expect(looksLikePalm(t, 10_000)).toBe(false); pen.inking = false; setPrefs({ palmRejection: true });
  });
});
