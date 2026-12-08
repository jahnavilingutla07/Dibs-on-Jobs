import { describe, expect, it } from "vitest";
import latex from "./fixtures/resume-latex.json";
import word from "./fixtures/resume-word.json";
import { buildAutoResume } from "./autoresume";
import type { VaultRecord } from "./honesty";
import { detectResume, type PdfLink, type PdfRule, type PdfRun } from "./resumedetect";
import { contactLines, entryDates, layoutEntry, skillRows } from "./resumelayout";
import { parseContact, parseResumeText } from "./resumeparse";
import { DEFAULT_RESUME_STYLE, fontKey, normalizeStyle } from "./resumestyle";

// Fixtures: positioned text from two made-up resumes printed to PDF (LaTeX-like and Word-like).
type Fixture = { pageWidth: number; runs: PdfRun[]; rules: PdfRule[]; links: PdfLink[] };
const detect = (f: Fixture) => detectResume(f.runs, f.rules, f.links, f.pageWidth);

describe("reading the look of an uploaded resume", () => {
  it("LaTeX-style resume: Latin Modern, centered capitals, rules, two-line education, grouped skills", () => {
    const { style: s } = detect(latex as Fixture);
    expect(fontKey(s)).toBe("latin-modern");
    expect(s).toMatchObject({
      serif: true,
      nameAlign: "center",
      nameUpper: true,
      contactLines: 2,
      contactSep: " | ",
      headingUpper: true,
      headingRule: true,
      bullet: "·",
      justify: true,
      sectionOrder: ["education", "skills", "project", "experience"],
      expFirst: "title",
      expSep: " - ",
      expTwoLine: false,
      orgBold: true,
      eduFirst: "school",
      eduTwoLine: true,
      eduEndOnly: true,
      eduBullets: false,
      subItalic: true,
      expectedPrefix: "Expected",
      dateSep: " - ",
      linkLabel: "Code",
      dateFormat: "Month YYYY",
      eduDateFormat: "Mon YYYY",
      showLocation: false,
    });
    expect(s.margin).toBeCloseTo(0.5, 1);
    expect(s.skillGroups).toEqual([
      { label: "Languages", items: ["Python", "R", "SQL"] },
      { label: "Tools", items: ["Docker", "Git", "Airflow (DAGs, sensors)"] },
    ]);
  });

  it("Word-style resume: Calibri, left name, no rules, company over italic title, one skills line", () => {
    const { style: s } = detect(word as Fixture);
    expect(fontKey(s)).toBe("carlito");
    expect(s).toMatchObject({
      serif: false,
      nameAlign: "left",
      nameUpper: false,
      contactLines: 1,
      contactSep: " • ",
      headingUpper: false,
      headingRule: false,
      justify: false,
      sectionOrder: ["experience", "education", "skills", "project"],
      expFirst: "org",
      expTwoLine: true,
      subItalic: true,
      eduEndOnly: false,
      showLocation: true,
      dateFormat: "Mon YYYY",
      dateSep: " – ",
      skillGroups: [],
    });
    expect(s.margin).toBeCloseTo(0.75, 1);
  });

  it("gives two different resumes two different styles", () => {
    const a = detect(latex as Fixture).style;
    const b = detect(word as Fixture).style;
    const differing = (Object.keys(a) as (keyof typeof a)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    expect(differing.length).toBeGreaterThan(15);
  });

  it("reads text one line per line, joining wrapped bullets (with or without bullet glyphs)", () => {
    const t = detect(word as Fixture).text.split("\n");
    expect(t).toContain("• Moved nightly batch jobs to Kafka streams, cutting report delay from 6 hours to 10 minutes for the finance team.");
    expect(t).toContain("• Built order APIs in Go and PostgreSQL serving 2M requests a day across three regions and two data centers.");
    const l = detect(latex as Fixture).text.split("\n");
    expect(l).toContain("Riverside University   Expected Dec 2026");
    expect(l.filter((x) => x.startsWith("·"))).toHaveLength(3);
  });

  it("finds the link on each project's line", () => {
    expect(detect(latex as Fixture).links).toContainEqual({ line: "Crop Yield Forecaster [Code]", url: "https://github.com/sampatel/crops" });
  });
});

describe("reading entries from the text", () => {
  const { text } = detect(latex as Fixture);
  const recs = parseResumeText(text);
  it("education: degree as title, school as org, end date, GPA kept as a line", () => {
    const edu = recs.find((r) => r.kind === "education")!;
    expect(edu).toMatchObject({ title: "Master of Science in Data Science", org: "Riverside University", end: "2026-12", outcomes: ["GPA: 3.9/4.0"] });
  });
  it("experience and projects", () => {
    expect(recs.find((r) => r.kind === "experience")).toMatchObject({ title: "Data Analyst", org: "Lakeside Health", start: "2022-06", end: "2024-07" });
    expect(recs.find((r) => r.kind === "project")?.title).toBe("Crop Yield Forecaster");
  });
  it("two-line Word headers: role and company the right way round", () => {
    const w = parseResumeText(detect(word as Fixture).text);
    expect(w.find((r) => r.kind === "experience")).toMatchObject({ title: "Backend Developer", org: "Northwind Traders", location: "Austin, TX", start: "2021-06", end: "present" });
    expect(w.find((r) => r.kind === "experience")?.responsibilities).toHaveLength(2);
  });
  it("contact details", () => {
    expect(parseContact(text)).toEqual({ name: "SAM PATEL", email: "sam.patel@example.com", phone: "(555) 010-7788", links: ["linkedin.com/in/sampatel", "github.com/sampatel"] });
  });
});

describe("laying out entries in the user's style", () => {
  const st = detect(latex as Fixture).style;
  const now = new Date("2026-01-15");
  it("education: school and dates, then italic degree and GPA", () => {
    const lay = layoutEntry({ kind: "education", title: "M.S. Data Science", org: "Riverside University", location: "", start: "2025-01", end: "2026-12", links: [], lines: ["GPA: 3.9/4.0"] }, st, now);
    expect(lay.lines).toEqual([
      { left: [{ text: "Riverside University", bold: true }], right: "Expected Dec 2026" },
      { left: [{ text: "M.S. Data Science", italic: true }], right: "GPA: 3.9/4.0", rightItalic: true },
    ]);
    expect(lay.bullets).toEqual([]);
  });
  it("experience on one bold line, project with its [Code] link", () => {
    const exp = layoutEntry({ kind: "experience", title: "Data Analyst", org: "Lakeside Health", location: "Boston, MA", start: "2022-06", end: "2024-07", links: [], lines: ["a"] }, st);
    expect(exp.lines).toEqual([{ left: [{ text: "Data Analyst", bold: true }, { text: " - ", bold: true }, { text: "Lakeside Health", bold: true }], right: "June 2022 - July 2024" }]);
    const proj = layoutEntry({ kind: "project", title: "Crops", org: "", location: "", start: "", end: "", links: ["https://github.com/x/crops"], lines: [] }, st);
    expect(proj.lines[0].left.map((s) => s.text).join("")).toBe("Crops [Code]");
    expect(proj.lines[0].left[2]).toMatchObject({ italic: true, href: "https://github.com/x/crops" });
  });
  it("Word style: company and location, then italic title and dates", () => {
    const ws = detect(word as Fixture).style;
    const lay = layoutEntry({ kind: "experience", title: "Backend Developer", org: "Northwind", location: "Austin, TX", start: "2021-06", end: "present", links: [], lines: [] }, ws);
    expect(ws).toMatchObject({ datesSecond: true, subRightItalic: false });
    expect(lay.lines).toEqual([
      { left: [{ text: "Northwind", bold: true }], right: "Austin, TX" },
      { left: [{ text: "Backend Developer", italic: true }], right: "Jun 2021 – Present" },
    ]);
  });
  it("contact on two lines when the resume did that", () => {
    expect(contactLines({ email: "a@b.co", phone: "555", links: ["https://github.com/a/"] }, st)).toEqual(["555 | a@b.co", "github.com/a"]);
  });
  it("skills keep the user's rows and wording; job skills they show are added to the row they fit", () => {
    expect(skillRows(["Python", "Kubernetes"], st, ["Python", "Kubernetes"])).toEqual([
      { label: "Languages", text: "Python, R, SQL" },
      { label: "Tools", text: "Docker, Git, Airflow (DAGs, sensors), Kubernetes" },
    ]);
    expect(skillRows(["Go", "SQL"], DEFAULT_RESUME_STYLE)).toEqual([{ label: "", text: "Go, SQL" }]);
  });
  it("end-only education dates and the default range", () => {
    expect(entryDates({ kind: "education", start: "2019-08", end: "2023-04" }, st, now)).toBe("Apr 2023");
    expect(entryDates({ kind: "experience", start: "2021-06", end: "present" }, DEFAULT_RESUME_STYLE)).toBe("Jun 2021 – Present");
  });
  it("old stored styles get the original layout", () => {
    const old = normalizeStyle({ bodySize: 11, source: "uploaded" });
    expect(old).toMatchObject({ expTwoLine: false, eduTwoLine: false, skillGroups: [], contactLines: 1, lineHeight: 1.32, justify: false });
  });
});

describe("automatic resume in the user's style", () => {
  it("entries carry what the layout needs, and the job's skills are listed separately", () => {
    const st = detect(latex as Fixture).style;
    const rec = (id: string, kind: VaultRecord["kind"], title: string, org: string, lines: string[], extra: Partial<VaultRecord> = {}): VaultRecord => ({
      id, kind, title, org, location: "", start: "2022-06", end: "2024-07", stack: [], responsibilities: lines, outcomes: [], links: [], summary: "", updatedAt: 0, ...extra,
    });
    const recs = [
      rec("e", "experience", "Data Analyst", "Lakeside Health", ["Automated the weekly report with SQL and Python.", "Built dashboards for clinic wait times."]),
      rec("p", "project", "Crops", "", ["Trained models in Python on weather data."], { links: ["https://github.com/x/crops"] }),
      rec("d", "education", "M.S. Data Science", "Riverside University", [], { outcomes: ["GPA: 3.9/4.0"], start: "", end: "2026-12" }),
    ];
    const fit = { skills: ["Python", "SQL", "Kubernetes"], required: ["Python", "SQL"], preferred: ["Kubernetes"] } as never;
    const r = buildAutoResume({ title: "Analyst", company: "Acme" }, fit, recs, { name: "Sam Patel", email: "s@example.com" }, st);
    expect(r.projects[0]).toMatchObject({ kind: "project", links: ["https://github.com/x/crops"] });
    expect(r.education[0]).toMatchObject({ kind: "education", end: "2026-12" });
    expect(r.jobSkills).toEqual(["Python", "SQL"]);
  });
});
