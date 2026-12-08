/** DESIGN MODE ONLY: an in-memory stand-in for firebase/storage. */
const files = new Map<string, Blob>();
type Ref = { path: string };
export const getStorage = () => ({});
export const ref = (_s: unknown, path: string): Ref => ({ path });
export async function uploadBytes(r: Ref, data: Uint8Array, meta?: { contentType?: string }) {
  files.set(r.path, new Blob([data as BlobPart], { type: meta?.contentType ?? "" }));
  return { ref: r };
}
export async function getBlob(r: Ref): Promise<Blob> {
  const b = files.get(r.path);
  if (!b) throw new Error("storage/object-not-found");
  return b;
}
export async function deleteObject(r: Ref) {
  if (!files.delete(r.path)) throw new Error("storage/object-not-found");
}
