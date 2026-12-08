/**
 * Read a Word (.docx) resume into the same positioned text a PDF gives (runs, heading rules, links), so
 * one detector reads the look of both. Paragraphs are laid out on a page the way Word would, closely
 * enough for detection: fonts (including theme fonts and style inheritance), sizes, bold/italic, caps,
 * alignment, indents, bullets from the numbering definitions, tab-aligned dates, two-column table rows,
 * paragraph borders (heading rules), spacing, wrapping and hyperlinks.
 */
import type { PdfLink, PdfRule, PdfRun } from "./resumedetect";
import { unzip } from "./unzip";

interface RProps {
  font?: string;
  fontTheme?: string;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  caps?: boolean;
}

interface PProps {
  jc?: string;
  left?: number;
  hanging?: number;
  firstLine?: number;
  before?: number;
  after?: number;
  line?: number;
  lineRule?: string;
  borderBottom?: boolean;
  borderTop?: boolean;
  numId?: string;
  ilvl?: number;
  rightTab?: boolean;
}

interface Style {
  basedOn?: string;
  p: PProps;
  r: RProps;
}

interface Seg {
  text: string;
  r: RProps;
  link?: string;
  tab?: boolean;
}

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");

const attr = (tag: string, name: string): string | undefined => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
/** First element `<w:name .../>` or `<w:name ...>`: its opening tag. */
const tagOf = (xml: string, name: string): string | undefined => xml.match(new RegExp(`<w:${name}\\b[^>]*>`))?.[0];
const onOff = (xml: string, name: string): boolean | undefined => {
  const t = tagOf(xml, name);
  if (!t) return undefined;
  const v = attr(t, "w:val");
  return !(v === "0" || v === "false" || v === "none");
};
const num = (v: string | undefined) => (v === undefined || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v));

/** Inner XML of the first `<w:name>...</w:name>` (no nesting of the same name inside, true for pPr/rPr). */
function inner(xml: string, name: string): string {
  const m = xml.match(new RegExp(`<w:${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</w:${name}>)`));
  return m?.[1] ?? "";
}

/** Top-level `<w:name>` elements among `names`, respecting nesting (tables in tables, etc.). */
function topLevel(xml: string, names: string[]): { name: string; xml: string }[] {
  const re = new RegExp(`<(/?)w:(${names.join("|")})\\b[^>]*?(/?)>`, "g");
  const out: { name: string; xml: string }[] = [];
  let depth = 0;
  let start = 0;
  let open = "";
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const [whole, close, name, self] = m;
    if (self) {
      if (depth === 0) out.push({ name, xml: whole });
      continue;
    }
    if (!close) {
      if (depth === 0) {
        start = m.index;
        open = name;
      }
      if (name === open) depth++;
    } else if (name === open) {
      depth--;
      if (depth === 0) out.push({ name, xml: xml.slice(start, m.index + whole.length) });
    }
  }
  return out;
}

function readRProps(rPr: string): RProps {
  const fonts = tagOf(rPr, "rFonts");
  const sz = tagOf(rPr, "sz");
  return {
    font: fonts ? (attr(fonts, "w:ascii") ?? attr(fonts, "w:hAnsi")) : undefined,
    fontTheme: fonts ? (attr(fonts, "w:asciiTheme") ?? attr(fonts, "w:hAnsiTheme")) : undefined,
    size: sz ? num(attr(sz, "w:val"))! / 2 : undefined,
    bold: onOff(rPr, "b"),
    italic: onOff(rPr, "i"),
    caps: onOff(rPr, "caps"),
  };
}

function readPProps(pPr: string): PProps {
  const ind = tagOf(pPr, "ind");
  const sp = tagOf(pPr, "spacing");
  const jc = tagOf(pPr, "jc");
  const bdr = inner(pPr, "pBdr");
  const numPr = inner(pPr, "numPr");
  const tabs = inner(pPr, "tabs");
  const tw = (v: string | undefined) => (num(v) === undefined ? undefined : num(v)! / 20);
  const out: PProps = {
    jc: jc ? attr(jc, "w:val") : undefined,
    left: ind ? tw(attr(ind, "w:left") ?? attr(ind, "w:start")) : undefined,
    hanging: ind ? tw(attr(ind, "w:hanging")) : undefined,
    firstLine: ind ? tw(attr(ind, "w:firstLine")) : undefined,
    before: sp ? tw(attr(sp, "w:before")) : undefined,
    after: sp ? tw(attr(sp, "w:after")) : undefined,
    line: sp ? num(attr(sp, "w:line")) : undefined,
    lineRule: sp ? attr(sp, "w:lineRule") : undefined,
    borderBottom: bdr ? /<w:bottom\b(?![^>]*w:val="(?:nil|none)")/.test(bdr) : undefined,
    borderTop: bdr ? /<w:top\b(?![^>]*w:val="(?:nil|none)")/.test(bdr) : undefined,
    rightTab: tabs ? /w:val="(right|end)"/.test(tabs) : undefined,
  };
  if (numPr) {
    const id = tagOf(numPr, "numId");
    const lvl = tagOf(numPr, "ilvl");
    out.numId = id ? attr(id, "w:val") : undefined;
    out.ilvl = lvl ? (num(attr(lvl, "w:val")) ?? 0) : 0;
  }
  return out;
}

const merge = <T extends object>(...xs: (T | undefined)[]): T => {
  const out = {} as T;
  for (const x of xs) if (x) for (const [k, v] of Object.entries(x)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
};

interface Doc {
  styles: Map<string, Style>;
  defaultP: PProps;
  defaultR: RProps;
  normal?: string;
  theme: { minor: string; major: string };
  bullets: Map<string, { text: string; left?: number; hanging?: number }>;
  rels: Map<string, string>;
}

function styleChain(doc: Doc, id: string | undefined, seen = new Set<string>()): Style[] {
  if (!id || seen.has(id)) return [];
  seen.add(id);
  const s = doc.styles.get(id);
  return s ? [...styleChain(doc, s.basedOn, seen), s] : [];
}

/** Bullet glyphs Word stores in symbol fonts, as the characters they show. */
function glyph(lvlText: string, fmt: string): string {
  if (fmt !== "bullet") return "•";
  const c = lvlText.trim();
  if (!c || /[]/.test(c)) return "•";
  if (c === "o") return "◦";
  if (c === "§") return "▪";
  return [...c][0];
}

function readDoc(files: Map<string, Uint8Array>): Doc {
  const text = (n: string) => (files.has(n) ? new TextDecoder().decode(files.get(n)) : "");
  const stylesXml = text("word/styles.xml");
  const styles = new Map<string, Style>();
  let normal: string | undefined;
  for (const m of stylesXml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = attr(m[1], "w:styleId");
    if (!id) continue;
    if (attr(m[1], "w:default") === "1" && attr(m[1], "w:type") === "paragraph") normal = id;
    const based = tagOf(m[2], "basedOn");
    styles.set(id, { basedOn: based ? attr(based, "w:val") : undefined, p: readPProps(inner(m[2], "pPr")), r: readRProps(inner(m[2], "rPr")) });
  }
  const defaults = inner(stylesXml, "docDefaults");
  const themeXml = text("word/theme/theme1.xml");
  const face = (kind: string) => themeXml.match(new RegExp(`<a:${kind}Font>[\\s\\S]*?<a:latin typeface="([^"]*)"`))?.[1] ?? "";
  // Numbering: numId -> abstractNum -> level text and indents.
  const numXml = text("word/numbering.xml");
  const abstract = new Map<string, string>();
  for (const m of numXml.matchAll(/<w:abstractNum\b([^>]*)>([\s\S]*?)<\/w:abstractNum>/g)) abstract.set(attr(m[1], "w:abstractNumId") ?? "", m[2]);
  const bullets = new Map<string, { text: string; left?: number; hanging?: number }>();
  for (const m of numXml.matchAll(/<w:num\b([^>]*)>([\s\S]*?)<\/w:num>/g)) {
    const numId = attr(m[1], "w:numId") ?? "";
    const absTag = tagOf(m[2], "abstractNumId");
    const abs = abstract.get(absTag ? (attr(absTag, "w:val") ?? "") : "") ?? "";
    for (const l of abs.matchAll(/<w:lvl\b([^>]*)>([\s\S]*?)<\/w:lvl>/g)) {
      const lt = tagOf(l[2], "lvlText");
      const fmt = tagOf(l[2], "numFmt");
      const p = readPProps(inner(l[2], "pPr"));
      bullets.set(`${numId}:${attr(l[1], "w:ilvl")}`, { text: glyph(unescape(lt ? (attr(lt, "w:val") ?? "") : ""), fmt ? (attr(fmt, "w:val") ?? "") : ""), left: p.left, hanging: p.hanging });
    }
  }
  const rels = new Map<string, string>();
  for (const m of text("word/_rels/document.xml.rels").matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = attr(m[1], "Id");
    const target = attr(m[1], "Target");
    if (id && target && /^(https?:|mailto:)/i.test(target)) rels.set(id, unescape(target));
  }
  return {
    styles,
    normal,
    defaultP: readPProps(inner(defaults, "pPrDefault")),
    defaultR: readRProps(inner(defaults, "rPrDefault")),
    theme: { minor: face("minor"), major: face("major") },
    bullets,
    rels,
  };
}

/** A paragraph's text pieces with their formatting (tabs kept as markers, field-code hyperlinks resolved). */
function segments(doc: Doc, pXml: string, baseR: RProps): Seg[] {
  const out: Seg[] = [];
  let fieldUrl: string | undefined;
  let inFieldResult = false;
  const runRe = /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
  const pushRun = (rXml: string, link?: string) => {
    const instr = rXml.match(/<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/)?.[1];
    if (instr && /HYPERLINK/.test(instr)) fieldUrl = instr.match(/HYPERLINK\s+"([^"]+)"/)?.[1];
    const fld = tagOf(rXml, "fldChar");
    if (fld) {
      const t = attr(fld, "w:fldCharType");
      if (t === "separate") inFieldResult = true;
      if (t === "end") {
        inFieldResult = false;
        fieldUrl = undefined;
      }
    }
    const rPr = inner(rXml, "rPr");
    const rStyle = tagOf(rPr, "rStyle");
    const r = merge<RProps>(baseR, ...styleChain(doc, rStyle ? attr(rStyle, "w:val") : undefined).map((s) => s.r), readRProps(rPr));
    const href = link ?? (inFieldResult ? fieldUrl : undefined);
    for (const piece of rXml.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|noBreakHyphen|softHyphen)\b[^>]*\/>|<w:sym\b([^>]*)\/>/g)) {
      if (piece[1] !== undefined) out.push({ text: unescape(piece[1]), r, link: href });
      else if (piece[2] === "tab") out.push({ text: "", r, tab: true });
      else if (piece[2] === "noBreakHyphen") out.push({ text: "-", r, link: href });
      else if (piece[2] === "br") out.push({ text: " ", r });
      else if (piece[3]) out.push({ text: "•", r });
    }
  };
  for (const m of pXml.matchAll(runRe)) {
    if (m[1] !== undefined) {
      const id = attr(m[1], "r:id");
      const anchor = id ? doc.rels.get(id) : undefined;
      for (const r of m[2].matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) pushRun(r[1], anchor);
    } else pushRun(m[3]);
  }
  return out;
}

const charW = (s: Seg) => (s.r.size ?? 11) * (s.r.bold ? 0.53 : 0.5);

export interface DocxLayout {
  runs: PdfRun[];
  rules: PdfRule[];
  links: PdfLink[];
  pageWidth: number;
}

/** Lay a .docx out as positioned runs (page 1 coordinates, origin bottom-left, like a PDF). */
export async function docxToRuns(data: Uint8Array): Promise<DocxLayout> {
  const files = await unzip(data, (n) => n.startsWith("word/"));
  const bodyXml = files.get("word/document.xml");
  if (!bodyXml) throw new Error("This doesn't look like a Word document.");
  const doc = readDoc(files);
  const xml = new TextDecoder().decode(bodyXml);
  const body = xml.match(/<w:body\b[^>]*>([\s\S]*)<\/w:body>/)?.[1] ?? "";
  const sect = (body.match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g) ?? []).pop() ?? "";
  const pg = tagOf(sect, "pgSz");
  const mar = tagOf(sect, "pgMar");
  const pageWidth = (num(pg && attr(pg, "w:w")) ?? 12240) / 20;
  const pageHeight = (num(pg && attr(pg, "w:h")) ?? 15840) / 20;
  const mLeft = (num(mar && attr(mar, "w:left")) ?? 1440) / 20;
  const mRight = (num(mar && attr(mar, "w:right")) ?? 1440) / 20;
  const mTop = (num(mar && attr(mar, "w:top")) ?? 1440) / 20;
  const contentRight = pageWidth - mRight;

  const runs: PdfRun[] = [];
  const rules: PdfRule[] = [];
  const links: PdfLink[] = [];
  let page = 1;
  let cursor = pageHeight - mTop;
  const fontName = (r: RProps) => {
    const base = r.font ?? (r.fontTheme ? (/major/i.test(r.fontTheme) ? doc.theme.major : doc.theme.minor) : "") ?? "";
    const suffix = r.bold && r.italic ? "-BoldItalic" : r.bold ? "-Bold" : r.italic ? "-Italic" : "";
    return (base || "Calibri") + suffix;
  };
  const emit = (segs: Seg[], x: number, y: number, size: number, opts: { right?: boolean; stretchTo?: number } = {}) => {
    const widths = segs.map((s) => s.text.length * charW(s));
    const total = widths.reduce((a, b) => a + b, 0);
    let cx = opts.right ? contentRight - total : x;
    segs.forEach((s, i) => {
      if (!s.text) return;
      const text = s.r.caps ? s.text.toUpperCase() : s.text;
      let w = widths[i];
      if (opts.stretchTo !== undefined && i === segs.length - 1) w = Math.max(w, opts.stretchTo - cx);
      runs.push({ str: text, x: cx, y, width: w, size, font: fontName(s.r), page });
      if (s.link) links.push({ page, url: s.link, rect: [cx, y - 2, cx + w, y + size] });
      cx += widths[i];
    });
  };

  /** Lay out one paragraph; `rightSegs` (a second table cell) goes on its first line, right-aligned. */
  const paragraph = (pXml: string, rightSegs: Seg[] = []) => {
    const pPr = inner(pXml, "pPr");
    const pStyle = tagOf(pPr, "pStyle");
    const chain = styleChain(doc, (pStyle ? attr(pStyle, "w:val") : undefined) ?? doc.normal);
    const p = merge<PProps>(doc.defaultP, ...chain.map((s) => s.p), readPProps(pPr));
    const baseR = merge<RProps>(doc.defaultR, ...chain.map((s) => s.r));
    let segs = segments(doc, pXml, baseR);
    const size = Math.max(...segs.map((s) => s.r.size ?? baseR.size ?? 11), baseR.size ?? 11);
    const lineH = p.lineRule === "exact" || p.lineRule === "atLeast" ? (p.line ?? 240) / 20 : size * 1.2 * ((p.line ?? 240) / 240);
    cursor -= p.before ?? 0;
    // Tabs: the text after the last tab is right-aligned (dates, locations) when it's short.
    let right: Seg[] = rightSegs;
    const lastTab = segs.map((s) => !!s.tab).lastIndexOf(true);
    if (lastTab >= 0) {
      const after = segs.slice(lastTab + 1);
      const afterLen = after.reduce((t, s) => t + s.text.length, 0);
      if (afterLen > 0 && (afterLen <= 45 || p.rightTab)) {
        right = [...after, ...right];
        segs = segs.slice(0, lastTab);
      }
    }
    segs = segs.map((s) => (s.tab ? { ...s, text: "   ", tab: false } : s));
    const textLen = segs.reduce((t, s) => t + s.text.length, 0);
    if (!textLen && !right.length) {
      cursor -= lineH + (p.after ?? 0);
      return;
    }
    // Bullet from the numbering definitions.
    const bullet = p.numId && p.numId !== "0" ? doc.bullets.get(`${p.numId}:${p.ilvl ?? 0}`) : undefined;
    const left = mLeft + (p.left ?? bullet?.left ?? 0);
    const hanging = p.hanging ?? bullet?.hanging ?? 0;
    const firstX = left - hanging + (p.firstLine ?? 0);
    // Wrap into lines of words.
    const avail = contentRight - left - (right.length ? right.reduce((t, s) => t + s.text.length * charW(s), 0) + 12 : 0);
    const lines: Seg[][] = [[]];
    let w = 0;
    for (const s of segs) {
      for (const word of s.text.split(/(?<= )/)) {
        const ww = word.length * charW(s);
        if (w + ww > avail && w > 0 && word.trim()) {
          lines.push([]);
          w = 0;
        }
        const line = lines[lines.length - 1];
        const prev = line[line.length - 1];
        if (prev && prev.r === s.r && prev.link === s.link) prev.text += word;
        else line.push({ ...s, text: word });
        w += ww;
      }
    }
    lines.forEach((line, i) => {
      const y = cursor - size;
      const trimmed = line.map((s, j) => (j === line.length - 1 ? { ...s, text: s.text.trimEnd() } : s));
      const width = trimmed.reduce((t, s) => t + s.text.length * charW(s), 0);
      let x = i === 0 && !bullet ? firstX : left;
      if (p.jc === "center") x = (mLeft + contentRight) / 2 - width / 2;
      if (p.jc === "right" || p.jc === "end") x = contentRight - width;
      if (i === 0 && bullet) emit([{ text: bullet.text, r: baseR }], left - hanging, y, size);
      const justify = p.jc === "both" && i < lines.length - 1;
      emit(trimmed, x, y, size, justify ? { stretchTo: contentRight } : {});
      if (i === 0 && right.length) emit(right, 0, y, size, { right: true });
      if (i === 0 && p.borderTop) rules.push({ page, y: y + size + 2, x1: mLeft, x2: contentRight });
      if (i === lines.length - 1 && p.borderBottom) rules.push({ page, y: y - size * 0.35, x1: mLeft, x2: contentRight });
      cursor -= lineH;
      if (cursor < size * 2) {
        page++;
        cursor = pageHeight - mTop;
      }
    });
    cursor -= p.after ?? 0;
  };

  const block = (x: string) => {
    for (const el of topLevel(x, ["p", "tbl", "sdt"])) {
      if (el.name === "p") paragraph(el.xml);
      else if (el.name === "sdt") block(inner(el.xml, "sdtContent"));
      else {
        // Table rows: the first cell's first paragraph on the left, the last cell's on the right (dates).
        for (const tr of topLevel(el.xml.replace(/^<w:tbl\b[^>]*>/, ""), ["tr"])) {
          const cells = topLevel(tr.xml.replace(/^<w:tr\b[^>]*>/, ""), ["tc"]).map((c) => topLevel(c.xml.replace(/^<w:tc\b[^>]*>/, ""), ["p"]).map((p) => p.xml));
          if (!cells.length) continue;
          const lastCell = cells.length > 1 ? cells[cells.length - 1] : [];
          const rightOf = (pXml: string | undefined) => (pXml ? segments(doc, pXml, merge<RProps>(doc.defaultR, ...styleChain(doc, doc.normal).map((s) => s.r))) : []);
          const first = cells[0];
          const rows = Math.max(first.length, lastCell.length);
          for (let i = 0; i < rows; i++) {
            const mid = cells.slice(1, -1).map((c) => c[i]).filter(Boolean);
            const leftXml = (first[i] ?? "<w:p/>").replace(/<\/w:p>$/, mid.map((m) => m.replace(/^<w:p\b[^>]*>|<\/w:p>$/g, "")).join("") + "</w:p>");
            paragraph(leftXml, rightOf(lastCell[i]).filter((s) => !s.tab));
          }
        }
      }
    }
  };
  block(body);
  return { runs, rules, links, pageWidth };
}
