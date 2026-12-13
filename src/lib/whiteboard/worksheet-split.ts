/**
 * Splits a worksheet into questions from the PDF's own text layer (no AI needed for typed worksheets).
 * Built around White Rose style sheets: landscape pages in two halves, a bare number to the left of each
 * question, a)/b)/c) parts, and questions that carry on into the next half or page.
 * Coordinates are PDF points with y measured from the top of the page (baseline of the text).
 */
export type TextItem = { s: string; x: number; y: number; w: number; h: number };
export type SheetPage = { w: number; h: number; items: TextItem[] };
export type Piece = { page: number; x: number; y: number; w: number; h: number }; // fractions of the page, 0..1
export type Question = { number: string; parts: string[]; pieces: Piece[] };

type Col = { page: number; x0: number; x1: number; items: TextItem[] };

const isFooter = (t: TextItem) => /©|White Rose/i.test(t.s);

function columns(p: SheetPage, page: number): Col[] {
  const items = p.items.filter(t => t.s.trim() && !isFooter(t));
  const mid = p.w / 2;
  const twoUp = p.w > p.h && items.some(t => t.x < mid - 40) && items.some(t => t.x > mid + 20);
  if (!twoUp) return [{ page, x0: 0, x1: p.w, items }];
  return [
    { page, x0: 0, x1: mid, items: items.filter(t => t.x < mid) },
    { page, x0: mid, x1: p.w, items: items.filter(t => t.x >= mid) },
  ];
}

/** A bare 1–2 digit number at the far left of its column with question text just to its right. */
function markers(c: Col): TextItem[] {
  const body = c.items.filter(t => t.h < 16);
  if (!body.length) return [];
  const left = Math.min(...body.map(t => t.x));
  // Question numbers sit alone in a left gutter: nothing but other bare numbers reaches that far left.
  const gutter = body.filter(t => t.x <= left + 8);
  if (gutter.some(t => !/^\d{1,2}$/.test(t.s.trim()))) {
    return gutter.filter(t => /^\d{1,2}$/.test(t.s.trim()) &&
      body.some(o => o !== t && Math.abs(o.y - t.y) < 3 && o.x > t.x + 10 && o.x < t.x + 60 && /[A-Za-z]/.test(o.s)));
  }
  return gutter.filter(t => /^\d{1,2}$/.test(t.s.trim()));
}

export function splitWorksheet(pages: SheetPage[]): Question[] {
  const qs: Question[] = [];
  pages.forEach((p, pi) => {
    for (const c of columns(p, pi)) {
      // Only cut above a copyright line in the half that has one; otherwise run to the page edge so answer boxes stay whole.
      const feet = p.items.filter(t => isFooter(t) && t.x >= c.x0 - 1 && t.x < c.x1);
      const footerY = feet.length ? Math.min(...feet.map(t => t.y - t.h - 4)) : p.h - 6;
      const ms = markers(c).sort((a, b) => a.y - b.y);
      const body = c.items.filter(t => t.h < 16);
      const textX = body.length ? Math.min(...body.map(t => t.x)) : c.x0;
      const textR = body.length ? Math.max(...body.map(t => t.x + t.w)) : c.x1;
      const x0 = Math.max(c.x0, textX - 20);
      const x1 = Math.min(c.x1, Math.max(textR + 24, c.x0 + (c.x1 - c.x0) * 0.955));
      const title = c.items.filter(t => t.h >= 16);
      const topY = Math.max(16, title.length ? Math.max(...title.map(t => t.y)) + 18 : (body.length ? Math.min(...body.map(t => t.y)) - 40 : 16));
      const piece = (y0: number, y1: number): Piece | null => {
        const a = Math.max(topY, y0), b = Math.min(footerY, y1);
        if (b - a < 24) return null;
        return { page: pi, x: x0 / p.w, y: a / p.h, w: (x1 - x0) / p.w, h: (b - a) / p.h };
      };
      // Content above the first number continues the previous question (e.g. Q3 b) at the top of the right half).
      const firstY = ms.length ? ms[0]!.y - 30 : footerY;
      const carried = body.filter(t => t.y < firstY && t.y > topY - 4);
      if (carried.length && qs.length) {
        const pc = piece(topY - 4, firstY);
        const prev = qs[qs.length - 1]!;
        if (pc) { prev.pieces.push(pc); prev.parts.push(...partsIn(carried)); }
      }
      ms.forEach((m, i) => {
        const y0 = m.y - 30, y1 = i + 1 < ms.length ? ms[i + 1]!.y - 30 : footerY;
        const pc = piece(y0, y1);
        const inside = body.filter(t => t.y >= m.y - 2 && t.y < y1);
        qs.push({ number: m.s.trim(), parts: partsIn(inside), pieces: pc ? [pc] : [] });
      });
    }
  });
  return qs.filter(q => q.pieces.length).map(q => ({ ...q, parts: [...new Set(q.parts)].sort() }));
}

function partsIn(items: TextItem[]): string[] {
  return [...new Set(items.map(t => t.s.trim()).filter(s => /^[a-h]\)$/.test(s)).map(s => s[0]!))];
}
