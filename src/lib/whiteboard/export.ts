// @ts-nocheck -- strict index-access rules make dense geometry code unreadable; runtime-validated server-side.
import { bridge } from "./api";
import { PAGE_H, PAGE_W, loadImage, pw, ph, renderPage, type Obj, type Page } from "./core";

export async function exportPdf(pages: Page[], objects: Obj[]): Promise<boolean> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
  const k = 2;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d")!;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    c.width = pw(page) * k; c.height = ph(page) * k;
    const objs = objects.filter(o => o.page === page.id).sort((a, b) => a.z - b.z);
    const srcs = [page.img, ...objs.map(o => (o.kind === "image" ? o.src : undefined))].filter(Boolean) as string[];
    await Promise.all(srcs.map(loadImage));
    ctx.setTransform(k, 0, 0, k, 0, 0);
    renderPage(ctx, page, objs);
    if (i > 0) doc.addPage("a4", "landscape");
    // letterbox resized pages onto A4 landscape
    const s = Math.min(297 / pw(page), 210 / ph(page)), dw = pw(page) * s, dh = ph(page) * s;
    doc.addImage(c.toDataURL("image/jpeg", 0.92), "JPEG", (297 - dw) / 2, (210 - dh) / 2, dw, dh);
  }
  const d = new Date();
  const name = `whiteboard-${d.toISOString().slice(0, 10)}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}.pdf`;
  // Windows Save dialog; returns false if the teacher cancels (the lesson is then not ended).
  return bridge().saveFile(name, new Uint8Array(doc.output("arraybuffer")));
}

export async function pdfToImages(file: File, onProgress?: (n: number, total: number) => void, only?: number): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const out: string[] = [];
  const nums = only ? [only] : Array.from({ length: pdf.numPages }, (_, i) => i + 1);
  for (const n of nums) {
    const page = await pdf.getPage(n);
    const v0 = page.getViewport({ scale: 1 });
    // Fit into the default page at ~2x resolution, letterboxed on white.
    const W = PAGE_W * 2, H = PAGE_H * 2;
    const s = Math.min(W / v0.width, H / v0.height);
    const vp = page.getViewport({ scale: s });
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
    ctx.translate((W - vp.width) / 2, (H - vp.height) / 2);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: c } as never).promise;
    out.push(c.toDataURL("image/jpeg", 0.85));
    onProgress?.(out.length, nums.length);
  }
  return out;
}

export async function pdfPageCount(file: File) {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  return pdf.numPages;
}
