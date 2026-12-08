/**
 * Read resume text into Experience entries without AI (used when AI is unavailable). Everything is
 * copied from the text: section headings decide the kind, a non-bullet line starts an entry, bullet
 * lines become its lines word for word, dates are read from the entry's header, and skills are only
 * the known technologies the entry itself names.
 */
import type { NewVaultRecord, RecordKind } from "./honesty";
import { jobSkills } from "./skills";

const HEADINGS: [RegExp, RecordKind | "skip"][] = [
  [/^(work |professional |relevant )?experience|^employment|^work history|^internships?$/i, "experience"],
  [/^(academic |personal |selected |technical )?projects?$/i, "project"],
  [/^education|^academics?$/i, "education"],
  [/^(technical )?skills|^technologies|^tools|^summary|^objective|^profile|^about|^certifications?|^awards|^honors|^activities|^leadership|^publications|^interests|^languages|^coursework|^relevant coursework|^volunteer/i, "skip"],
];

const BULLET = /^\s*(?:[•●◦▪▫■□‣⁃∙·*–—-]|\d+[.)])\s+/;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}/\\d{4}|\\d{4}-\\d{2}|\\d{4})`;
const RANGE = new RegExp(`(${DATE})\\s*(?:-|–|—|to)\\s*(${DATE}|present|current|now)`, "i");
const SINGLE = new RegExp(`(?:expected\\s+|graduat\\w*\\s+)?(${DATE})\\s*$`, "i");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "Jun 2025" -> "2025-06", "06/2025" -> "2025-06", "2025" stays, "Present" -> "present". */
function normDate(s: string): string {
  const t = s.trim().toLowerCase();
  if (/present|current|now/.test(t)) return "present";
  let m = t.match(new RegExp(`^(${MONTH})\\s+(\\d{4})$`));
  if (m) return `${m[2]}-${String(MONTHS.indexOf(m[1].slice(0, 3)) + 1).padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[2]}-${m[1].padStart(2, "0")}`;
  return t.slice(0, 10);
}

function headingKind(line: string): RecordKind | "skip" | null {
  const t = line.replace(/[:|]+$/, "").trim();
  if (t.length > 40 || BULLET.test(line)) return null;
  for (const [re, kind] of HEADINGS) if (re.test(t)) return kind;
  return null;
}

interface Draft {
  kind: RecordKind;
  header: string[];
  lines: string[];
}

const SCHOOL = /universit|college|institute|school|academy|polytechnic/i;
const ROLE = /engineer|developer|intern|analyst|manager|scientist|designer|consultant|lead|assistant|associate|researcher|architect|specialist|administrator|technician|director|officer|coordinator|fellow|programmer|tutor|founder/i;
const GPA = /\b(?:c?gpa|grade point average)\b\s*:?\s*[\d.]+(?:\s*\/\s*[\d.]+)?/i;
const LOCATION = /^([A-Z][a-zA-Z .]+,\s*[A-Z]{2}|Remote|Hybrid|[A-Z][a-zA-Z .]+,\s*(India|USA|UK|Canada|Germany|United States))$/;

function toRecord(d: Draft): NewVaultRecord | null {
  let start = "";
  let end = "";
  const extra: string[] = [];
  // Each header line in pieces (wide gaps separate right-aligned dates/locations), with dates and GPA taken out.
  const lines = d.header.map((h) =>
    h
      .split(/\t| {3,}/)
      .map((piece) => {
        let p = piece;
        const range = p.match(RANGE);
        if (range && !start && !end) {
          start = normDate(range[1]);
          end = normDate(range[2]);
          p = p.replace(range[0], " ");
        } else {
          const single = p.match(SINGLE);
          if (single && !end) {
            end = normDate(single[1]);
            p = p.replace(single[0], " ");
          }
        }
        const gpa = p.match(GPA);
        if (gpa) {
          extra.push(gpa[0].trim());
          p = p.replace(gpa[0], " ");
        }
        return p.replace(/\s*\[[^\]]*\]\s*/g, " ").replace(/\s+/g, " ").replace(/^[\s,|–—-]+|[\s,|–—-]+$/g, "").trim();
      })
      .filter((p) => p.length > 1),
  );
  const pieces = lines.flat();
  const location = pieces.find((p) => LOCATION.test(p)) ?? "";
  const lineText = lines.map((ps) => ps.filter((p) => p !== location).join(" ").trim()).filter(Boolean);
  let parts: string[];
  if (d.kind === "project") parts = [lineText.join(" ")];
  else if (lineText.length >= 2) parts = lineText.slice(0, 2);
  else if (d.kind === "education") {
    // "Degree, School" or "School | Degree": split at a comma only beside the school's name, so
    // "B.S. Computer Science, Minor in AI" stays one degree.
    const one = lineText[0] ?? "";
    const bar = one.split(/\s*(?:\||\s[–—-]\s)\s*/).map((p) => p.trim()).filter((p) => p.length > 1);
    const commas = one.split(/\s*,\s*/);
    const school = commas.findIndex((p) => SCHOOL.test(p));
    parts = bar.length > 1 || school < 0 ? bar : [commas.filter((_, i) => i !== school).join(", "), commas[school]];
  } else parts = (lineText[0] ?? "").split(/\s*(?:\||,|\s[–—-]\s|\s+at\s+)\s*/).map((p) => p.trim()).filter((p) => p.length > 1);
  let [title = "", org = ""] = parts;
  // Title is the role (or degree); org is the employer (or school), whichever order the resume uses.
  if (d.kind === "education" && SCHOOL.test(title) && !SCHOOL.test(org)) [title, org] = [org, title];
  if (d.kind === "experience" && org && !ROLE.test(title) && ROLE.test(org)) [title, org] = [org, title];
  if (!title) [title, org] = [org, ""];
  if (!title) return null;
  const lines2 = d.lines.map((l) => l.replace(BULLET, "").trim()).filter((l) => l.length > 2);
  const text = [d.header.join(" "), ...lines2].join("\n");
  return {
    kind: d.kind,
    title: title.slice(0, 200),
    org: d.kind === "project" ? "" : org.slice(0, 200),
    location: location.slice(0, 120),
    start,
    end,
    stack: jobSkills("", text).slice(0, 20),
    responsibilities: lines2.slice(0, 30),
    outcomes: extra.slice(0, 5),
    links: [],
    summary: "",
  };
}

export function parseResumeText(text: string): NewVaultRecord[] {
  const rows = text.replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+$/, ""));
  const out: NewVaultRecord[] = [];
  let kind: RecordKind | "skip" | null = null;
  let cur: Draft | null = null;
  const flush = () => {
    if (cur) {
      const r = toRecord(cur);
      if (r) out.push(r);
    }
    cur = null;
  };
  for (const raw of rows) {
    const line = raw.trim();
    if (!line) continue;
    const h = headingKind(line);
    if (h) {
      flush();
      kind = h;
      continue;
    }
    if (!kind || kind === "skip") continue;
    if (BULLET.test(raw)) {
      if (cur) cur.lines.push(line);
      continue;
    }
    // A non-bullet line is one of: the second header line ("Org, City" under "Title  Dates"); a
    // description sentence (long, or the header is already complete); or the start of the next entry
    // (a short line after this entry's lines, or a line with dates when this header already has dates).
    const hasDates = RANGE.test(line) || SINGLE.test(line);
    const headerHasDates = !!cur && cur.header.some((h) => RANGE.test(h) || SINGLE.test(h));
    const startsEntry = !cur || (cur.lines.length > 0 && (line.length <= 80 || hasDates)) || (hasDates && headerHasDates);
    if (startsEntry) {
      flush();
      cur = { kind, header: [line], lines: [] };
    } else if (cur && cur.header.length < 2 && !cur.lines.length && (line.length <= 80 || /\S {3,}\S/.test(line))) cur.header.push(line);
    else if (cur) cur.lines.push(line);
  }
  flush();
  return out.slice(0, 30);
}

/** Name, email, phone and links from the top of a resume (the lines before the first section heading). */
export function parseContact(text: string): { name: string; email: string; phone: string; links: string[] } {
  const rows = text.replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  const end = rows.findIndex((l) => headingKind(l) !== null);
  const head = rows.slice(0, end > 0 ? Math.min(end, 6) : 4);
  const name = head[0] && !/@|\d{3}/.test(head[0]) && head[0].length <= 60 ? head[0] : "";
  const pieces = head.slice(name ? 1 : 0).flatMap((l) => l.split(/\s*[|•·♦◇]\s*|\s{3,}/)).map((p) => p.trim()).filter(Boolean);
  const email = pieces.find((p) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(p)) ?? "";
  const phone = pieces.find((p) => /^\+?[\d ().-]{7,20}$/.test(p) && (p.match(/\d/g) ?? []).length >= 7) ?? "";
  const links = pieces.filter((p) => p !== email && /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(p)).slice(0, 6);
  return { name, email, phone, links };
}
