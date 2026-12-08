/**
 * One layout for every resume Dibs draws (in-app preview, Export PDF, email PDFs), following the user's
 * own resume: how an entry's header is arranged (title/org order, separator, one or two lines, italics),
 * education with the degree and GPA on a second line, project link labels, contact lines and grouped
 * skills. Renderers only turn these lines into HTML or PDF; nothing here writes new text.
 */
import { textHasSkill, type RecordKind } from "./honesty";
import { formatRange, formatResumeDate, type ResumeStyle, type SectionKey } from "./resumestyle";

export interface Span {
  text: string;
  bold?: boolean;
  italic?: boolean;
  muted?: boolean;
  href?: string;
}

export interface HeaderLine {
  left: Span[];
  right: string;
  rightItalic?: boolean;
}

export interface EntryLayout {
  lines: HeaderLine[];
  /** Bullet lines with their index in the input lines (so callers can map back to their own data). */
  bullets: { text: string; i: number }[];
}

export interface EntryInput {
  kind: RecordKind;
  title: string;
  org: string;
  location: string;
  start: string;
  end: string;
  links: string[];
  lines: string[];
  /** All of the entry's own lines (education: where the GPA is found if the shown lines don't include it). */
  facts?: string[];
}

export const SECTION_TITLES: Record<SectionKey, string> = { experience: "Experience", project: "Projects", education: "Education", skills: "Skills" };

export function sectionHeading(k: SectionKey, st: ResumeStyle): string {
  return st.headingUpper ? SECTION_TITLES[k].toUpperCase() : SECTION_TITLES[k];
}

const GPA = /\b(c?gpa|grade point average|cgpa)\b/i;

const monthIndex = (s: string) => {
  const m = s.trim().match(/^(\d{4})(?:[-/.](\d{1,2}))?$/);
  return m ? Number(m[1]) * 12 + (m[2] ? Number(m[2]) - 1 : 11) : null;
};

/** Dates for an entry, in the user's format: their separator, end-only education, "Expected May 2027". */
export function entryDates(e: Pick<EntryInput, "kind" | "start" | "end">, st: ResumeStyle, now = new Date()): string {
  const fmt = e.kind === "education" && st.eduDateFormat ? st.eduDateFormat : st.dateFormat;
  if (e.kind === "education" && (st.eduEndOnly || !e.start)) {
    const end = e.end || e.start;
    if (!end) return "";
    const when = formatResumeDate(end, fmt);
    const idx = monthIndex(end);
    const future = idx !== null && idx > now.getFullYear() * 12 + now.getMonth();
    return future && st.expectedPrefix ? `${st.expectedPrefix} ${when}` : when;
  }
  return formatRange(e.start, e.end, fmt, st.dateSep);
}

/** How an entry's header and bullets are laid out in this style. */
export function layoutEntry(e: EntryInput, st: ResumeStyle, now = new Date()): EntryLayout {
  const dates = entryDates(e, st, now);
  let bullets = e.lines.map((text, i) => ({ text, i }));
  const lines: HeaderLine[] = [];
  const loc = st.showLocation ? e.location : "";

  if (e.kind === "education") {
    const isGpa = (t: string) => GPA.test(t) && t.length <= 60;
    const fromFacts = (e.facts ?? []).find(isGpa);
    const gpa = bullets.find((b) => isGpa(b.text)) ?? (fromFacts ? { text: fromFacts, i: -1 } : undefined);
    const school = e.org;
    const degree = e.title;
    if (st.eduTwoLine && school && degree) {
      const [first, second] = st.eduFirst === "school" ? [school, degree] : [degree, school];
      const other = gpa ? gpa.text : loc;
      lines.push(...twoLines(first, second, dates, other, st, !!gpa));
      if (gpa) bullets = bullets.filter((b) => b !== gpa);
    } else {
      const [first, second] = st.eduFirst === "school" ? [school, degree] : [degree, school];
      lines.push({ left: joined(first || second, first ? second : "", st), right: dates });
      if (loc) lines.push({ left: [{ text: loc, muted: true }], right: "" });
    }
    if (!st.eduBullets) bullets = gpa && !st.eduTwoLine ? [gpa] : [];
    return { lines, bullets };
  }

  if (e.kind === "project") {
    const left: Span[] = [{ text: e.title, bold: true }];
    if (e.org) left.push({ text: st.expSep }, { text: e.org, bold: st.orgBold || undefined });
    const link = e.links.find((l) => /^https?:\/\//i.test(l) || /\.[a-z]{2,}\//i.test(l));
    if (st.linkLabel && link) left.push({ text: " [" }, { text: st.linkLabel, italic: true, href: link }, { text: "]" });
    lines.push({ left, right: dates });
    return { lines, bullets };
  }

  // Experience
  const [first, second] = st.expFirst === "org" ? [e.org, e.title] : [e.title, e.org];
  if (st.expTwoLine && first && second) {
    lines.push(...twoLines(first, second, dates, loc, st, false));
  } else {
    lines.push({ left: joined(first || second, first ? second : "", st), right: dates });
    if (loc) lines.push({ left: [{ text: loc, muted: true }], right: "" });
  }
  return { lines, bullets };
}

/** Two header lines: bold first part, italic (or not) second part; dates on the line the resume puts them. */
function twoLines(first: string, second: string, dates: string, other: string, st: ResumeStyle, isGpa: boolean): HeaderLine[] {
  const sub: Span = { text: second, italic: st.subItalic || undefined };
  // A GPA always sits beside the degree.
  const datesBelow = st.datesSecond && !isGpa;
  const [r1, r2] = datesBelow ? [other, dates] : [dates, other];
  return [
    { left: [{ text: first, bold: true }], right: r1, ...(datesBelow && st.subRightItalic ? { rightItalic: true } : {}) },
    { left: [sub], right: r2, ...(!datesBelow && st.subRightItalic && r2 ? { rightItalic: true } : {}) },
  ];
}

function joined(first: string, second: string, st: ResumeStyle): Span[] {
  const out: Span[] = [{ text: first, bold: true }];
  if (second) out.push({ text: st.expSep, bold: st.orgBold || undefined }, { text: second, bold: st.orgBold || undefined });
  return out;
}

/** Header lines an entry takes (for the one-page planner). */
export function headerLineCount(e: Omit<EntryInput, "lines">, st: ResumeStyle): number {
  return layoutEntry({ ...e, lines: [] }, st).lines.length;
}

/** The contact block: one line, or (like many LaTeX resumes) phone and email, then links. */
export function contactLines(c: { email?: string; phone?: string; location?: string; links?: string[] }, st: ResumeStyle): string[] {
  const basics = [c.phone, c.email, c.location].filter((x): x is string => !!x && !!x.trim());
  const links = (c.links ?? []).map((l) => l.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")).filter(Boolean);
  if (st.contactLines === 2 && basics.length && links.length) return [basics.join(st.contactSep), links.join(st.contactSep)];
  const all = st.source === "default" ? [c.email, c.phone, c.location, ...links].filter((x): x is string => !!x) : [...basics, ...links];
  return all.length ? [all.join(st.contactSep)] : [];
}

/** Known skill kinds, to place a job skill the user's groups don't list yet. */
const KINDS: [RegExp, RegExp][] = [
  [/language/i, /^(python|java|javascript|typescript|c\+\+|c#|c|go|golang|rust|ruby|kotlin|swift|scala|php|r|sql|bash|matlab|dart|perl|haskell|elixir)$/i],
  [/cloud|devops|infra|platform|tool/i, /aws|amazon web|azure|gcp|google cloud|docker|kubernetes|terraform|git|ci\/cd|jenkins|linux|cloudwatch|ansible|helm|github actions/i],
  [/framework|librar|web|stack/i, /react|angular|vue|next|node|express|spring|django|flask|fastapi|rails|\.net|svelte|graphql|redux|tailwind/i],
  [/data|database|storage/i, /sql|postgres|mysql|mongo|redis|dynamo|cassandra|elastic|snowflake|bigquery|kafka|spark|airflow/i],
  [/\bml\b|\bai\b|machine|learning|model|data science/i, /pytorch|tensorflow|scikit|xgboost|keras|llm|rag|nlp|hugging|openai|langchain|pandas|numpy|vector/i],
];

/**
 * Skills block. With groups from the user's resume: their rows exactly as written, plus any skill the
 * job asks for (already checked against Experience) that isn't listed yet, in the row it fits. Without
 * groups: one line, as before.
 */
export function skillRows(skills: string[], st: ResumeStyle, jobSkills: string[] = skills): { label: string; text: string }[] {
  if (!st.skillGroups.length) return skills.length ? [{ label: "", text: skills.join(", ") }] : [];
  const rows = st.skillGroups.map((g) => ({ label: g.label, items: [...g.items] }));
  for (const s of jobSkills) {
    if (rows.some((r) => r.items.some((it) => textHasSkill(it, s)))) continue;
    const kind = KINDS.find(([, skill]) => skill.test(s));
    const row = (kind && rows.find((r) => kind[0].test(r.label))) ?? rows[rows.length - 1];
    row.items.push(s);
  }
  return rows.map((r) => ({ label: r.label, text: r.items.join(", ") }));
}
