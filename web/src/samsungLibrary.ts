import { zipSync } from "fflate";
import type { SqlJsStatic } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";
import { parseSamsungIndex, type IndexedNote } from "../../src/core/samsungIndex";
import { INDEX_FILE, LOG_FILE, NOTES_DIR, type LibraryFiles, type Problem } from "./intake";
import type { NoteSource } from "./library";

export interface OpenedLibrary {
  notes: NoteSource[];
  problems: Problem[];
}

let sqlite: Promise<SqlJsStatic> | undefined;

// Loaded only when a library is opened, so everyone else never downloads it.
export function loadSqlite(): Promise<SqlJsStatic> {
  sqlite ??= import("sql.js")
    .then(({ default: init }) => init({ locateFile: () => wasmUrl }))
    .catch((error: unknown) => {
      sqlite = undefined;
      throw error;
    });
  return sqlite;
}

// Follows the index, as the connector does: notes in the recycle bin and folders it doesn't list stay out, locked notes are named.
export async function openLibrary(files: LibraryFiles, SQL: SqlJsStatic): Promise<OpenedLibrary> {
  // The log holds changes the index file doesn't have yet, such as a note locked a moment ago.
  if ((files.get(LOG_FILE)?.size ?? 0) > 0) return { notes: [], problems: [{ name: "", reason: "libraryBusy" }] };
  const indexFile = files.get(INDEX_FILE);
  if (!indexFile) throw new Error(`The library has no ${INDEX_FILE}.`);
  const index = parseSamsungIndex(SQL, new Uint8Array(await indexFile.arrayBuffer()));
  const opened: OpenedLibrary = { notes: [], problems: [] };
  for (const [id, noteFiles] of filesByNote(files)) {
    const indexed = index.get(id);
    if (!indexed || indexed.deleted) continue;
    if (indexed.locked) opened.problems.push({ name: indexed.title || id, reason: "locked" });
    else opened.notes.push(noteSource(id, indexed, noteFiles));
  }
  if (!opened.notes.length && !opened.problems.length) opened.problems.push({ name: "", reason: "emptyLibrary" });
  return opened;
}

// "wdoc/<id>/media/photo.jpg" files under note <id> as "media/photo.jpg".
function filesByNote(files: LibraryFiles): Map<string, Map<string, File>> {
  const notes = new Map<string, Map<string, File>>();
  for (const [path, file] of files) {
    const [top, id, ...rest] = path.split("/");
    if (top !== NOTES_DIR || !id || !rest.length) continue;
    if (!notes.has(id)) notes.set(id, new Map());
    notes.get(id)!.set(rest.join("/"), file);
  }
  return notes;
}

// Each note folder is zipped into an .sdocx only when read, so a library of thousands of notes never sits in memory at once.
const noteSource = (id: string, indexed: IndexedNote, files: Map<string, File>): NoteSource => ({
  name: indexed.title || id,
  title: indexed.title,
  folder: indexed.folder,
  bytes: async () => {
    const entries = await Promise.all([...files].map(async ([path, file]) => [path, new Uint8Array(await file.arrayBuffer())] as const));
    return zipSync(Object.fromEntries(entries), { level: 0 });
  },
});
