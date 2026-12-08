import { detectResume, docxToRuns, type NewVaultRecord, type ResumeStyle } from "@earlybird/shared";
import { DOCX_TYPE } from "./resumeFile";
import { extractPdf } from "./pdfextract";

// ---------------- resume PDF -> text + style (read in the browser) ----------------

export interface ReadResume {
  text: string;
  style: ResumeStyle;
  /** Links in the PDF and the line they sit on (projects get their [Code] link from these). */
  links: { line: string; url: string }[];
}

/**
 * Read a PDF resume: its text (for Experience) and its look and layout (font, sizes, spacing, headings,
 * entry headers, education and skills layout, bullets, dates) so the resumes Dibs makes match it.
 */
export async function readResumePdf(file: File): Promise<ReadResume> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const { runs, rules, links, pageWidth } = await extractPdf(pdfjs, new Uint8Array(await file.arrayBuffer()));
  const out = detectResume(runs, rules, links, pageWidth);
  if (out.text.length < 40) throw new Error("Couldn't read text from this PDF (it may be a scanned image). Paste the text instead.");
  return out;
}

/** Read a Word (.docx) resume the same way: its paragraphs are laid out as positioned text, then read like a PDF. */
export async function readResumeDocx(file: File): Promise<ReadResume> {
  const x = await docxToRuns(new Uint8Array(await file.arrayBuffer())).catch(() => {
    throw new Error("Couldn't open this Word file. Save it as .docx (or PDF) and try again.");
  });
  const out = detectResume(x.runs, x.rules, x.links, x.pageWidth);
  if (out.text.length < 40) throw new Error("Couldn't read text from this Word file. Paste the text instead.");
  return out;
}

export const isDocx = (file: File) => /\.docx$/i.test(file.name) || file.type === DOCX_TYPE;

/** A resume file of either kind, and its content type for saving. */
export async function readResume(file: File): Promise<ReadResume & { contentType: string }> {
  if (isDocx(file)) return { ...(await readResumeDocx(file)), contentType: DOCX_TYPE };
  if (/\.doc$/i.test(file.name)) throw new Error("Old .doc files can't be read. Save it as .docx or PDF and upload that.");
  return { ...(await readResumePdf(file)), contentType: "application/pdf" };
}

/** Kept for callers that only need the text. */
export async function pdfToText(file: File): Promise<string> {
  return (await readResumePdf(file)).text;
}

/** A project's link from the PDF: the link on the line that starts with its name. */
export function linkFor(title: string, links: ReadResume["links"]): string | null {
  const t = title.trim().toLowerCase();
  if (t.length < 2) return null;
  const hit = links.find((l) => l.line.trim().toLowerCase().startsWith(t) && /^https?:/i.test(l.url));
  return hit ? hit.url : null;
}

// ---------------- GitHub repos -> Vault projects ----------------

export interface GitHubRepo {
  name: string;
  fullName: string;
  description: string;
  url: string;
  homepage: string;
  language: string | null;
  topics: string[];
  stars: number;
  fork: boolean;
  createdAt: string;
  pushedAt: string;
}

async function gh<T>(path: string, accept = "application/vnd.github+json"): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, { headers: { Accept: accept } });
  if (res.status === 404) throw new Error("GitHub user not found.");
  if (res.status === 403 || res.status === 429) throw new Error("GitHub's hourly limit for anonymous requests was reached. Try again later.");
  if (!res.ok) throw new Error(`GitHub returned HTTP ${res.status}.`);
  return (accept.includes("raw") ? res.text() : res.json()) as Promise<T>;
}

/** Public, non-fork repos for a username, most recently pushed first. */
export async function listRepos(username: string): Promise<GitHubRepo[]> {
  const user = username.trim().replace(/^@/, "").replace(/^https?:\/\/github\.com\//i, "").split("/")[0];
  if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(user)) throw new Error("That doesn't look like a GitHub username.");
  type Raw = {
    name: string;
    full_name: string;
    description: string | null;
    html_url: string;
    homepage: string | null;
    language: string | null;
    topics?: string[];
    stargazers_count: number;
    fork: boolean;
    created_at: string;
    pushed_at: string;
  };
  const raw = await gh<Raw[]>(`/users/${encodeURIComponent(user)}/repos?per_page=100&sort=pushed&type=owner`);
  return raw
    .map((r) => ({
      name: r.name,
      fullName: r.full_name,
      description: r.description ?? "",
      url: r.html_url,
      homepage: r.homepage ?? "",
      language: r.language,
      topics: r.topics ?? [],
      stars: r.stargazers_count,
      fork: r.fork,
      createdAt: r.created_at,
      pushedAt: r.pushed_at,
    }))
    .filter((r) => !r.fork);
}

/** README boilerplate that says nothing about what was built. */
const NOISE =
  /install|npm |pip |yarn |clone|license|contribut|badge|sponsor|donat|patreon|supported by|thanks|thank you|special thanks|star (this|the) repo|follow (me|us)|twitter|discord|you probably want|see how|pull request|issues? page|copyright|getting started|prerequisite|run the following|localhost|questions should|warning:|commonjs|\besm\b|deprecated/i;

/** Plain-text sentences from a README (markdown, badges, code and HTML stripped). */
export function readmeSentences(md: string, max = 4): string[] {
  const lines = md
    .replace(/```[\s\S]*?```/g, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split("\n")
    // headings, tables, quotes, rules, checkboxes, link reference definitions, bare URLs
    .filter((l) => !/^\s*(#|\||>|-{3,}|={3,}|[-*+]\s*\[.?\]|\[[^\]]*\]:|https?:\/\/)/.test(l))
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+\.)\s+/, "").replace(/[*_`]/g, "").trim())
    .filter((l) => l.length > 0 && !/https?:\/\//.test(l));
  const out: string[] = [];
  for (const line of lines) {
    // Split only at sentence ends followed by whitespace, so "excalidraw.com" or "v2.1" stay intact.
    for (const raw of line.split(/(?<=[.!?])\s+/)) {
      const s = raw.replace(/^[^\p{L}\p{N}]+/u, "").trim();
      if (s.length >= 30 && s.length <= 300 && /[\p{L}]/u.test(s) && !NOISE.test(s)) out.push(s);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/**
 * Build a Vault project from a repo using only what GitHub says: languages, topics, description and
 * README sentences copied verbatim (no AI rewriting, so nothing can be invented).
 */
export async function repoToRecord(repo: GitHubRepo): Promise<NewVaultRecord> {
  const [languages, readme] = await Promise.all([
    gh<Record<string, number>>(`/repos/${repo.fullName}/languages`).catch(() => ({}) as Record<string, number>),
    gh<string>(`/repos/${repo.fullName}/readme`, "application/vnd.github.raw+json").catch(() => ""),
  ]);
  const langs = Object.entries(languages)
    .sort((a, b) => b[1] - a[1])
    .map(([l]) => l)
    .filter((l) => !/^(HTML|CSS|Shell|Makefile|Dockerfile|Batchfile|PowerShell|Procfile)$/i.test(l) || Object.keys(languages).length <= 2)
    .slice(0, 6);
  const topics = repo.topics.map((t) => t.replace(/-/g, " ")).slice(0, 8);
  const stack = [...new Set([...langs, ...topics])].slice(0, 12);
  const title = repo.name.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return {
    kind: "project",
    title: title.slice(0, 200),
    org: "",
    location: "",
    start: repo.createdAt.slice(0, 7),
    end: repo.pushedAt.slice(0, 7),
    stack,
    responsibilities: readmeSentences(readme),
    outcomes: repo.stars >= 5 ? [`${repo.stars} GitHub stars`] : [],
    links: [repo.url, ...(repo.homepage ? [repo.homepage] : [])].slice(0, 10),
    summary: repo.description.slice(0, 2000),
  };
}
