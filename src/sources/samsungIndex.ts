import { readFile, stat } from "node:fs/promises";
import initSqlJs, { type SqlJsStatic } from "sql.js";
import { parseSamsungIndex, type SamsungIndex } from "../core/samsungIndex.js";

export type { IndexedNote, SamsungIndex } from "../core/samsungIndex.js";

let sqlJs: Promise<SqlJsStatic> | undefined;

// Throws when the index can't be trusted, so callers can hide notes rather than show a locked or deleted one.
export async function readSamsungIndex(dbPath: string): Promise<SamsungIndex> {
  if (await hasPendingLog(`${dbPath}-wal`)) throw new Error("Samsung Notes has unsaved index changes");
  const SQL = await (sqlJs ??= initSqlJs().catch((err: unknown) => {
    sqlJs = undefined;
    throw err;
  }));
  return parseSamsungIndex(SQL, await readFile(dbPath));
}

// A write-ahead log holds changes the main file doesn't have yet, such as a note locked a moment ago.
async function hasPendingLog(walPath: string): Promise<boolean> {
  try {
    return (await stat(walPath)).size > 0;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}
