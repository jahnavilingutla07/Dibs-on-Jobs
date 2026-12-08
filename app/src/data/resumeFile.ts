import { deleteObject, getBlob, getStorage, ref, uploadBytes } from "firebase/storage";
import { getFirebase } from "../firebase/app";

/** Where an uploaded resume file lives in Cloud Storage (one per user; only they can read it). */
export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const EXTS = ["pdf", "docx"] as const;
const pathFor = (uid: string, ext: string) => `users/${uid}/resume/original.${ext}`;
const storage = () => getStorage(getFirebase().app);

/** Upload the file and return its path; remove the copy in the other format so only one is kept. */
export async function putResumeFile(uid: string, bytes: Uint8Array, contentType: string): Promise<string> {
  const ext = contentType === DOCX_TYPE ? "docx" : "pdf";
  const path = pathFor(uid, ext);
  await uploadBytes(ref(storage(), path), bytes, { contentType });
  await Promise.all(EXTS.filter((e) => e !== ext).map((e) => deleteObject(ref(storage(), pathFor(uid, e))).catch(() => undefined)));
  return path;
}

export async function getResumeFile(path: string): Promise<Blob> {
  return getBlob(ref(storage(), path));
}

/** Delete every stored resume file of this user (missing files are fine). */
export async function deleteResumeFiles(uid: string): Promise<void> {
  await Promise.all(EXTS.map((e) => deleteObject(ref(storage(), pathFor(uid, e))).catch(() => undefined)));
}
