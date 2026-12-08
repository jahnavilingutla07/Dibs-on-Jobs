/**
 * The look of the user's own resume (captured from the PDF they upload), applied to every resume Dibs
 * makes: in-app preview, Export PDF, and the PDFs attached to alert emails. Plus a line-budget planner
 * so a resume fills one page without spilling over.
 */

export type SectionKey = "experience" | "project" | "education" | "skills";
export type DateFormat = "Mon YYYY" | "Month YYYY" | "MM/YYYY" | "YYYY-MM" | "YYYY";
const DATE_FORMATS: DateFormat[] = ["Mon YYYY", "Month YYYY", "MM/YYYY", "YYYY-MM", "YYYY"];

export interface ResumeStyle {
  /** Font family name as found in the PDF (e.g. "Calibri", "Times New Roman"), or "" for the default. */
  fontName: string;
  serif: boolean;
  /** Point sizes. */
  bodySize: number;
  nameSize: number;
  headingSize: number;
  headingUpper: boolean;
  headingBold: boolean;
  headingRule: boolean;
  nameAlign: "left" | "center";
  bullet: string;
  dateFormat: DateFormat;
  contactSep: string;
  /** Page margin in inches. */
  margin: number;
  sectionOrder: SectionKey[];
  /** Where the style came from. */
  source: "default" | "uploaded";

  // ---- layout, read from the uploaded resume (defaults reproduce the original Dibs look) ----
  /** Name in capitals, and bold. */
  nameUpper: boolean;
  nameBold: boolean;
  /** Contact details on one line, or two (phone and email, then links). */
  contactLines: 1 | 2;
  /** Line height as a multiple of the body size. */
  lineHeight: number;
  /** Bullet text justified to both edges (as LaTeX does). */
  justify: boolean;
  /** Entries start this many points right of the section heading. */
  entryIndent: number;
  /** Bullet glyph and bullet text offsets (points) from the entry's left edge. */
  bulletOffset: number;
  bulletIndent: number;
  /** Experience header: which comes first, what joins them on one line, or a second line for the other. */
  expFirst: "title" | "org";
  expSep: string;
  expTwoLine: boolean;
  /** Education header: school or degree first; one line or two. */
  eduFirst: "school" | "degree";
  eduTwoLine: boolean;
  /** Date format used in Education when it differs from the rest ("Apr 2023" vs "July 2023"); "" = same. */
  eduDateFormat: DateFormat | "";
  /** Education shows only the end date ("May 2027"), not a range. */
  eduEndOnly: boolean;
  /** Bullet points under education entries. */
  eduBullets: boolean;
  /** Word before a future graduation date ("Expected"), or "". */
  expectedPrefix: string;
  /** The second header line (degree, or title/org) in italics; its right side (location, GPA) too. */
  subItalic: boolean;
  subRightItalic: boolean;
  /** On two-line headers, dates sit on the second line (beside the title) and location on the first. */
  datesSecond: boolean;
  /** The part after the separator on a one-line header is bold too ("Engineer - Acme" all bold). */
  orgBold: boolean;
  showLocation: boolean;
  /** Between start and end dates: " – ", " - ", " to ". */
  dateSep: string;
  datesBold: boolean;
  /** Label shown after a project's name for its link, e.g. "Code" -> "[Code]"; "" for none. */
  linkLabel: string;
  /** Skills as labelled rows ("Languages  Python, SQL") copied from the uploaded resume; empty = one line. */
  skillGroups: SkillGroup[];
}

export interface SkillGroup {
  label: string;
  items: string[];
}

export const DEFAULT_RESUME_STYLE: ResumeStyle = {
  fontName: "",
  serif: false,
  bodySize: 10.5,
  nameSize: 20,
  headingSize: 11,
  headingUpper: true,
  headingBold: true,
  headingRule: true,
  nameAlign: "left",
  bullet: "•",
  dateFormat: "Mon YYYY",
  contactSep: "  ·  ",
  margin: 0.6,
  sectionOrder: ["experience", "project", "education", "skills"],
  source: "default",
  nameUpper: false,
  nameBold: true,
  contactLines: 1,
  lineHeight: 1.32,
  justify: false,
  entryIndent: 0,
  bulletOffset: 0,
  bulletIndent: 12,
  expFirst: "title",
  expSep: ", ",
  expTwoLine: false,
  eduFirst: "degree",
  eduTwoLine: false,
  eduDateFormat: "",
  eduEndOnly: false,
  eduBullets: true,
  expectedPrefix: "",
  subItalic: false,
  subRightItalic: false,
  datesSecond: false,
  orgBold: false,
  showLocation: true,
  dateSep: " – ",
  datesBold: false,
  linkLabel: "",
  skillGroups: [],
};

/** Keep stored styles sane (they come from user documents). */
export function normalizeStyle(s: Partial<ResumeStyle> | null | undefined): ResumeStyle {
  const d = DEFAULT_RESUME_STYLE;
  if (!s) return d;
  const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && v >= lo && v <= hi ? v : dflt);
  const order = Array.isArray(s.sectionOrder) ? s.sectionOrder.filter((k): k is SectionKey => ["experience", "project", "education", "skills"].includes(k)) : [];
  const fullOrder = [...new Set([...order, ...d.sectionOrder])] as SectionKey[];
  return {
    fontName: typeof s.fontName === "string" ? s.fontName.slice(0, 60) : "",
    serif: !!s.serif,
    bodySize: num(s.bodySize, 8.5, 13, d.bodySize),
    nameSize: num(s.nameSize, 12, 32, d.nameSize),
    headingSize: num(s.headingSize, 9, 18, d.headingSize),
    headingUpper: s.headingUpper ?? d.headingUpper,
    headingBold: s.headingBold ?? d.headingBold,
    headingRule: s.headingRule ?? d.headingRule,
    nameAlign: s.nameAlign === "center" ? "center" : "left",
    bullet: typeof s.bullet === "string" && s.bullet.length <= 2 && s.bullet.trim() ? s.bullet : d.bullet,
    dateFormat: DATE_FORMATS.includes(s.dateFormat as DateFormat) ? (s.dateFormat as DateFormat) : d.dateFormat,
    contactSep: typeof s.contactSep === "string" && s.contactSep.length <= 5 ? s.contactSep : d.contactSep,
    margin: num(s.margin, 0.3, 1.2, d.margin),
    sectionOrder: fullOrder,
    source: s.source === "uploaded" ? "uploaded" : "default",
    nameUpper: bool(s.nameUpper, d.nameUpper),
    nameBold: bool(s.nameBold, d.nameBold),
    contactLines: s.contactLines === 2 ? 2 : 1,
    lineHeight: num(s.lineHeight, 1, 1.7, d.lineHeight),
    justify: bool(s.justify, d.justify),
    entryIndent: num(s.entryIndent, 0, 36, d.entryIndent),
    bulletOffset: num(s.bulletOffset, 0, 36, d.bulletOffset),
    bulletIndent: num(s.bulletIndent, 4, 48, d.bulletIndent),
    expFirst: s.expFirst === "org" ? "org" : "title",
    expSep: sep(s.expSep, d.expSep),
    expTwoLine: bool(s.expTwoLine, d.expTwoLine),
    eduFirst: s.eduFirst === "school" ? "school" : "degree",
    eduTwoLine: bool(s.eduTwoLine, d.eduTwoLine),
    eduDateFormat: DATE_FORMATS.includes(s.eduDateFormat as DateFormat) ? (s.eduDateFormat as DateFormat) : "",
    eduEndOnly: bool(s.eduEndOnly, d.eduEndOnly),
    eduBullets: bool(s.eduBullets, d.eduBullets),
    expectedPrefix: typeof s.expectedPrefix === "string" && /^[A-Za-z.]{0,14}$/.test(s.expectedPrefix) ? s.expectedPrefix : d.expectedPrefix,
    subItalic: bool(s.subItalic, d.subItalic),
    // Older stored styles had no separate setting: the right side followed the left.
    subRightItalic: bool(s.subRightItalic, bool(s.subItalic, d.subRightItalic)),
    datesSecond: bool(s.datesSecond, d.datesSecond),
    orgBold: bool(s.orgBold, d.orgBold),
    showLocation: bool(s.showLocation, d.showLocation),
    dateSep: sep(s.dateSep, d.dateSep),
    datesBold: bool(s.datesBold, d.datesBold),
    linkLabel: typeof s.linkLabel === "string" && /^[\w .-]{0,16}$/.test(s.linkLabel) ? s.linkLabel.trim() : d.linkLabel,
    skillGroups: Array.isArray(s.skillGroups)
      ? s.skillGroups
          .filter((g): g is SkillGroup => !!g && typeof g.label === "string" && Array.isArray(g.items))
          .slice(0, 12)
          .map((g) => ({ label: g.label.slice(0, 40), items: g.items.filter((x) => typeof x === "string" && x.trim()).slice(0, 30).map((x) => x.slice(0, 120)) }))
          .filter((g) => g.items.length)
      : [],
  };
}

const bool = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);
const sep = (v: unknown, dflt: string) => (typeof v === "string" && v.length >= 1 && v.length <= 5 ? v : dflt);

/**
 * The font family Dibs draws with. LaTeX resumes (Computer Modern) use the bundled Latin Modern Roman,
 * Calibri resumes use Carlito (same letter widths) where Calibri isn't installed; anything else falls back
 * to the closest standard serif or sans font.
 */
export type FontKey = "latin-modern" | "carlito" | "times" | "helvetica";

export function fontKey(s: ResumeStyle): FontKey {
  if (/latin modern|computer modern|^lm ?roman|^cm(r|bx|ti|sl)?\d*$/i.test(s.fontName)) return "latin-modern";
  if (/calibri|carlito/i.test(s.fontName)) return "carlito";
  return s.serif ? "times" : "helvetica";
}

/** CSS font stack: the user's font first (bundled or installed), then a close standard one. */
export function cssFont(s: ResumeStyle): string {
  const generic = s.serif ? `"Times New Roman", Times, Georgia, serif` : `Calibri, Carlito, "Segoe UI", Arial, Helvetica, sans-serif`;
  if (fontKey(s) === "latin-modern") return `"Latin Modern Roman", "CMU Serif", ${generic}`;
  return s.fontName ? `"${s.fontName.replace(/"/g, "")}", ${generic}` : generic;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2025-06" in the user's format; "present" -> "Present"; anything else as written. */
export function formatResumeDate(s: string, fmt: DateFormat): string {
  const t = (s ?? "").trim();
  if (!t) return "";
  if (/^(present|current|now)$/i.test(t)) return "Present";
  const m = t.match(/^(\d{4})[-/.](\d{1,2})$/);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    const y = m[1];
    const mo = Number(m[2]);
    switch (fmt) {
      case "Month YYYY":
        return `${MONTH[mo - 1]} ${y}`;
      case "MM/YYYY":
        return `${String(mo).padStart(2, "0")}/${y}`;
      case "YYYY-MM":
        return `${y}-${String(mo).padStart(2, "0")}`;
      case "YYYY":
        return y;
      default:
        return `${MON[mo - 1]} ${y}`;
    }
  }
  return t;
}

export function formatRange(start: string, end: string, fmt: DateFormat, sep = " – "): string {
  return [formatResumeDate(start, fmt), formatResumeDate(end, fmt)].filter(Boolean).join(sep);
}

export function styleSummary(s: ResumeStyle): string {
  return [
    s.fontName || (s.serif ? "Serif font" : "Sans-serif font"),
    `${s.bodySize}pt text`,
    s.headingUpper ? "UPPERCASE headings" : "Title-case headings",
    s.headingRule ? "lines under headings" : "no heading lines",
    `"${s.bullet}" bullets`,
    `dates like ${formatResumeDate("2025-06", s.dateFormat)}`,
    s.nameAlign === "center" ? "centered name" : "name on the left",
    ...(s.skillGroups.length ? [`skills in ${s.skillGroups.length} groups`] : []),
    ...(s.eduTwoLine ? ["school and degree on two lines"] : []),
  ].join(" · ");
}

// ---------------- filling one page ----------------

export interface PlanEntry {
  id: string;
  /** Higher = more relevant to the job. */
  priority: number;
  /** Candidate lines in preferred order (the planner keeps a prefix of these). */
  lines: string[];
  /** Header lines this entry takes (title/org/dates, location). */
  headerLines: number;
}

/**
 * Choose how many lines of each entry to keep so the page is as full as possible without overflowing.
 * Budget is in "text lines" of the body size; a line of text wraps every `charsPerLine` characters.
 * Every entry keeps at least `minLines` (if it has them), then the most relevant entries take more lines
 * first while they fit.
 */
export function planPage(entries: PlanEntry[], budget: number, charsPerLine: number, minLines = 1): Map<string, number> {
  const cost = (l: string) => Math.max(1, Math.ceil(l.length / charsPerLine));
  const keep = new Map(entries.map((e) => [e.id, 0]));
  let used = entries.reduce((t, e) => t + e.headerLines, 0);
  const order = [...entries].sort((a, b) => b.priority - a.priority);
  // Minimum lines for everyone (most relevant first) while space lasts.
  for (const e of order) {
    for (let i = 0; i < Math.min(minLines, e.lines.length); i++) {
      const c = cost(e.lines[i]);
      if (used + c > budget) break;
      used += c;
      keep.set(e.id, i + 1);
    }
  }
  // Then the most relevant entries take more lines first, as long as they fit.
  for (const e of order) {
    for (let k = keep.get(e.id)!; k < e.lines.length; k++) {
      const c = cost(e.lines[k]);
      if (used + c > budget) break;
      used += c;
      keep.set(e.id, k + 1);
    }
  }
  return keep;
}

/** Approximate one-page budget (lines) and wrap width (chars) for a style. */
export function pageMetrics(s: ResumeStyle, opts: { sections: number; contactLines?: number; skillsChars?: number; skillRows?: number }) {
  const lineH = s.bodySize * s.lineHeight;
  const usable = (11 - 2 * Math.min(s.margin, 0.75)) * 72;
  const fixed = s.nameSize * 1.25 + lineH * (opts.contactLines ?? s.contactLines) + 8 + opts.sections * (s.headingSize * 1.25 + 10);
  const charsPerLine = Math.floor(((8.5 - 2 * s.margin) * 72 - s.entryIndent - s.bulletIndent) / (s.bodySize * 0.5));
  const skillsLines = opts.skillRows ?? (opts.skillsChars ? Math.ceil(opts.skillsChars / charsPerLine) : 0);
  const budget = Math.floor((usable - fixed) / lineH) - skillsLines;
  return { budget: Math.max(10, budget), charsPerLine };
}
