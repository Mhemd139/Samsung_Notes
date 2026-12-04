import type { Database, SqlJsStatic } from "sql.js";
import { oneLine } from "./text.js";

export interface IndexedNote {
  folder: string;
  deleted: boolean;
  locked: boolean;
  title: string;
}

export type SamsungIndex = Map<string, IndexedNote>;

type Row = Record<string, unknown>;

const MAX_FOLDER_DEPTH = 32;

// A crafted file can make NoteDB a view, a virtual table or a table with computed columns, and reading it would then run
// the file's own SQL. Plain tables only hold data, so reading them takes time in proportion to the file's size.
const PLAIN_TABLES = `SELECT t.name FROM pragma_table_list AS t
  WHERE t.schema = 'main' AND t.type = 'table' AND t.name IN ('NoteDB', 'CategoryTreeDB')
    AND NOT EXISTS (SELECT 1 FROM pragma_table_xinfo(t.name) WHERE hidden <> 0)`;

// Samsung Notes for Windows' Storage.sqlite: which note folders are live, locked or in the recycle bin, and where they are filed.
export function parseSamsungIndex(SQL: SqlJsStatic, bytes: Uint8Array): SamsungIndex {
  const db = new SQL.Database(bytes);
  try {
    if (queryRows(db, PLAIN_TABLES).length !== 2) throw new Error("Storage.sqlite is not a Samsung Notes index.");
    const folders = folderPaths(queryRows(db, "SELECT UUID, ParentUUID, DisplayName FROM CategoryTreeDB"));
    const notes: SamsungIndex = new Map();
    for (const row of queryRows(db, "SELECT UUID, CategoryUUID, DeletedStatus, IsLocked, Title FROM NoteDB")) {
      notes.set(String(row.UUID), {
        folder: folders.get(String(row.CategoryUUID ?? "")) ?? "",
        deleted: Number(row.DeletedStatus ?? 0) !== 0,
        locked: Number(row.IsLocked ?? 0) !== 0,
        title: String(row.Title ?? ""),
      });
    }
    return notes;
  } finally {
    db.close();
  }
}

function queryRows(db: Database, sql: string): Row[] {
  const statement = db.prepare(sql);
  const rows: Row[] = [];
  while (statement.step()) rows.push(statement.getAsObject());
  statement.free();
  return rows;
}

// Walks up from each folder and keeps its 32 nearest levels, so a crafted chain or loop stays fast and short.
function folderPaths(rows: Row[]): Map<string, string> {
  const byId = new Map(rows.map((row) => [String(row.UUID), row]));
  const parents = new Set(rows.map((row) => String(row.ParentUUID ?? "")));
  const containers = new Set(rows.filter((row) => !row.ParentUUID && parents.has(String(row.UUID))).map((row) => String(row.UUID)));
  const pathOf = (id: string): string => {
    const names: string[] = [];
    const seen = new Set<string>();
    let at = id;
    let row = byId.get(at);
    while (row && !containers.has(at) && !seen.has(at) && names.length < MAX_FOLDER_DEPTH) {
      seen.add(at);
      names.push(oneLine(String(row.DisplayName ?? "")) || "Unnamed folder");
      at = String(row.ParentUUID ?? "");
      row = row.ParentUUID ? byId.get(at) : undefined;
    }
    return names.reverse().join("/");
  };
  return new Map([...byId.keys()].map((id) => [id, pathOf(id)]));
}
