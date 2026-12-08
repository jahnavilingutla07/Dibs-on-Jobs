import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { docxToRuns } from "./docx";
import { detectResume } from "./resumedetect";
import { parseResumeText } from "./resumeparse";
import { fontKey } from "./resumestyle";
import { unzip } from "./unzip";

// A resume made in Microsoft Word (made-up person): right-tab dates, Word bullets, bordered headings, a hyperlink.
const file = new Uint8Array(readFileSync(new URL("./fixtures/resume-word.docx", import.meta.url)));

describe("Word resumes", () => {
  it("reads the look the same way as a PDF", async () => {
    const x = await docxToRuns(file);
    const { style, links } = detectResume(x.runs, x.rules, x.links, x.pageWidth);
    expect(fontKey(style)).toBe("carlito");
    expect(style).toMatchObject({
      bodySize: 11,
      nameSize: 20,
      nameAlign: "left",
      headingUpper: false,
      headingRule: true,
      bullet: "•",
      bulletOffset: 18,
      bulletIndent: 36,
      margin: 0.75,
      sectionOrder: ["experience", "education", "skills", "project"],
      expFirst: "title",
      expSep: ", ",
      eduFirst: "school",
      eduTwoLine: true,
      subItalic: true,
      dateSep: " – ",
      skillGroups: [
        { label: "Languages", items: ["Go", "TypeScript", "Python"] },
        { label: "Infrastructure", items: ["Terraform", "Kubernetes", "AWS", "Grafana"] },
      ],
    });
    expect(links.map((l) => l.url)).toEqual(["https://github.com/mchen"]);
  });

  it("gives clean text for the entries", async () => {
    const x = await docxToRuns(file);
    const recs = parseResumeText(detectResume(x.runs, x.rules, x.links, x.pageWidth).text);
    expect(recs.map((r) => [r.kind, r.title, r.org, r.start, r.end])).toEqual([
      ["experience", "Platform Engineer", "Fabrikam", "2022-03", "present"],
      ["experience", "Junior Developer", "Tailspin Toys", "2020-07", "2022-02"],
      ["education", "B.A. in Computer Science", "Lakeview College", "", "2020-05"],
    ]);
    expect(recs[0].responsibilities[0]).toBe("Ran the Terraform and Kubernetes setup for 40 services, cutting deploy time from 25 minutes to 6 minutes across every team in the company.");
    expect(recs[2].outcomes).toEqual(["GPA: 3.6/4.0"]);
  });
});

describe("unzip", () => {
  it("reads stored and deflated entries", async () => {
    const enc = new TextEncoder();
    const entries = [
      { name: "a.txt", data: enc.encode("hello"), method: 0 },
      { name: "b.txt", data: enc.encode("world world world"), method: 8 },
    ];
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const e of entries) {
      const body = e.method === 8 ? new Uint8Array(deflateRawSync(e.data)) : e.data;
      const name = enc.encode(e.name);
      const local = new Uint8Array(30 + name.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(8, e.method, true);
      lv.setUint32(18, body.length, true);
      lv.setUint32(22, e.data.length, true);
      lv.setUint16(26, name.length, true);
      local.set(name, 30);
      const cd = new Uint8Array(46 + name.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(10, e.method, true);
      cv.setUint32(20, body.length, true);
      cv.setUint32(24, e.data.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      cd.set(name, 46);
      parts.push(local, body);
      central.push(cd);
      offset += local.length + body.length;
    }
    const cdSize = central.reduce((t, c) => t + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    const all = new Uint8Array(offset + cdSize + 22);
    let p = 0;
    for (const x of [...parts, ...central, end]) {
      all.set(x, p);
      p += x.length;
    }
    const out = await unzip(all);
    expect(new TextDecoder().decode(out.get("a.txt"))).toBe("hello");
    expect(new TextDecoder().decode(out.get("b.txt"))).toBe("world world world");
    await expect(unzip(enc.encode("not a zip at all, definitely not"))).rejects.toThrow("Not a ZIP");
  });
});
