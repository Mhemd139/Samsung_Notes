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

// Samsung Notes for Windows' Storage.sqlite: which note folders are live, locked or in the recycle bin, and where they are filed.
export function parseSamsungIndex(SQL: SqlJsStatic, bytes: Uint8Array): SamsungIndex {
  const db = new SQL.Database(bytes);
  try {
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

function folderPaths(rows: Row[]): Map<string, string> {
  const byId = new Map(rows.map((row) => [String(row.UUID), row]));
  const parents = new Set(rows.map((row) => String(row.ParentUUID ?? "")));
  const containers = new Set(rows.filter((row) => !row.ParentUUID && parents.has(String(row.UUID))).map((row) => String(row.UUID)));
  const pathOf = (id: string, seen: Set<string>): string => {
    const row = byId.get(id);
    if (!row || containers.has(id) || seen.has(id)) return "";
    seen.add(id);
    const name = oneLine(String(row.DisplayName ?? "")) || "Unnamed folder";
    const parent = row.ParentUUID ? pathOf(String(row.ParentUUID), seen) : "";
    return parent ? `${parent}/${name}` : name;
  };
  return new Map([...byId.keys()].map((id) => [id, pathOf(id, new Set())]));
}
