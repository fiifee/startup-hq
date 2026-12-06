// Test-only stand-in for the Google Drive/Sheets REST API, installed as global fetch.
type Tab = { sheetId: number; title: string; cells: unknown[][] };
export const book: { tabs: Tab[] } = { tabs: [] };

const colIndex = (c: string) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
function parseRange(r: string) {
  const m = decodeURIComponent(r).match(/^'?(.+?)'?!([A-Z]+)(\d+)/)!;
  const tab = book.tabs.find((t) => t.title === m[1].replace(/''/g, "'"));
  if (!tab) throw new Error(`no tab ${m[1]}`);
  return { tab, col: colIndex(m[2]), row: Number(m[3]) - 1 };
}
const serial = (iso: string) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86_400_000);
function entered(v: unknown, mode: string) {
  if (mode !== "USER_ENTERED" || typeof v !== "string") return v;
  if (v.startsWith("'")) return v.slice(1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return serial(v);
  if (v === "") return "";
  if (v.startsWith("=")) throw new Error(`formula written: ${v}`);
  return v;
}
function put(tab: Tab, row: number, col: number, values: unknown[][], mode: string) {
  values.forEach((line, i) => line.forEach((v, j) => {
    while (tab.cells.length <= row + i) tab.cells.push([]);
    tab.cells[row + i][col + j] = entered(v, mode);
  }));
}
const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });

export const calls: string[] = [];
// Minimal Drive: files by id, a flag to make copies fail.
type DFile = { id: string; name: string; mimeType: string; parents: string[]; webViewLink: string };
export const drive = { files: new Map<string, DFile>(), failCopy: false, n: 0 };
const addFile = (f: Omit<DFile, "id" | "webViewLink">) => {
  const id = `fakeid-${++drive.n}-padding`;
  const file = { ...f, id, webViewLink: `https://drive.google.com/file/d/${id}/view` };
  drive.files.set(id, file);
  return file;
};
export const seedFile = (name: string, parents: string[]) => addFile({ name, mimeType: "application/pdf", parents });
globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = new URL(String(input));
  const method = init.method ?? "GET";
  const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : null;
  calls.push(`${method} ${url.pathname}`);
  if (url.hostname === "oauth2.googleapis.com") return json({ access_token: "t", expires_in: 3600 });
  const folderMime = "application/vnd.google-apps.folder";
  if (url.pathname === "/drive/v3/files" && method === "GET") {
    const q = url.searchParams.get("q")!;
    const name = q.match(/name = '((?:[^'\\]|\\.)*)'/)![1].replace(/\\(.)/g, "$1");
    const parent = q.match(/and '([^']+)' in parents/)![1];
    return json({ files: [...drive.files.values()].filter((f) => f.mimeType === folderMime && f.name === name && f.parents.includes(parent)) });
  }
  if (url.pathname === "/drive/v3/files" && method === "POST" && body.mimeType === folderMime) return json(addFile({ name: body.name, mimeType: folderMime, parents: body.parents }));
  const copy = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)\/copy$/);
  if (copy) {
    if (drive.failCopy) return new Response("boom", { status: 500 });
    return json(addFile({ name: body.name, mimeType: drive.files.get(copy[1])!.mimeType, parents: body.parents }));
  }
  const meta = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
  if (meta && method === "GET") return json(drive.files.get(meta[1]));
  if (url.pathname === "/drive/v3/files" && method === "POST") {
    book.tabs = [{ sheetId: 0, title: "Sheet1", cells: [] }];
    return json({ id: "sheet1", name: body.name, mimeType: body.mimeType, webViewLink: "https://x", modifiedTime: "" });
  }
  const p = url.pathname.replace("/v4/spreadsheets/sheet1", "");
  if (p === ":batchUpdate") {
    for (const r of body.requests) {
      if (r.updateSheetProperties) book.tabs.find((t) => t.sheetId === r.updateSheetProperties.properties.sheetId)!.title = r.updateSheetProperties.properties.title;
      if (r.addSheet) book.tabs.push({ sheetId: r.addSheet.properties.sheetId, title: r.addSheet.properties.title, cells: [] });
      if (r.deleteDimension) {
        const { sheetId, startIndex, endIndex } = r.deleteDimension.range;
        book.tabs.find((t) => t.sheetId === sheetId)!.cells.splice(startIndex, endIndex - startIndex);
      }
    }
    return json({});
  }
  if (p === "/values:batchUpdate") {
    for (const d of body.data) {
      const { tab, row, col } = parseRange(d.range);
      put(tab, row, col, d.values, body.valueInputOption);
    }
    return json({});
  }
  if (p === "/values:batchGet") {
    return json({ valueRanges: url.searchParams.getAll("ranges").map((r) => ({ values: parseRange(r).tab.cells.map((l) => [...l].map((c) => c ?? "")) })) });
  }
  if (p.startsWith("/values/") && method === "PUT") {
    const { tab, row, col } = parseRange(p.slice(8));
    put(tab, row, col, body.values, url.searchParams.get("valueInputOption")!);
    return json({});
  }
  if (p === "" && method === "GET") return json({ sheets: book.tabs.map((t) => ({ properties: { sheetId: t.sheetId, title: t.title } })) });
  throw new Error(`unhandled ${method} ${url}`);
}) as typeof fetch;
