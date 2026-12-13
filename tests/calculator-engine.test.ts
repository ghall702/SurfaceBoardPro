import { describe, expect, it } from "vitest";
import { initialState, outText, press, tableRows, statCalc, type CalcState } from "../src/lib/calculator/engine";

const run = (ids: string[], s: CalcState = initialState()) => ids.reduce((st, id) => press(st, id, "pupil"), s);
const digits = (str: string) => [...str].map(c => c === "." ? "dot" : "n" + c);
const shown = (s: CalcState) => outText(s.alt ?? s.outs[s.outIdx]!);

describe("fx-85GT PLUS editing", () => {
  it("moves the cursor and inserts at its position", () => {
    const s = run(["n1", "n2", "n3", "left", "left", "n9"]);
    expect(s.tokens).toEqual(["1", "9", "2", "3"]);
    expect(run(["right", "n8"], s).tokens).toEqual(["1", "9", "2", "8", "3"]);
  });
  it("deletes immediately before the cursor", () => {
    expect(run(["n1", "n2", "n3", "left", "del"]).tokens).toEqual(["1", "3"]);
  });
  it("replays the last sum with ◀ for editing (manual: 4×3+2.5 → 4×3−7.1)", () => {
    const s = run(["n4", "mul", "n3", "add", ...digits("2.5"), "eq", "left", "del", "del", "del", "del", "sub", ...digits("7.1"), "eq"]);
    expect(s.value).toBeCloseTo(4.9, 10);
  });
  it("fraction key makes an editable stacked fraction (2/3 + 1/2 = 7/6)", () => {
    const s = run(["frac", "n2", "down", "n3", "right", "add", "frac", "n1", "down", "n2", "eq"]);
    expect(shown(s)).toBe("7⁄6");
    expect(shown(press(s, "sd", "pupil"))).toBe("1.166666667");
  });
  it("SHIFT S⇔D switches improper and mixed fractions", () => {
    const s = run(["frac", "n7", "down", "n6", "eq", "shift", "sd"]);
    expect(shown(s)).toBe("1⌟1⁄6");
  });
  it("x² x³ x⁻¹ can't be pressed twice in a row", () => {
    expect(run(["n2", "sq", "sq"]).tokens).toEqual(["2", "²"]);
  });
  it(") steps out of a fraction to close the bracket: (−1/2)² = 0.25", () => {
    const s = run(["lp", "neg", "frac", "n1", "down", "n2", "rp", "sq", "eq"]);
    expect(s.error).toBeNull();
    expect(s.value).toBe(0.25);
  });
  it(") closes a bracket opened inside a fraction: 1/(2+3) = 0.2", () => {
    const s = run(["frac", "n1", "down", "lp", "n2", "add", "n3", "rp", "eq"]);
    expect(s.error).toBeNull();
    expect(s.value).toBeCloseTo(0.2, 12);
  });
  it("negatives in brackets: (−3)×2 = −6 and 3−(−4) = 7", () => {
    expect(run(["lp", "neg", "n3", "rp", "mul", "n2", "eq"]).value).toBe(-6);
    expect(run(["n3", "sub", "lp", "neg", "n4", "rp", "eq"]).value).toBe(7);
  });
  it("the − key works as a negative sign inside brackets: (−2)²−(−2)−6 = 0", () => {
    const s = run(["lp", "sub", "n2", "rp", "sq", "sub", "lp", "sub", "n2", "rp", "sub", "n6", "eq"]);
    expect(s.error).toBeNull();
    expect(s.value).toBe(0);
  });
  it("double − is a subtraction of a negative: 3−−4 = 7", () => {
    const s = run(["n3", "sub", "sub", "n4", "eq"]);
    expect(s.error).toBeNull();
    expect(s.value).toBe(7);
  });
});

describe("fx-85GT PLUS results", () => {
  it("sin 60 gives √3/2 in Natural Display", () => {
    const s = run(["sin", "n6", "n0", "eq"]);
    expect(s.outs[0]).toMatchObject({ t: "nat", terms: [{ c: 1, r: 3 }], d: 2 });
    expect(shown(press(s, "sd", "pupil"))).toBe("0.8660254038");
  });
  it("π ÷ 6 shows π/6 then 0.5235987756", () => {
    const s = run(["shift", "exp", "div", "n6", "eq"]);
    expect(s.outs[0]).toMatchObject({ t: "nat", pi: true, d: 6 });
    expect(shown(press(s, "sd", "pupil"))).toBe("0.5235987756");
  });
  it("−2² is −4 (x² before the negative sign)", () => {
    expect(run(["neg", "n2", "sq", "eq"]).value).toBe(-4);
  });
  it("omitted × binds tighter than ÷ (1÷2π)", () => {
    expect(run(["n1", "div", "n2", "shift", "exp", "eq"]).value).toBeCloseTo(1 / (2 * Math.PI), 12);
  });
  it("percent: 150×20% = 30, 660÷880% = 75", () => {
    expect(run([...digits("150"), "mul", ...digits("20"), "shift", "lp", "eq"]).value).toBe(30);
    expect(run([...digits("660"), "div", ...digits("880"), "shift", "lp", "eq"]).value).toBe(75);
  });
  it("sexagesimal: 2°20'30\" + 0°39'30\" = 3°0'0\"", () => {
    const s = run(["n2", "deg", "n2", "n0", "deg", "n3", "n0", "deg", "add", "n0", "deg", "n3", "n9", "deg", "n3", "n0", "deg", "eq"]);
    expect(shown(s)).toBe("3°0'0\"");
  });
  it("°'\" converts 2.255 to 2°15'18\"", () => {
    expect(shown(run([...digits("2.255"), "eq", "deg"]))).toBe("2°15'18\"");
  });
  it("FACT: 1014 = 2×3×13²", () => {
    expect(shown(run([...digits("1014"), "eq", "shift", "deg"]))).toBe("2×3×13^2");
  });
  it("recurring decimals: 1÷7 with Rdec on", () => {
    const s = run(["shift", "mode", "down", "n4", "n1", "n1", "div", "n7", "eq", "sd"]);
    expect(s.outs[s.outIdx]).toMatchObject({ t: "rec", int: "0", per: "142857" });
  });
  it("recurring input 0.3̇ + 0.4̇5̇ = 26/33", () => {
    const s = run(["n0", "dot", "shift", "sq", "n3", "right", "add", "n0", "dot", "shift", "sq", "n4", "n5", "right", "eq"]);
    expect(shown(s)).toBe("26⁄33");
  });
  it("ENG and ←: 1234 → 1.234×10^3 → 1234×10^0; 123 ← 0.123×10^3", () => {
    const s = run([...digits("1234"), "eq", "eng"]);
    expect(s.eng).toBe(3);
    expect(run(["eng"], s).eng).toBe(0);
    expect(run([...digits("123"), "eq", "shift", "eng"]).eng).toBe(3);
  });
  it("Fix 3: 100÷7 = 14.286 (fraction first in Natural Display, as on the real one)", () => {
    const s = run(["shift", "mode", "n6", "n3", ...digits("100"), "div", "n7", "eq"]);
    expect(shown(s)).toBe("100⁄7");
    expect(shown(press(s, "sd", "pupil"))).toBe("14.286");
  });
  it("Pol(√2, √2) gives r=2, θ=45", () => {
    const s = run(["shift", "add", "sqrt", "n2", "right", "shift", "rp", "sqrt", "n2", "right", "rp", "eq"]);
    expect(shown(s)).toBe("r=2, θ=45");
    expect(s.vars["X"]).toBe(2);
  });
  it("nPr and nCr: 10P4 = 5040, 10C4 = 210", () => {
    expect(run(["n1", "n0", "shift", "mul", "n4", "eq"]).value).toBe(5040);
    expect(run(["n1", "n0", "shift", "div", "n4", "eq"]).value).toBe(210);
  });
  it("(5+3)! = 40320 and |2−7|×2 = 10", () => {
    expect(run(["lp", "n5", "add", "n3", "rp", "shift", "inv", "eq"]).value).toBe(40320);
    expect(run(["abs", "n2", "sub", "n7", "right", "mul", "n2", "eq"]).value).toBe(10);
  });
  it("log▫▫: log₂16 = 4", () => {
    expect(run(["loga", "n2", "right", "n1", "n6", "eq"]).value).toBe(4);
  });
  it("divide by zero is Math ERROR, AC clears it", () => {
    const s = run(["n1", "div", "n0", "eq"]);
    expect(s.error).toBe("Math ERROR");
    expect(run(["ac"], s).error).toBeNull();
  });
});

describe("fx-85GT PLUS memory and history", () => {
  it("3+5 STO A = 8, then A×10 = 80", () => {
    const s = run(["n3", "add", "n5", "shift", "rcl", "neg"]);
    expect(s.vars["A"]).toBe(8);
    expect(run(["alpha", "neg", "mul", "n1", "n0", "eq"], s).value).toBe(80);
  });
  it("M+ and M−: 10×5 M+, 10+5 M− leaves M = 35", () => {
    const s = run(["n1", "n0", "mul", "n5", "mplus", "n1", "n0", "add", "n5", "shift", "mplus"]);
    expect(s.vars["M"]).toBe(35);
  });
  it("history scrolls back with ▲", () => {
    const s = run(["n1", "add", "n1", "eq", "n2", "add", "n2", "eq", "n3", "add", "n3", "eq", "up"]);
    expect(s.value).toBe(4);
    expect(run(["up"], s).value).toBe(2);
  });
  it("multi-statements: 3+3:3×3 shows 6 then 9", () => {
    const s = run(["n3", "add", "n3", "alpha", "cube", "n3", "mul", "n3", "eq"]);
    expect(s.value).toBe(6);
    expect(s.stmt).toBe(0);
    expect(run(["eq"], s).value).toBe(9);
  });
  it("CLR All resets memory", () => {
    const s = run(["n5", "shift", "rcl", "neg", "shift", "n9", "n3", "eq", "ac"]);
    expect(s.vars["A"]).toBe(0);
  });
});

describe("fx-85GT PLUS modes", () => {
  it("STAT 1-VAR with FREQ: mean 3, σx 1.154700538", () => {
    let s = run(["shift", "mode", "down", "n3", "n1", "mode", "n2", "n1"]);
    s = run(["n1", "eq", "n2", "eq", "n3", "eq", "n4", "eq", "n5", "eq", "up", "up", "up", "up", "up", "right", "n1", "eq", "n2", "eq", "n3", "eq", "n2", "eq", "n1", "eq"], s);
    const c = statCalc(s).vals;
    expect(c["x̄"]).toBe(3);
    expect(c["σx"]).toBeCloseTo(1.154700538, 9);
    const mean = run(["ac", "shift", "n1", "n4", "n2", "eq"], s);
    expect(mean.value).toBe(3);
  });
  it("STAT regression: linear r = 0.923, ln X r = 0.998, ŷ(160) = 8106.898", () => {
    let s = run(["mode", "n2", "n2"]);
    s = run([...digits("20"), "eq", ...digits("110"), "eq", ...digits("200"), "eq", ...digits("290"), "eq", "up", "up", "up", "up", "right",
      ...digits("3150"), "eq", ...digits("7310"), "eq", ...digits("8800"), "eq", ...digits("9310"), "eq"], s);
    expect(statCalc(s).vals["reg:r"]).toBeCloseTo(0.923, 3);
    s = run(["shift", "n1", "n1", "n4"], s);
    expect(s.stat.rows).toHaveLength(4);
    expect(statCalc(s).vals["reg:r"]).toBeCloseTo(0.998, 3);
    const y = run(["ac", ...digits("160"), "shift", "n1", "n5", "n5", "eq"], s);
    expect(y.value).toBeCloseTo(8106.898, 3);
  });
  it("TABLE f(x) = x² + 1/2 from −1 to 1 step 0.5", () => {
    const s = run(["mode", "n3", "alpha", "rp", "sq", "add", "frac", "n1", "down", "n2", "eq", "neg", "n1", "eq", "n1", "eq", "n0", "dot", "n5", "eq"]);
    expect(s.table.stage).toBe("show");
    const rows = tableRows(s);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toEqual(["-1", "1.5"]);
    expect(rows[2]).toEqual(["0", "0.5"]);
  });
  it("VERIF: 4√9 = 12 is TRUE", () => {
    const s = run(["mode", "n4", "n4", "sqrt", "n9", "right", "shift", "n2", "n1", "n1", "n2", "eq"]);
    expect(shown(s)).toBe("TRUE");
    expect(s.ans).toBe(1);
  });
  it("LineIO: 2⌟3 + 1⌟2 = 7⌟6", () => {
    const s = run(["shift", "mode", "n2", "n2", "frac", "n3", "add", "n1", "frac", "n2", "eq"]);
    expect(shown(s)).toBe("7⌟6");
  });
});
