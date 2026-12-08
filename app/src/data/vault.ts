import { collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, orderBy, query, setDoc, updateDoc } from "firebase/firestore";
import { useEffect, useState } from "react";
import { normalizeStyle, type CheckedBullet, type NewVaultRecord, type ResumeStyle, type VaultRecord } from "@earlybird/shared";
import { getFirebase } from "../firebase/app";
import { auth } from "../firebase/auth";
import type { LiveList } from "./applications";
import { deleteResumeFiles, getResumeFile, putResumeFile } from "./resumeFile";

function uid(): string {
  const u = auth().currentUser;
  if (!u) throw new Error("Not signed in");
  return u.uid;
}
const db = () => getFirebase().db;
const vaultCol = () => collection(db(), "users", uid(), "vault");
const resumesCol = () => collection(db(), "users", uid(), "resumes");

// ---------------- vault records ----------------

export function useVault(): LiveList<VaultRecord> {
  const [state, setState] = useState<LiveList<VaultRecord>>({ items: [], loading: true, error: null });
  useEffect(() => {
    let unsub = () => {};
    try {
      unsub = onSnapshot(
        query(vaultCol(), orderBy("updatedAt", "desc")),
        (s) => setState({ items: s.docs.map((d) => ({ ...(d.data() as VaultRecord), id: d.id })), loading: false, error: null }),
        (error) => setState((x) => ({ ...x, loading: false, error })),
      );
    } catch (e) {
      setState({ items: [], loading: false, error: e as Error });
    }
    return () => unsub();
  }, []);
  return state;
}

export async function listVault(): Promise<VaultRecord[]> {
  const s = await getDocs(vaultCol());
  return s.docs.map((d) => ({ ...(d.data() as VaultRecord), id: d.id }));
}

const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);

export async function saveRecord(r: NewVaultRecord, id?: string): Promise<string> {
  const ref = id ? doc(vaultCol(), id) : doc(vaultCol());
  const data = {
    ...r,
    title: r.title.trim(),
    org: r.org.trim(),
    stack: clean(r.stack),
    responsibilities: clean(r.responsibilities),
    outcomes: clean(r.outcomes),
    links: clean(r.links),
    summary: r.summary.trim(),
    updatedAt: Date.now(),
  };
  await setDoc(ref, data);
  return ref.id;
}

export async function deleteRecord(id: string) {
  await deleteDoc(doc(vaultCol(), id));
}

/** User confirmed (in the gap report) that this record used a skill: add it as evidence. */
export async function addSkillEvidence(recordId: string, skill: string) {
  const ref = doc(vaultCol(), recordId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Record not found");
  const r = snap.data() as VaultRecord;
  if (r.stack.some((s) => s.toLowerCase() === skill.toLowerCase())) return;
  await updateDoc(ref, { stack: [...r.stack, skill], updatedAt: Date.now() });
}

// ---------------- resume header (profile) ----------------

export interface ResumeHeader {
  name: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
}

export async function loadHeader(): Promise<ResumeHeader> {
  const s = await getDoc(doc(db(), "users", uid()));
  const d = s.data() ?? {};
  const h = (d.resumeHeader ?? {}) as Partial<ResumeHeader>;
  return {
    name: h.name ?? (d.displayName as string) ?? "",
    email: h.email ?? (d.email as string) ?? "",
    phone: h.phone ?? "",
    location: h.location ?? "",
    links: h.links ?? [],
  };
}

export async function saveHeader(h: ResumeHeader) {
  await setDoc(doc(db(), "users", uid()), { resumeHeader: { ...h, links: clean(h.links) } }, { merge: true });
}

// ---------------- generated resumes ----------------

export interface AiCallLog {
  task: string;
  source: string;
  latencyMs: number;
}

export interface GapQuestion {
  skill: string;
  recordId: string | null;
  question: string;
  answer: "yes" | "no" | null;
}

export interface SavedResume {
  id: string;
  jobId: string | null;
  jobTitle: string;
  company: string;
  createdAt: number;
  required: string[];
  nice: string[];
  /** Selected record ids per section, in display order. */
  sections: { experience: string[]; project: string[]; education: string[] };
  bullets: CheckedBullet[];
  skills: string[];
  gaps: GapQuestion[];
  aiCalls: AiCallLog[];
}

export async function saveResume(r: Omit<SavedResume, "id">, id?: string): Promise<string> {
  const ref = id ? doc(resumesCol(), id) : doc(resumesCol());
  await setDoc(ref, r);
  return ref.id;
}

export async function updateResume(id: string, patch: Partial<Omit<SavedResume, "id">>) {
  await updateDoc(doc(resumesCol(), id), patch);
}

export async function listResumes(): Promise<SavedResume[]> {
  const s = await getDocs(query(resumesCol(), orderBy("createdAt", "desc")));
  return s.docs.map((d) => ({ ...(d.data() as SavedResume), id: d.id }));
}

// ---------------- resume style (captured from the user's own PDF) ----------------

export async function loadResumeStyle(): Promise<ResumeStyle> {
  const s = await getDoc(doc(db(), "users", uid()));
  return normalizeStyle(s.data()?.resumeStyle);
}

export async function saveResumeStyle(style: ResumeStyle) {
  await setDoc(doc(db(), "users", uid()), { resumeStyle: normalizeStyle(style) }, { merge: true });
}

// ---------------- the uploaded resume itself (users/{uid}/private/resume) ----------------

/** Largest file kept inline in Firestore when Cloud Storage is unavailable (a document holds up to 1 MiB; base64 adds a third). */
export const MAX_SAVED_PDF_BYTES = 700_000;

export interface UploadedResume {
  fileName: string;
  size: number;
  /** application/pdf or the Word .docx type (missing on resumes saved before Word uploads: PDF). */
  contentType?: string;
  /** The file in Cloud Storage, users/{uid}/resume/original.pdf|docx; "" or missing when kept inline. */
  storagePath?: string;
  /** The file itself, base64, when it could not go to Storage; "" if it was not kept that way. */
  pdfBase64: string;
  /** Its text, one line per line, as read on upload. */
  text: string;
  uploadedAt: number;
}

const uploadedRef = () => doc(db(), "users", uid(), "private", "resume");

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Keep the uploaded resume as a document (the file itself, plus its text), not only as text.
 * The file goes to Cloud Storage; if that fails (e.g. Storage not set up), a copy up to 700 KB is kept in Firestore.
 */
export async function saveUploadedResume(file: File, text: string, contentType: string): Promise<{ keptFile: boolean }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let storagePath = "";
  try {
    storagePath = await putResumeFile(uid(), bytes, contentType);
  } catch {
    storagePath = "";
  }
  const inline = !storagePath && bytes.length <= MAX_SAVED_PDF_BYTES;
  const data: UploadedResume = {
    fileName: file.name.slice(0, 200),
    size: bytes.length,
    contentType,
    storagePath,
    pdfBase64: inline ? toBase64(bytes) : "",
    text: text.slice(0, 50_000),
    uploadedAt: Date.now(),
  };
  await setDoc(uploadedRef(), data);
  return { keptFile: !!storagePath || inline };
}

export async function loadUploadedResume(): Promise<UploadedResume | null> {
  const s = await getDoc(uploadedRef());
  return s.exists() ? (s.data() as UploadedResume) : null;
}

export async function deleteUploadedResume() {
  await deleteResumeFiles(uid());
  await deleteDoc(uploadedRef());
}

export const hasUploadedFile = (r: UploadedResume) => !!(r.storagePath || r.pdfBase64);

/** The saved file, ready to download. */
export async function uploadedResumeBlob(r: UploadedResume): Promise<Blob | null> {
  const type = r.contentType || "application/pdf";
  if (r.storagePath) return getResumeFile(r.storagePath);
  if (!r.pdfBase64) return null;
  const bin = atob(r.pdfBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
