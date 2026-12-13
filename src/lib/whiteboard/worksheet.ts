// Browser-side worksheet helpers: render PDF pages + text positions for upload, and cut questions out of page pictures.
import type { Piece, SheetPage } from "./worksheet-split";

export type RenderedPage = { jpeg: string; w: number; h: number; items: SheetPage["items"] };

export async function renderWorksheet(file: File, onProgress?: (n: number, t: number) => void): Promise<RenderedPage[]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const out: RenderedPage[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 30); n++) {
    const page = await pdf.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const k = Math.min(2, 1800 / Math.max(v1.width, v1.height));
    const vp = page.getViewport({ scale: k });
    const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: c } as never).promise;
    const tc = await page.getTextContent();
    const items = (tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[])
      .filter(i => i.str && i.str.trim() && i.transform)
      .map(i => ({ s: i.str!.slice(0, 400), x: Math.round(i.transform![4]!), y: Math.round(v1.height - i.transform![5]!), w: Math.round(i.width ?? 0), h: Math.round(i.height ?? 0) }))
      .slice(0, 4000);
    out.push({ jpeg: c.toDataURL("image/jpeg", 0.85), w: Math.round(v1.width), h: Math.round(v1.height), items });
    onProgress?.(n, pdf.numPages);
  }
  return out;
}

const imgCache = new Map<string, Promise<HTMLImageElement>>();
export function loadImage(url: string) {
  let p = imgCache.get(url);
  if (!p) {
    p = new Promise((res, rej) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = rej; i.src = url; });
    imgCache.set(url, p);
  }
  return p;
}

/** Stacks a question's pieces top-to-bottom into one picture (left-aligned, white background). */
export async function cropQuestion(pageUrls: string[], pieces: Piece[]): Promise<Blob> {
  const parts = await Promise.all(pieces.map(async pc => {
    const img = await loadImage(pageUrls[pc.page]!);
    const W = img.naturalWidth, H = img.naturalHeight;
    return { img, sx: pc.x * W, sy: pc.y * H, sw: Math.max(1, pc.w * W), sh: Math.max(1, pc.h * H) };
  }));
  const gap = 12;
  const w = Math.ceil(Math.max(...parts.map(p => p.sw)));
  const h = Math.ceil(parts.reduce((a, p) => a + p.sh, 0) + gap * (parts.length - 1));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
  let y = 0;
  for (const p of parts) { ctx.drawImage(p.img, p.sx, p.sy, p.sw, p.sh, 0, y, p.sw, p.sh); y += p.sh + gap; }
  return await new Promise<Blob>((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("crop failed")), "image/png"));
}
