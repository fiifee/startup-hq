import { by, type Actor } from "../actor";
import { db } from "../db";
import { driveFetch, driveStatus } from "../google";
import { logActivity } from "./activity";

export type DriveFile = { id: string; name: string; mimeType: string; webViewLink: string; modifiedTime: string; parents?: string[] };

const FIELDS = "files(id,name,mimeType,webViewLink,modifiedTime,parents),nextPageToken";
const FOLDER = "application/vnd.google-apps.folder";

async function rootFolder(folderId?: string) {
  const root = (await driveStatus()).folderId;
  if (!root) throw new Error("No shared Drive folder is set. The owner can pick one in Settings.");
  if (!folderId) return root;
  await assertShared(folderId);
  return folderId;
}

/** Walks up the parents; `known` remembers folders already placed, so a list of results asks about each once. */
async function inside(root: string, id: string | undefined, known = new Map<string, Promise<string | undefined>>()) {
  // shortcut: looks 10 folders up, raise it if files are ever nested deeper.
  for (let i = 0; id && id !== root && i < 10; i++) {
    if (!known.has(id)) known.set(id, fileMeta(id).then((f) => f.parents?.[0], () => undefined));
    id = await known.get(id);
  }
  return id === root;
}

/** The connected account sees more than the team should, so only what is in the shared folder is reachable. */
export async function isShared(fileId: string) {
  return inside(await rootFolder(), fileId);
}

async function assertShared(fileId: string) {
  if (!(await isShared(fileId))) throw new Error("That file is not in the shared Drive folder.");
}

const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

/** The id of a folder by name, made if it is not there yet. */
export async function ensureFolder(name: string, parent: string) {
  const query = `mimeType = '${FOLDER}' and name = '${esc(name)}' and '${esc(parent)}' in parents and trashed = false`;
  const found = await (await driveFetch(`/drive/v3/files?${new URLSearchParams({ q: query, fields: "files(id)", supportsAllDrives: "true", includeItemsFromAllDrives: "true" })}`)).json();
  if (found.files?.[0]) return found.files[0].id as string;
  const made = await driveFetch(`/drive/v3/files?fields=id&supportsAllDrives=true`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }),
  });
  return (await made.json()).id as string;
}

export async function listFolder(folderId?: string): Promise<DriveFile[]> {
  const id = await rootFolder(folderId);
  const q = `'${id.replace(/'/g, "")}' in parents and trashed = false`;
  const res = await driveFetch(`/drive/v3/files?${new URLSearchParams({ q, fields: FIELDS, pageSize: "200", orderBy: "folder,modifiedTime desc" })}`);
  return (await res.json()).files;
}

/**
 * Full-text search. Drive cannot scope fullText to a folder tree in one query,
 * so matches from the whole account are filtered down to the shared folder.
 */
export async function searchDrive(query: string): Promise<DriveFile[]> {
  const term = query.replace(/\\/g, "").replace(/'/g, "\\'");
  const q = `(name contains '${term}' or fullText contains '${term}') and trashed = false`;
  const root = await rootFolder();
  // shortcut: filters the 100 best matches of the whole account; page further if shared files get crowded out.
  const res = await driveFetch(`/drive/v3/files?${new URLSearchParams({ q, fields: FIELDS, pageSize: "100", supportsAllDrives: "true", includeItemsFromAllDrives: "true" })}`);
  const files: DriveFile[] = (await res.json()).files;
  const known = new Map<string, Promise<string | undefined>>();
  const keep = await Promise.all(files.map((f) => inside(root, f.parents?.[0], known)));
  return files.filter((_, i) => keep[i]).slice(0, 25);
}

export async function listFolders(): Promise<DriveFile[]> {
  const q = `mimeType = '${FOLDER}' and trashed = false`;
  const res = await driveFetch(`/drive/v3/files?${new URLSearchParams({ q, fields: FIELDS, pageSize: "100", orderBy: "modifiedTime desc" })}`);
  return (await res.json()).files;
}

export async function fileMeta(fileId: string): Promise<DriveFile> {
  const res = await driveFetch(`/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,webViewLink,modifiedTime,parents&supportsAllDrives=true`);
  return res.json();
}

/**
 * A screen-sized copy of a picture in the shared folder, straight from Drive: nothing is stored.
 * Null when the file is not a picture or sits outside the folder, since the connected account can see more than the team should.
 */
export async function driveImage(fileId: string): Promise<Response | null> {
  const root = await rootFolder();
  const res = await driveFetch(`/drive/v3/files/${encodeURIComponent(fileId)}?fields=mimeType,parents,thumbnailLink&supportsAllDrives=true`);
  const file: { mimeType: string; parents?: string[]; thumbnailLink?: string } = await res.json();
  if (!file.mimeType.startsWith("image/") || !file.thumbnailLink) return null;
  if (!(await inside(root, file.parents?.[0]))) return null;
  const image = await driveFetch(file.thumbnailLink.replace(/=s\d+$/, "=s1600"));
  return /^image\/(png|jpeg|webp|gif)\b/.test(image.headers.get("content-type") ?? "") ? image : null;
}

const EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/markdown",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

/** File contents as text, for an AI to read. Long files are cut at maxChars. */
export async function readFile(fileId: string, maxChars = 60_000) {
  await assertShared(fileId);
  const meta = await fileMeta(fileId);
  let text: string;
  const exportAs = EXPORTS[meta.mimeType];
  if (exportAs) {
    const res = await driveFetch(`/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exportAs)}`);
    text = await res.text();
  } else if (meta.mimeType.startsWith("text/") || /json|xml|csv|markdown/.test(meta.mimeType)) {
    const res = await driveFetch(`/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`);
    text = await res.text();
  } else if (meta.mimeType === FOLDER) {
    const files = await listFolder(fileId);
    text = files.map((f) => `- ${f.name} (${f.mimeType}, id ${f.id})`).join("\n");
  } else {
    throw new Error(`Cannot read ${meta.mimeType} files as text. Open it in Drive: ${meta.webViewLink}`);
  }
  const truncated = text.length > maxChars;
  return { ...meta, truncated, text: truncated ? text.slice(0, maxChars) : text };
}

/** Create a Google Doc from markdown in the shared folder (or a sub-folder). */
export async function createDoc(actor: Actor, name: string, markdown: string, folderId?: string) {
  const parent = await rootFolder(folderId);
  const boundary = "hq" + Math.random().toString(36).slice(2);
  const metadata = { name, mimeType: "application/vnd.google-apps.document", parents: [parent] };
  const body =
    `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\ncontent-type: text/markdown; charset=UTF-8\r\n\r\n${markdown}\r\n--${boundary}--`;
  const res = await driveFetch(`https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,modifiedTime`, {
    method: "POST",
    headers: { "content-type": `multipart/related; boundary=${boundary}` },
    body,
  });
  const file: DriveFile = await res.json();
  await db.$transaction((tx) => logActivity(tx, actor, "drive", file.id, "created", `Created Google Doc "${file.name}"`));
  return file;
}

export const NEW_KINDS = {
  doc: { mimeType: "application/vnd.google-apps.document", label: "Google Doc" },
  sheet: { mimeType: "application/vnd.google-apps.spreadsheet", label: "Google Sheet" },
  slides: { mimeType: "application/vnd.google-apps.presentation", label: "Google Slides" },
  folder: { mimeType: FOLDER, label: "folder" },
} as const;
export type NewKind = keyof typeof NEW_KINDS;

/** An empty Doc, Sheet, Slides or folder in the shared folder (or a sub-folder). */
export async function createFile(actor: Actor, kind: NewKind, name: string, folderId?: string) {
  const parent = await rootFolder(folderId);
  const res = await driveFetch(`/drive/v3/files?fields=id,name,mimeType,webViewLink,modifiedTime`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: name.trim().slice(0, 200), mimeType: NEW_KINDS[kind].mimeType, parents: [parent] }),
  });
  const file: DriveFile = await res.json();
  await db.$transaction((tx) => logActivity(tx, actor, "drive", file.id, "created", `Created ${NEW_KINDS[kind].label} "${file.name}"`));
  return file;
}

export async function linkFile(actor: Actor, fileId: string, target: { taskId?: string; noteId?: string; meetingId?: string }) {
  if (!target.taskId && !target.noteId && !target.meetingId) throw new Error("Link to a task, note or meeting");
  await assertShared(fileId);
  const meta = await fileMeta(fileId);
  return db.$transaction(async (tx) => {
    const link = await tx.driveLink.create({
      data: { fileId: meta.id, name: meta.name, mimeType: meta.mimeType, url: meta.webViewLink, ...target, ...by(actor) },
    });
    await logActivity(tx, actor, "drive", meta.id, "linked", `Linked "${meta.name}"`);
    return link;
  });
}

export async function unlinkFile(actor: Actor, linkId: string) {
  await db.$transaction(async (tx) => {
    const link = await tx.driveLink.delete({ where: { id: linkId } });
    await logActivity(tx, actor, "drive", link.fileId, "unlinked", `Unlinked "${link.name}"`);
  });
}
