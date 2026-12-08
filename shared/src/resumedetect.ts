/**
 * Read the look and layout of an uploaded resume from its positioned text (as a PDF reader gives it):
 * fonts, sizes, margins, heading style and rules, how each entry's header is arranged, how education and
 * skills are laid out, bullets and spacing. Pure (no PDF library here), so it is tested with real runs.
 */
import { DEFAULT_RESUME_STYLE, normalizeStyle, type DateFormat, type ResumeStyle, type SectionKey, type SkillGroup } from "./resumestyle";

export interface PdfRun {
  str: string;
  /** Left edge and baseline, in points from the page's bottom-left. */
  x: number;
  y: number;
  width: number;
  size: number;
  /** Real font name, e.g. "ABCDEF+CMBX10" or "Calibri-Bold". */
  font: string;
  page: number;
}

/** A horizontal line drawn on the page (heading rules). */
export interface PdfRule {
  page: number;
  y: number;
  x1: number;
  x2: number;
}

export interface PdfLink {
  page: number;
  url: string;
  /** [x1, y1, x2, y2] */
  rect: number[];
}

interface Line {
  page: number;
  y: number;
  runs: PdfRun[];
  text: string;
  x: number;
  right: number;
  size: number;
  /** What the line is: name/contact block, section heading, entry header, bullet, or a bullet's wrapped line. */
  kind: "top" | "heading" | "header" | "bullet" | "cont";
  /** A bullet drawn as a character (vs. a list marker that isn't in the text). */
  glyph: boolean;
}

const isBold = (f: string) => /bold|black|heavy|semibold|demi|cmbx|cmb\d|lmroman\d*-?bold|[-,]bd\b/i.test(f);
const isItalic = (f: string) => /italic|oblique|cmti|cmsl|cmbxti|[-,]it\b|[-,]i$/i.test(f);
// Includes the private-use Symbol/Wingdings bullets Word writes ( U+F0B7,  U+F0A7, ...).
const BULLET_CHARS = /^[•●▪◦‣∙·■□➢➤►▸–—*\-\uF0B7\uF0A7\uF076\uF0D8\uF0FC\uF06E]$/;
const HEADING_RE =
  /^(work |professional |relevant |research )?experience$|^employment( history)?$|^(academic |personal |selected |technical |key )?projects?$|^education$|^(technical )?skills( & tools| and tools)?$|^technologies$|^summary$|^certifications?$|^leadership|^awards|^achievements$|^publications$|^activities$|^interests$|^volunteer/i;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}/\\d{4}|\\d{4}-\\d{2}|\\d{4})`;
const DATE_RE = new RegExp(`${DATE}|present|current`, "i");
const RANGE_RE = new RegExp(`(${DATE})(\\s*(?:-|–|—|to)\\s*)(${DATE}|present|current|now)`, "i");
const SCHOOL = /universit|college|institute|school|academy|polytechnic|iit\b|\bmit\b/i;
const DEGREE = /bachelor|master|b\.?s\.?c?\b|m\.?s\.?c?\b|b\.?tech|m\.?tech|b\.?e\.?\b|ph\.?d|associate|diploma|mba|doctor|minor|major/i;
const ROLE = /engineer|developer|intern|analyst|manager|scientist|designer|consultant|lead|assistant|associate|researcher|architect|specialist|administrator|technician|director|officer|coordinator|fellow|programmer|tutor|teaching|founder|sde\b|swe\b/i;
const LOCATION = /\b([A-Z][a-z]+,\s*[A-Z]{2}|Remote|Hybrid|[A-Z][a-z]+,\s*(India|USA|UK|Canada|Germany))\b/;

/** "ABCDEF+Calibri-Bold" -> "Calibri"; "TimesNewRomanPSMT" -> "Times New Roman"; "CMR10" -> "Latin Modern Roman". */
export function cleanFontName(name: string): string {
  let n = name.replace(/^[A-Z]{6}\+/, "");
  if (/^(CM[A-Z]*\d+|LMRoman|LMSans|SFRM|SFBX|SFTI)/i.test(n)) return /^LMSans/i.test(n) ? "Latin Modern Sans" : "Latin Modern Roman";
  n = n.replace(/[-,](Bold|Italic|Oblique|Regular|Light|Medium|Semibold|SemiBold|Black|BoldItalic|BoldMT|MT|PSMT|PS|Roman).*$/i, "");
  n = n.replace(/(PSMT|MT|PS)$/, "");
  if (/^TimesNewRoman|^Times/i.test(n)) return "Times New Roman";
  if (/^Arial/i.test(n)) return "Arial";
  if (/^(sans-serif|serif|monospace|g_d\d+_f\d+)$/i.test(n)) return "";
  return n.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
}

function groupLines(runs: PdfRun[]): Line[] {
  const out: Line[] = [];
  const sorted = [...runs].filter((r) => r.str.trim()).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  for (const r of sorted) {
    const line = out.find((l) => l.page === r.page && Math.abs(l.y - r.y) <= Math.max(2, r.size * 0.3));
    if (line) line.runs.push(r);
    else out.push({ page: r.page, y: r.y, runs: [r], text: "", x: 0, right: 0, size: 0, kind: "header", glyph: false });
  }
  for (const l of out) {
    l.runs.sort((a, b) => a.x - b.x);
    l.text = joinRuns(l.runs);
    l.x = l.runs[0].x;
    l.right = Math.max(...l.runs.map((r) => r.x + r.width));
    l.size = Math.max(...l.runs.map((r) => r.size));
  }
  return classify(out.sort((a, b) => a.page - b.page || b.y - a.y));
}

/** Where a bullet's text starts (after its glyph). */
function textStart(l: Line): number {
  if (l.runs.length > 1 && BULLET_CHARS.test(l.runs[0].str.trim())) return l.runs[1].x;
  return l.x + l.size;
}

/**
 * Label each line. Bullets are recognised by their glyph, or (when the list marker isn't part of the text)
 * by being indented past the entry's header. A line at the bullet's text position continues that bullet:
 * always when bullets have glyphs, otherwise only if the line before it ran to the right edge.
 */
function classify(lines: Line[]): Line[] {
  if (!lines.length) return lines;
  const edge = Math.max(...lines.map((l) => l.right));
  const left = Math.min(...lines.map((l) => l.x));
  const tol = Math.max(18, (edge - left) * 0.07);
  let seenHeading = false;
  let headerX: number | null = null;
  let bulletX: number | null = null;
  let glyphMode = false;
  let prev: Line | null = null;
  for (const l of lines) {
    l.glyph = false;
    if (isHeading(l)) {
      l.kind = "heading";
      seenHeading = true;
      headerX = bulletX = null;
    } else if (!seenHeading) l.kind = "top";
    else if (startsWithBullet(l)) {
      l.kind = "bullet";
      l.glyph = glyphMode = true;
      bulletX = textStart(l);
    } else if (bulletX !== null && prev && prev.page === l.page && Math.abs(l.x - bulletX) <= 3 && !RANGE_RE.test(l.text)) {
      // Without glyphs: a new bullet unless the line before ran to the edge mid-sentence.
      const sentenceEnded = /[.!?;]$/.test(prev.text) && /^[A-Z]/.test(l.text);
      l.kind = glyphMode || (prev.right >= edge - tol && !sentenceEnded) ? "cont" : "bullet";
    } else if (headerX !== null && l.x > headerX + 6) {
      l.kind = "bullet";
      glyphMode = false;
      bulletX = l.x;
    } else {
      l.kind = "header";
      headerX = l.x;
      bulletX = null;
    }
    prev = l;
  }
  return lines;
}

/** Join runs on one line: a space where there's a gap, three where there's a wide gap (right-aligned dates). */
function joinRuns(runs: PdfRun[]): string {
  let s = "";
  let end = -1;
  for (const r of runs) {
    if (s) {
      const gap = r.x - end;
      if (gap > r.size * 2) s = s.trimEnd() + "   ";
      else if (gap > r.size * 0.15 && !s.endsWith(" ") && !r.str.startsWith(" ")) s += " ";
    }
    s += r.str;
    end = r.x + r.width;
  }
  return s.replace(/[ \t]+$/g, "");
}

const isHeading = (l: Line) => l.text.length <= 40 && HEADING_RE.test(l.text.replace(/[:|]+$/, "").trim());
const headingKind = (t: string): SectionKey | null => {
  const s = t.toLowerCase();
  return /experience|employment/.test(s) ? "experience" : /project/.test(s) ? "project" : /education/.test(s) ? "education" : /skill|technolog/.test(s) ? "skills" : null;
};
const startsWithBullet = (l: Line) => BULLET_CHARS.test(l.runs[0].str.trim()) || /^[•●▪◦‣∙·■□➢➤►▸]\s/.test(l.text);
const top = <K>(m: Map<K, number>): K | undefined => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * Text of the resume, one logical line per line: rows are split by position (not only by the PDF's own
 * line breaks), wrapped bullet lines are joined back onto their bullet, and LaTeX hyphenation is undone.
 */
export function runsToText(runs: PdfRun[]): string {
  const lines = groupLines(runs);
  const out: string[] = [];
  let lastPage = 1;
  for (const l of lines) {
    if (l.page !== lastPage) {
      out.push("");
      lastPage = l.page;
    }
    if (l.kind === "cont" && out.length) {
      const prev = out[out.length - 1];
      out[out.length - 1] = /[a-z]-$/.test(prev) && /^[a-z]/.test(l.text) ? prev.slice(0, -1) + l.text : `${prev} ${l.text}`;
      continue;
    }
    if (l.kind === "bullet" && !l.glyph) {
      out.push(`• ${l.text.replace(/^[\uF000-\uF0FF]\s*/, "")}`);
      continue;
    }
    out.push(l.glyph ? l.text.replace(/^[\uF000-\uF0FF]/, "•") : l.text);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Labelled skill rows ("Languages  Python, SQL" or "Languages: Python, SQL"), items split at top-level commas. */
function skillGroups(lines: Line[]): SkillGroup[] {
  const groups: SkillGroup[] = [];
  for (const l of lines) {
    let label = "";
    const boldRuns: PdfRun[] = [];
    let i = 0;
    while (i < l.runs.length && isBold(l.runs[i].font)) boldRuns.push(l.runs[i++]);
    let rest = joinRuns(l.runs.slice(i));
    const boldPrefix = boldRuns.length ? [joinRuns(boldRuns)] : [];
    const colon = l.text.match(/^([^:]{2,30}):\s*(.+)$/);
    if (colon) [label, rest] = [colon[1], colon[2]];
    else if (boldPrefix.length && rest) label = boldPrefix.join(" ");
    else {
      const gap = l.text.match(/^(.{2,30}?)\s{3,}(.+)$/);
      if (gap && !gap[1].includes(",")) [label, rest] = [gap[1], gap[2]];
    }
    label = label.replace(/[:\s]+$/, "").trim();
    rest = rest.replace(/\s+/g, " ").trim();
    if (!label && groups.length) {
      groups[groups.length - 1].items.push(...splitItems(l.text));
      continue;
    }
    if (label && rest) groups.push({ label, items: splitItems(rest) });
  }
  return groups.filter((g) => g.items.length);
}

function splitItems(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if ((ch === "," || ch === ";") && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** Split an entry's header text into its two parts at the separator used ("Engineer - Acme", "Acme | Engineer"). */
function splitHeader(t: string): { a: string; b: string; sep: string } | null {
  for (const sep of [" - ", " – ", " — ", " | ", " at ", ", "]) {
    const i = t.indexOf(sep);
    if (i > 0) return { a: t.slice(0, i).trim(), b: t.slice(i + sep.length).trim(), sep };
  }
  return null;
}

export interface DetectedResume {
  style: ResumeStyle;
  /** Text with one logical line per line (wrapped bullets joined). */
  text: string;
  /** Links in the PDF and the header line they sit on (to give projects their [Code] link). */
  links: { line: string; url: string }[];
}

/** Read the style (and clean text) of a resume from its runs, drawn lines and link annotations. */
export function detectResume(runs: PdfRun[], rules: PdfRule[], pdfLinks: PdfLink[], pageWidth = 612): DetectedResume {
  const text = runsToText(runs);
  const linksOut = pdfLinks.flatMap((a) => {
    const line = groupLines(runs).find((l) => l.page === a.page && l.y >= a.rect[1] - 3 && l.y <= a.rect[3] + 1);
    return line ? [{ line: line.text, url: a.url }] : [];
  });
  const first = runs.filter((r) => r.page === 1);
  if (!first.length) return { style: { ...DEFAULT_RESUME_STYLE }, text, links: linksOut };
  const lines = groupLines(first);
  const pageRules = rules.filter((r) => r.page === 1 && r.x2 - r.x1 > pageWidth * 0.4);

  // Body: the font and size covering the most characters.
  const fontW = new Map<string, number>();
  const sizeW = new Map<number, number>();
  for (const r of first) {
    const fam = cleanFontName(r.font);
    if (fam) fontW.set(fam, (fontW.get(fam) ?? 0) + r.str.length);
    const sz = Math.round(r.size * 10) / 10;
    sizeW.set(sz, (sizeW.get(sz) ?? 0) + r.str.length);
  }
  const bodySize = top(sizeW) ?? DEFAULT_RESUME_STYLE.bodySize;
  const fontName = top(fontW) ?? "";

  // Name: the first line.
  const nameLine = lines[0];
  const nameText = nameLine.text;
  const nameMid = (nameLine.x + nameLine.right) / 2;
  const nameAlign = Math.abs(nameMid - pageWidth / 2) < pageWidth * 0.06 && nameLine.x > pageWidth * 0.15 ? "center" : "left";

  // Sections.
  const headingIdx = lines.map((l, i) => (isHeading(l) ? i : -1)).filter((i) => i >= 0);
  const heading = headingIdx.length ? lines[headingIdx[0]] : null;
  const order: SectionKey[] = [];
  const sectionLines = new Map<SectionKey, Line[]>();
  headingIdx.forEach((hi, n) => {
    const k = headingKind(lines[hi].text);
    const end = headingIdx[n + 1] ?? lines.length;
    if (k && !order.includes(k)) {
      order.push(k);
      sectionLines.set(k, lines.slice(hi + 1, end));
    }
  });
  const contact = lines.slice(1, headingIdx[0] ?? 4).filter((l) => l.size < nameLine.size);
  const contactText = contact.map((l) => l.text).join(" ");
  const contactSep = /\|/.test(contactText) ? " | " : /•/.test(contactText) ? " • " : /·/.test(contactText) ? " · " : /♦|◇|⋄/.test(contactText) ? " ♦ " : DEFAULT_RESUME_STYLE.contactSep;

  // Heading rules: a long horizontal line just under (or over) a heading.
  const headingRule = headingIdx.some((hi) => pageRules.some((r) => r.y < lines[hi].y + lines[hi].size && r.y > lines[hi].y - lines[hi].size * 1.2));

  // Margins and indents.
  const headingX = heading ? heading.x : Math.min(...first.map((r) => r.x));
  const bodyLines = [...sectionLines.values()].flat();
  const bulletLines = bodyLines.filter((l) => l.kind === "bullet");
  const glyphLines = bulletLines.filter((l) => l.glyph);
  const headerLines = bodyLines.filter((l) => l.kind === "header");
  const entryX = median(headerLines.map((l) => l.x));
  const glyphX = median(glyphLines.map((l) => l.x));
  const textX = median(bulletLines.map((l) => (l.glyph ? textStart(l) : l.x)));
  const baseX = Number.isFinite(entryX) ? Math.min(entryX, Number.isFinite(glyphX) ? glyphX : entryX) : headingX;

  // Justified text: lines that wrap onto a next line all end at the same right edge.
  const wrapRights: number[] = [];
  for (let i = 0; i + 1 < lines.length; i++) if (lines[i + 1].kind === "cont") wrapRights.push(lines[i].right);
  const maxRight = wrapRights.length ? Math.max(...wrapRights) : 0;
  const justify = wrapRights.length >= 3 && wrapRights.filter((r) => maxRight - r <= 2).length >= wrapRights.length * 0.8;

  // Line height: distance between a bullet's wrapped lines (or consecutive bullet lines).
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const b = lines[i];
    if (a.page === b.page && Math.abs(a.size - bodySize) < 0.6 && Math.abs(b.size - bodySize) < 0.6 && !isHeading(a) && !isHeading(b)) gaps.push(a.y - b.y);
  }
  const minGap = gaps.length ? Math.min(...gaps.filter((g) => g > bodySize * 0.9)) : NaN;

  // Entry headers per section.
  const headersOf = (k: SectionKey) => {
    const ls = sectionLines.get(k) ?? [];
    const groups: Line[][] = [];
    let cur: Line[] | null = null;
    const dated = (l: Line) => DATE_RE.test(lineRight(l, pageWidth));
    for (const l of ls) {
      // Bullets, and their wrapped lines, belong to the entry body.
      if (l.kind !== "header") {
        cur = null;
        continue;
      }
      // A second header line, unless both lines carry dates (then it's the next entry).
      if (cur && cur.length === 1 && !(dated(l) && dated(cur[0]))) {
        cur.push(l);
      } else {
        cur = [l];
        groups.push(cur);
      }
    }
    return groups;
  };
  const exp = headersOf("experience");
  const edu = headersOf("education");
  const proj = headersOf("project");

  const expLeft = exp.map((g) => lineLeft(g[0], pageWidth));
  const expTwoLine = exp.length > 0 && exp.filter((g) => g.length === 2).length * 2 > exp.length;
  const oneLine = expLeft.map(splitHeader).filter((x): x is NonNullable<typeof x> => !!x);
  const expSep = top(new Map(oneLine.map((x) => [x.sep, oneLine.filter((y) => y.sep === x.sep).length]))) ?? DEFAULT_RESUME_STYLE.expSep;
  const firstParts = expTwoLine ? expLeft : oneLine.map((x) => x.a);
  const roleFirst = firstParts.filter((t) => ROLE.test(t)).length;
  const expFirst = firstParts.length && roleFirst * 2 < firstParts.length ? "org" : "title";
  const orgBold = !expTwoLine && exp.some((g) => leftRuns(g[0], pageWidth).every((r) => isBold(r.font)));
  const subLines = [...exp, ...edu].filter((g) => g.length === 2).map((g) => g[1]);
  const subItalic = subLines.length > 0 && subLines.filter((l) => leftRuns(l, pageWidth).some((r) => isItalic(r.font))).length * 2 >= subLines.length;
  const subRights = subLines.filter((l) => rightRuns(l, pageWidth).length);
  const subRightItalic = subRights.length > 0 && subRights.filter((l) => rightRuns(l, pageWidth).every((r) => isItalic(r.font))).length * 2 >= subRights.length;
  const twoLineExp = exp.filter((g) => g.length === 2);
  const datesSecond = twoLineExp.length > 0 && twoLineExp.filter((g) => RANGE_RE.test(lineRight(g[1], pageWidth)) && !RANGE_RE.test(lineRight(g[0], pageWidth))).length * 2 > twoLineExp.length;
  const showLocation = [...exp, ...edu].flat().some((l) => LOCATION.test(l.text.replace(RANGE_RE, "")));
  const dateTexts = [...exp, ...edu, ...proj].map((g) => lineRight(g[0], pageWidth)).filter(Boolean);
  const rangeSep = dateTexts.map((t) => t.match(RANGE_RE)?.[2]).find(Boolean);
  const dateSep = rangeSep ? (rangeSep.trim() === "to" ? " to " : ` ${rangeSep.trim()} `) : DEFAULT_RESUME_STYLE.dateSep;
  const datesBold = exp.some((g) => rightRuns(g[0], pageWidth).some((r) => isBold(r.font)));

  const eduTwoLine = edu.length > 0 && edu.filter((g) => g.length === 2).length * 2 >= edu.length;
  const eduFirstText = edu.map((g) => lineLeft(g[0], pageWidth)).join(" ");
  const eduFirst = !edu.length ? DEFAULT_RESUME_STYLE.eduFirst : SCHOOL.test(eduFirstText) || !DEGREE.test(eduFirstText) ? "school" : "degree";
  const eduDates = edu.map((g) => g.map((l) => lineRight(l, pageWidth)).join(" "));
  const eduEndOnly = eduDates.length > 0 && eduDates.every((t) => !RANGE_RE.test(t));
  const expected = text.match(/\b(Expected|Anticipated|Exp\.)\s+(?:[A-Z][a-z]+\.?\s+)?\d{4}/);
  const eduBullets = (sectionLines.get("education") ?? []).some((l) => l.kind === "bullet");

  const label = proj.map((g) => g[0].text.match(/\[\s*([A-Za-z][A-Za-z ]{1,14}?)\s*\]/)?.[1]).find(Boolean) ?? "";

  const skills = skillGroups(sectionLines.get("skills") ?? []);

  // Date format of the whole resume, and of Education on its own (people often write them differently).
  const dateFormat = formatOf(text) ?? "YYYY";
  const eduFormat = formatOf(edu.flat().map((l) => lineRight(l, pageWidth)).join(" "));
  const eduDateFormat = eduFormat && eduFormat !== dateFormat ? eduFormat : "";

  const bulletCounts = new Map<string, number>();
  for (const l of glyphLines) {
    const c = l.runs[0].str.trim()[0];
    // Word's private-use Symbol bullet is a round bullet.
    if (c) bulletCounts.set(/[\uF000-\uF0FF]/.test(c) ? "•" : c, (bulletCounts.get(c) ?? 0) + 1);
  }

  const style = normalizeStyle({
    fontName,
    serif: /times|serif|garamond|georgia|cambria|book|minion|palatino|latin modern roman|computer modern|caslon|baskerville|charter|merriweather/i.test(fontName) && !/sans/i.test(fontName),
    bodySize,
    nameSize: Math.round(nameLine.size * 10) / 10,
    headingSize: heading ? Math.round(heading.size * 10) / 10 : DEFAULT_RESUME_STYLE.headingSize,
    headingUpper: heading ? heading.text === heading.text.toUpperCase() : true,
    headingBold: heading ? heading.runs.some((r) => isBold(r.font)) : true,
    headingRule: pageRules.length ? headingRule : false,
    nameAlign,
    bullet: top(bulletCounts) ?? DEFAULT_RESUME_STYLE.bullet,
    dateFormat,
    contactSep,
    margin: Math.round(Math.min(1.2, Math.max(0.3, headingX / 72)) * 20) / 20,
    sectionOrder: order.length ? order : DEFAULT_RESUME_STYLE.sectionOrder,
    source: "uploaded",
    nameUpper: /[A-Z]/.test(nameText) && nameText === nameText.toUpperCase(),
    nameBold: nameLine.runs.some((r) => isBold(r.font)),
    contactLines: contact.length >= 2 ? 2 : 1,
    justify,
    lineHeight: Number.isFinite(minGap) ? Math.round((minGap / bodySize) * 100) / 100 : DEFAULT_RESUME_STYLE.lineHeight,
    entryIndent: Math.max(0, Math.round(baseX - headingX)),
    // No glyph in the text (a list marker): put the bullet just left of the text.
    bulletOffset: Number.isFinite(glyphX) ? Math.max(0, Math.round(glyphX - baseX)) : Number.isFinite(textX) ? Math.max(0, Math.round(textX - baseX - bodySize)) : DEFAULT_RESUME_STYLE.bulletOffset,
    bulletIndent: Number.isFinite(textX) ? Math.max(4, Math.round(textX - baseX)) : DEFAULT_RESUME_STYLE.bulletIndent,
    expFirst,
    expSep: expTwoLine ? DEFAULT_RESUME_STYLE.expSep : expSep,
    expTwoLine,
    eduFirst,
    eduTwoLine,
    eduDateFormat,
    eduEndOnly,
    eduBullets,
    expectedPrefix: expected ? expected[1] : "",
    subItalic,
    subRightItalic,
    datesSecond,
    orgBold,
    showLocation,
    dateSep,
    datesBold,
    linkLabel: label,
    skillGroups: skills,
  });
  return { style, text, links: linksOut };
}

/** Which date format a piece of text uses ("May 2027" alone fits either month style, so it decides nothing). */
function formatOf(t: string): DateFormat | null {
  if (/\b(January|February|March|April|June|July|August|September|October|November|December)\s+\d{4}/.test(t)) return "Month YYYY";
  if (/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{4}/.test(t)) return "Mon YYYY";
  if (/\b\d{1,2}\/\d{4}\b/.test(t)) return "MM/YYYY";
  if (/\b\d{4}-\d{2}\b/.test(t)) return "YYYY-MM";
  if (/\bMay\s+\d{4}/.test(t)) return null;
  return /\b\d{4}\b/.test(t) ? "YYYY" : null;
}

// Runs on the right half that hold dates/locations, and the rest.
const isRight = (r: PdfRun, l: Line, pageWidth: number) => r.x > pageWidth * 0.55 && r.x > l.x + 40;
const rightRuns = (l: Line, w: number) => l.runs.filter((r) => isRight(r, l, w));
const leftRuns = (l: Line, w: number) => l.runs.filter((r) => !isRight(r, l, w));
const lineRight = (l: Line, w: number) => joinRuns(rightRuns(l, w));
const lineLeft = (l: Line, w: number) => joinRuns(leftRuns(l, w)).replace(/\s*\[[^\]]*\]\s*$/, "").trim();
