import type { PdfLink, PdfRule, PdfRun } from "@earlybird/shared";

/** The parts of pdfjs this file uses (passed in, so the same code runs in the browser and in Node checks). */
type PdfJs = typeof import("pdfjs-dist");

type Matrix = [number, number, number, number, number, number];
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * Positioned text (with real font names), horizontal rules and link annotations from the first pages of
 * a PDF: everything needed to read the resume's text and its look.
 */
export async function extractPdf(pdfjs: PdfJs, data: Uint8Array, maxPages = 4): Promise<{ runs: PdfRun[]; rules: PdfRule[]; links: PdfLink[]; pageWidth: number }> {
  // fontExtraProperties keeps the real font names (e.g. "CMBX10", "Calibri-Bold"); without it they're lost.
  const pdf = await pdfjs.getDocument({ data, fontExtraProperties: true }).promise;
  const runs: PdfRun[] = [];
  const rules: PdfRule[] = [];
  const links: PdfLink[] = [];
  let pageWidth = 612;
  const OPS = pdfjs.OPS as Record<string, number>;
  for (let p = 1; p <= Math.min(pdf.numPages, maxPages); p++) {
    const page = await pdf.getPage(p);
    if (p === 1) pageWidth = page.getViewport({ scale: 1 }).width;
    const ops = await page.getOperatorList();
    // Horizontal lines: thin stroked paths or filled rectangles, in page coordinates.
    let ctm: Matrix = [1, 0, 0, 1, 0, 0];
    const stack: Matrix[] = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i] as unknown[];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.transform) ctm = mul(ctm, args as Matrix);
      else if (fn === OPS.constructPath) {
        const mm = args[2] as ArrayLike<number> | undefined;
        if (!mm || mm.length < 4) continue;
        const [x1, y1] = apply(ctm, mm[0], mm[1]);
        const [x2, y2] = apply(ctm, mm[2], mm[3]);
        if (Math.abs(y2 - y1) <= 2.5 && Math.abs(x2 - x1) > 20) rules.push({ page: p, y: (y1 + y2) / 2, x1: Math.min(x1, x2), x2: Math.max(x1, x2) });
      }
    }
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!("str" in item) || !item.str) continue;
      const [a, b, , , x, y] = item.transform as number[];
      let font = "";
      try {
        font = page.commonObjs.has(item.fontName) ? ((page.commonObjs.get(item.fontName) as { name?: string })?.name ?? "") : "";
      } catch {
        font = "";
      }
      runs.push({ str: item.str, x, y, width: item.width, size: Math.round(Math.hypot(a, b) * 100) / 100, font: font || content.styles[item.fontName]?.fontFamily || "", page: p });
    }
    const annots = (await page.getAnnotations().catch(() => [])) as { subtype?: string; url?: string; rect?: number[] }[];
    for (const an of annots) if (an.subtype === "Link" && an.url && an.rect) links.push({ page: p, url: an.url, rect: an.rect });
  }
  return { runs, rules, links, pageWidth };
}
