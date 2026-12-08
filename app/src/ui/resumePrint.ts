import {
  contactLines,
  cssFont,
  fontKey,
  layoutEntry,
  sectionHeading,
  skillRows,
  sourceLines,
  type EntryLayout,
  type ResumeStyle,
  type Span,
  type VaultRecord,
} from "@earlybird/shared";
import type { ResumeHeader } from "../data/vault";

export interface PrintableResume {
  header: ResumeHeader;
  style: ResumeStyle;
  sections: { kind: "experience" | "project" | "education"; items: { record: VaultRecord; bullets: string[] }[] }[];
  skills: string[];
  /** The job's skills (added to the user's own skill rows when missing). */
  jobSkills?: string[];
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Bundled fonts (served from /fonts): Latin Modern Roman for LaTeX-style resumes. */
export function fontFaces(base = ""): string {
  const lm = (file: string, weight: number, style: string) =>
    `@font-face{font-family:"Latin Modern Roman";src:url("${base}/fonts/${file}") format("opentype");font-weight:${weight};font-style:${style};font-display:block}`;
  return [lm("lmroman10-regular.otf", 400, "normal"), lm("lmroman10-bold.otf", 700, "normal"), lm("lmroman10-italic.otf", 400, "italic"), lm("lmroman10-bolditalic.otf", 700, "italic")].join("\n");
}

/** CSS for a resume in the user's style, under `scope` (".paper" in the app, "body" when printing). */
export function resumeCss(st: ResumeStyle, scope: string): string {
  const S = scope;
  return `
${S} { font-family: ${cssFont(st)}; font-size: ${st.bodySize}pt; line-height: ${st.lineHeight}; color: #111; }
${S} .r-name { font-size: ${st.nameSize}pt; font-weight: ${st.nameBold ? 700 : 400}; text-align: ${st.nameAlign}; margin: 0 0 ${st.nameSize * 0.2}pt; line-height: 1.1; ${st.nameUpper ? "letter-spacing: .02em;" : ""} }
${S} .r-contact { text-align: ${st.nameAlign}; margin: 0; color: ${st.source === "uploaded" ? "#111" : "#333"}; }
${S} .r-contacts { margin: 0 0 ${st.bodySize * 0.3}pt; }
${S} .r-h { font-size: ${st.headingSize}pt; font-weight: ${st.headingBold ? 700 : 500}; margin: ${st.bodySize * 0.6}pt 0 ${st.bodySize * 0.45}pt; padding-bottom: 1pt; line-height: 1.2; letter-spacing: .02em; ${st.headingRule ? `border-bottom: ${st.source === "uploaded" ? "0.6pt solid #111" : "1px solid #888"};` : "border: 0;"} }
${S} .r-body { padding-left: ${st.entryIndent}pt; }
${S} .r-entry { margin: 0 0 ${st.bodySize * 0.25}pt; break-inside: avoid; }
${S} .r-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8pt; }
${S} .r-l { min-width: 0; }
${S} .r-r { flex: none; white-space: nowrap; ${st.datesBold ? "font-weight: 700;" : ""} }
${S} .r-r i { padding-right: .12em; }
${S} .r-muted { color: #444; font-size: .95em; }
${S} .r-ul { list-style: none; margin: ${st.bodySize * 0.1}pt 0 0; padding: 0; }
${S} .r-li { position: relative; padding-left: ${st.bulletIndent}pt; margin: 0; ${st.justify ? "text-align: justify; hyphens: auto; -webkit-hyphens: auto;" : ""} }
${S} .r-g { position: absolute; left: ${st.bulletOffset}pt; }
${S} .r-skills { display: grid; grid-template-columns: max-content 1fr; column-gap: ${st.bodySize * 1.4}pt; }
${S} .r-skills b { font-weight: 700; }
${S} a { color: inherit; text-decoration: none; }
`;
}

export function spansHtml(spans: Span[]): string {
  return spans
    .map((s) => {
      let h = esc(s.text);
      if (s.href) h = `<a href="${esc(s.href)}">${h}</a>`;
      if (s.italic) h = `<i>${h}</i>`;
      if (s.bold) h = `<b>${h}</b>`;
      if (s.muted) h = `<span class="r-muted">${h}</span>`;
      return h;
    })
    .join("");
}

export function entryHeadHtml(lay: EntryLayout): string {
  return lay.lines
    .map((l) => {
      const right = l.right ? `<span class="r-r">${l.rightItalic ? `<i>${esc(l.right)}</i>` : esc(l.right)}</span>` : "";
      return `<div class="r-row"><span class="r-l">${spansHtml(l.left)}</span>${right}</div>`;
    })
    .join("");
}

/** The resume's inner HTML (no <html>): name, contact, sections in the user's order. */
export function resumeBodyHtml(r: PrintableResume): string {
  const st = r.style;
  const name = r.header.name || "";
  const contacts = contactLines(r.header, st)
    .map((l) => `<p class="r-contact">${esc(l)}</p>`)
    .join("");
  const sections = st.sectionOrder
    .map((k) => {
      if (k === "skills") {
        const rows = skillRows(r.skills, st, r.jobSkills);
        if (!rows.length) return "";
        const inner = rows[0].label
          ? `<div class="r-skills">${rows.map((x) => `<b>${esc(x.label)}</b><span>${esc(x.text)}</span>`).join("")}</div>`
          : `<p>${esc(rows[0].text)}</p>`;
        return `<section><h2 class="r-h">${esc(sectionHeading("skills", st))}</h2><div class="r-body">${inner}</div></section>`;
      }
      const s = r.sections.find((x) => x.kind === k);
      if (!s || !s.items.length) return "";
      const items = s.items
        .map(({ record: x, bullets }) => {
          const lay = layoutEntry({ ...x, lines: bullets, facts: sourceLines(x) }, st);
          const ul = lay.bullets.length
            ? `<ul class="r-ul">${lay.bullets.map((b) => `<li class="r-li"><span class="r-g">${esc(st.bullet)}</span>${esc(b.text)}</li>`).join("")}</ul>`
            : "";
          return `<div class="r-entry">${entryHeadHtml(lay)}${ul}</div>`;
        })
        .join("");
      return `<section><h2 class="r-h">${esc(sectionHeading(k, st))}</h2><div class="r-body">${items}</div></section>`;
    })
    .join("");
  return `<h1 class="r-name">${esc(st.nameUpper ? name.toUpperCase() : name)}</h1><div class="r-contacts">${contacts}</div>${sections}`;
}

export function resumeHtml(r: PrintableResume, title: string): string {
  const st = r.style;
  const base = typeof location !== "undefined" ? location.origin : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
${fontKey(st) === "latin-modern" ? fontFaces(base) : ""}
@page { size: letter; margin: ${st.margin}in; }
* { box-sizing: border-box; }
body { margin: 0; }
h1, h2, p { margin: 0; }
${resumeCss(st, "body")}
</style></head><body>
${resumeBodyHtml(r)}
</body></html>`;
}

/** Opens the browser's print dialog for the resume (choose "Save as PDF"). Works in the side panel and the web app. */
export function printResume(r: PrintableResume, title: string) {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  iframe.srcdoc = resumeHtml(r, title);
  iframe.onload = async () => {
    const w = iframe.contentWindow!;
    // Wait for the bundled font, so the PDF isn't printed in a fallback font.
    await Promise.race([w.document.fonts?.ready, new Promise((ok) => setTimeout(ok, 3000))]).catch(() => undefined);
    w.focus();
    w.print();
    setTimeout(() => iframe.remove(), 60_000);
  };
  document.body.appendChild(iframe);
}
