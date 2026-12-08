/**
 * Render an automatic resume (shared/src/autoresume.ts) to a one-page PDF laid out like the user's own
 * resume (shared/src/resumelayout.ts): their typeface (Latin Modern for LaTeX resumes, Carlito for
 * Calibri, else the closest standard font), sizes, spacing, indents, heading case and rules, entry
 * headers, education and skills layout, bullet glyph and section order. Real text, ATS-readable.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import {
  contactLines,
  fontKey,
  layoutEntry,
  sectionHeading,
  skillRows,
  type AutoResume,
  type AutoResumeEntry,
  type FontKey,
  type HeaderLine,
  type ResumeStyle,
  type Span,
} from "../../shared/src/index";

const INK = "#111111";
const MUTED = "#444444";

interface Faces {
  regular: string;
  bold: string;
  italic: string;
  boldItalic: string;
}

const STANDARD: Record<"times" | "helvetica", Faces> = {
  times: { regular: "Times-Roman", bold: "Times-Bold", italic: "Times-Italic", boldItalic: "Times-BoldItalic" },
  helvetica: { regular: "Helvetica", bold: "Helvetica-Bold", italic: "Helvetica-Oblique", boldItalic: "Helvetica-BoldOblique" },
};
const FILES: Record<"latin-modern" | "carlito", Faces> = {
  "latin-modern": { regular: "lmroman10-regular.otf", bold: "lmroman10-bold.otf", italic: "lmroman10-italic.otf", boldItalic: "lmroman10-bolditalic.otf" },
  carlito: { regular: "Carlito-Regular.ttf", bold: "Carlito-Bold.ttf", italic: "Carlito-Italic.ttf", boldItalic: "Carlito-BoldItalic.ttf" },
};

/** functions/fonts, next to lib/ when deployed and next to src/ in tests. */
function fontDir(): string | null {
  for (const d of [join(__dirname, "..", "fonts"), join(__dirname, "..", "..", "fonts"), join(process.cwd(), "fonts")]) if (existsSync(join(d, FILES.carlito.regular))) return d;
  return null;
}

/** Register the user's typeface on this document (bundled file), or fall back to a standard PDF font. */
function faces(doc: PDFKit.PDFDocument, st: ResumeStyle): Faces {
  const key: FontKey = fontKey(st);
  if (key === "times" || key === "helvetica") return STANDARD[key];
  const dir = fontDir();
  if (!dir) return st.serif ? STANDARD.times : STANDARD.helvetica;
  const files = FILES[key];
  const out = {} as Faces;
  for (const k of Object.keys(files) as (keyof Faces)[]) {
    const name = `${key}-${k}`;
    doc.registerFont(name, join(dir, files[k]));
    out[k] = name;
  }
  return out;
}

export function resumePdf(r: AutoResume): Promise<Buffer> {
  return renderResume(r).then((x) => x.pdf);
}

/** Render and report whether everything fit on the page. */
export function renderResume(r: AutoResume): Promise<{ pdf: Buffer; overflow: boolean }> {
  let overflow = false;
  const st = r.style;
  const margin = st.margin * 72;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margins: { top: margin, bottom: margin, left: margin, right: margin }, info: { Title: `${r.contact.name}: resume`, Author: r.contact.name } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve({ pdf: Buffer.concat(chunks), overflow }));
    doc.on("error", reject);
    const font = faces(doc, st);
    const face = (s: { bold?: boolean; italic?: boolean }) => (s.bold && s.italic ? font.boldItalic : s.bold ? font.bold : s.italic ? font.italic : font.regular);
    // Standard fonts can't draw every glyph; fall back to a plain bullet for unusual ones.
    const bullet = /^[•\-*–·]$/.test(st.bullet) ? st.bullet : "•";
    const width = doc.page.width - margin * 2;
    const bottom = doc.page.height - margin;
    const body = st.bodySize;
    const fits = (h: number) => {
      const ok = doc.y + h <= bottom;
      if (!ok) overflow = true;
      return ok;
    };
    /** Line gap that gives the user's line height in this font. */
    const gapFor = (f: string, size: number) => {
      doc.font(f).fontSize(size);
      // Can be negative: fonts like Latin Modern have a tall built-in line height.
      return size * st.lineHeight - doc.currentLineHeight(true);
    };
    const x0 = margin + st.entryIndent;
    const w0 = width - st.entryIndent;

    // Name and contact
    doc.font(st.nameBold ? font.bold : font.regular).fontSize(st.nameSize).fillColor(INK);
    const name = r.contact.name || " ";
    doc.text(st.nameUpper ? name.toUpperCase() : name, margin, doc.y, { width, align: st.nameAlign, characterSpacing: st.nameUpper ? 0.3 : 0 });
    doc.y += st.nameSize * 0.1;
    for (const line of contactLines(r.contact, st)) {
      doc.font(font.regular).fontSize(body).fillColor(st.source === "uploaded" ? INK : MUTED).text(line, margin, doc.y, { width, align: st.nameAlign, lineGap: gapFor(font.regular, body) });
    }
    doc.y += body * 0.2;

    const heading = (label: string) => {
      if (!fits(st.headingSize * 3)) return false;
      doc.y += body * 0.45;
      doc.font(st.headingBold ? font.bold : font.regular).fontSize(st.headingSize).fillColor(INK);
      doc.text(label, margin, doc.y, { width, characterSpacing: 0.3 });
      if (st.headingRule) {
        const y = doc.y + 0.5;
        doc.moveTo(margin, y).lineTo(margin + width, y).lineWidth(st.source === "uploaded" ? 0.5 : 0.6).strokeColor(st.source === "uploaded" ? INK : "#888888").stroke();
      }
      doc.y += body * 0.4;
      return true;
    };

    /** One header row: spans on the left (mixed bold/italic), text on the right. */
    const row = (l: HeaderLine) => {
      const y = doc.y;
      let rightW = 0;
      if (l.right) {
        const f = face({ bold: st.datesBold && !l.rightItalic, italic: l.rightItalic });
        doc.font(f).fontSize(body).fillColor(INK);
        rightW = doc.widthOfString(l.right) + 1;
        doc.text(l.right, x0 + w0 - rightW, y, { width: rightW, lineBreak: false });
      }
      const spans = l.left.filter((s) => s.text);
      if (!spans.length) {
        doc.y = y + body * st.lineHeight;
        return;
      }
      doc.x = x0;
      doc.y = y;
      spans.forEach((s: Span, i) => {
        const last = i === spans.length - 1;
        doc.font(face(s)).fontSize(body).fillColor(s.muted ? MUTED : INK);
        const opts: PDFKit.Mixins.TextOptions = { continued: !last, lineGap: gapFor(face(s), body), ...(s.href ? { link: s.href } : {}) };
        if (i === 0) doc.text(s.text, x0, y, { ...opts, width: w0 - rightW - 8 });
        else doc.text(s.text, opts);
      });
      doc.x = margin;
    };

    const entry = (e: AutoResumeEntry) => {
      const lay = layoutEntry({ kind: e.kind, title: e.title, org: e.org, location: e.location, start: e.start, end: e.end, links: e.links, lines: e.lines }, st);
      if (!fits(body * st.lineHeight * (lay.lines.length + Math.min(1, lay.bullets.length)))) return;
      for (const l of lay.lines) row(l);
      for (const { text } of lay.bullets) {
        const gap = gapFor(font.regular, body);
        const tw = w0 - st.bulletIndent;
        doc.font(font.regular).fontSize(body);
        const h = doc.heightOfString(text, { width: tw, lineGap: gap, align: st.justify ? "justify" : "left" });
        if (!fits(h)) break;
        const y = doc.y;
        doc.fillColor(INK).text(bullet, x0 + st.bulletOffset, y, { width: Math.max(6, st.bulletIndent - st.bulletOffset), lineBreak: false });
        doc.text(text, x0 + st.bulletIndent, y, { width: tw, lineGap: gap, align: st.justify ? "justify" : "left" });
      }
      doc.y += body * 0.25;
    };

    for (const key of st.sectionOrder) {
      if (key === "skills") {
        const rows = skillRows(r.skills, st, r.jobSkills ?? r.skills);
        if (!rows.length || !heading(sectionHeading("skills", st))) continue;
        const gap = gapFor(font.regular, body);
        if (!rows[0].label) {
          doc.font(font.regular).fontSize(body).fillColor(INK).text(rows[0].text, x0, doc.y, { width: w0, lineGap: gap });
          continue;
        }
        doc.font(font.bold).fontSize(body);
        const labelW = Math.max(...rows.map((x) => doc.widthOfString(x.label))) + body * 1.4;
        for (const x of rows) {
          doc.font(font.regular).fontSize(body);
          const h = doc.heightOfString(x.text, { width: w0 - labelW, lineGap: gap });
          if (!fits(h)) break;
          const y = doc.y;
          doc.font(font.bold).fillColor(INK).text(x.label, x0, y, { width: labelW, lineBreak: false });
          doc.font(font.regular).text(x.text, x0 + labelW, y, { width: w0 - labelW, lineGap: gap });
        }
        continue;
      }
      const list = key === "experience" ? r.experience : key === "project" ? r.projects : r.education;
      if (!list.length) continue;
      if (!heading(sectionHeading(key, st))) break;
      list.forEach(entry);
    }
    doc.end();
  });
}
