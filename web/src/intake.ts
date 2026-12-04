import { unzipSync } from "fflate";

export interface Problem {
  name: string;
  reason: "notNote" | "oldFormat" | "locked" | "libraryBusy" | "emptyLibrary";
}

export interface Intake {
  notes: File[];
  problems: Problem[];
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const NOTE_FILE = /\.sdocx$/i;
const OPENABLE_IN_FOLDER = /\.(sdocx|zip)$/i;
const OLD_FORMAT = /\.(sdoc|snb|spd)$/i;
const NOTE_ENTRY = "note.note";
const LOCKED_MARKER = "Document for S-Pen SDK";
const LOCKED_TAIL_BYTES = 4096;

// Decides by content, not by name: phones often share a note without its extension, or many notes as one zip.
export async function sortFiles(files: File[]): Promise<Intake> {
  const intake: Intake = { notes: [], problems: [] };
  for (const file of files) {
    try {
      await sortFile(file, intake);
    } catch (error) {
      console.error(`Couldn't read ${file.name}`, error);
      intake.problems.push({ name: file.name, reason: "notNote" });
    }
  }
  return intake;
}

// One damaged zip names itself as a problem instead of stopping the rest of the batch.
async function sortFile(file: File, intake: Intake): Promise<void> {
  if (!(await startsWithZip(file))) {
    const reason = (await isLockedNote(file)) ? "locked" : OLD_FORMAT.test(file.name) ? "oldFormat" : "notNote";
    intake.problems.push({ name: file.name, reason });
    return;
  }
  if (NOTE_FILE.test(file.name)) {
    intake.notes.push(file);
    return;
  }
  const found = await openZip(file);
  if (found.length) intake.notes.push(...found);
  else intake.problems.push({ name: file.name, reason: "notNote" });
}

async function startsWithZip(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, ZIP_MAGIC.length).arrayBuffer());
  return ZIP_MAGIC.every((byte, i) => head[i] === byte);
}

// Samsung Notes encrypts a locked note, so it is no zip, and marks its last bytes; the parser checks the same marker.
async function isLockedNote(file: File): Promise<boolean> {
  const tail = await file.slice(-LOCKED_TAIL_BYTES).arrayBuffer();
  return new TextDecoder("latin1").decode(tail).includes(LOCKED_MARKER);
}

async function openZip(file: File): Promise<File[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let isNote = false;
  const entries = unzipSync(bytes, {
    filter: ({ name }) => {
      if (name === NOTE_ENTRY) isNote = true;
      return NOTE_FILE.test(name) && !isHidden(name);
    },
  });
  if (isNote) return [new File([bytes], `${file.name.replace(/\.[^.]*$/, "")}.sdocx`)];
  return Object.entries(entries).map(([name, data]) => new File([data], baseName(name)));
}

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const isHidden = (path: string): boolean => path.startsWith("__MACOSX/") || baseName(path).startsWith(".");

// Samsung Notes for Windows keeps its library in LocalState: the index, its write-ahead log, and one folder per note under wdoc.
export const INDEX_FILE = "Storage.sqlite";
export const LOG_FILE = "Storage.sqlite-wal";
export const NOTES_DIR = "wdoc";

// Paths inside LocalState, such as "wdoc/<id>/note.note".
export type LibraryFiles = Map<string, File>;

export interface Gathered {
  files: File[];
  libraries: LibraryFiles[];
}

// Must be called inside the drop event: the browser forgets the dropped items once the event returns.
// Uses the older Entries API on purpose: Chrome refuses File System Access handles for anything under AppData, where the library lives.
export async function droppedItems(transfer: DataTransfer): Promise<Gathered> {
  const entries = [...transfer.items]
    .map((item) => item.webkitGetAsEntry())
    .filter((entry): entry is FileSystemEntry => entry !== null);
  const gathered: Gathered = { files: [], libraries: [] };
  if (!entries.length) gathered.files.push(...transfer.files);
  else await collect(entries, false, gathered);
  return gathered;
}

// A library is found whether the LocalState folder itself, a folder above it, or everything inside it was dropped.
async function collect(entries: FileSystemEntry[], insideFolder: boolean, gathered: Gathered): Promise<void> {
  if (isLibrary(entries)) {
    gathered.libraries.push(await libraryFiles(entries));
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory) await collect(await readFolder(entry as FileSystemDirectoryEntry), true, gathered);
    else if (!insideFolder || OPENABLE_IN_FOLDER.test(entry.name)) gathered.files.push(await fileOf(entry as FileSystemFileEntry));
  }
}

const isLibrary = (entries: FileSystemEntry[]): boolean =>
  entries.some((entry) => entry.isFile && entry.name === INDEX_FILE) && entries.some((entry) => entry.isDirectory && entry.name === NOTES_DIR);

// Reads only the index and the notes: LocalState also holds caches and thumbnails worth thousands of files.
async function libraryFiles(entries: FileSystemEntry[]): Promise<LibraryFiles> {
  const files: LibraryFiles = new Map();
  for (const entry of entries) {
    if (entry.isFile && (entry.name === INDEX_FILE || entry.name === LOG_FILE)) files.set(entry.name, await fileOf(entry as FileSystemFileEntry));
    else if (entry.isDirectory && entry.name === NOTES_DIR) await addTree(entry as FileSystemDirectoryEntry, `${NOTES_DIR}/`, files);
  }
  return files;
}

async function addTree(folder: FileSystemDirectoryEntry, prefix: string, files: LibraryFiles): Promise<void> {
  for (const entry of await readFolder(folder)) {
    const path = prefix + entry.name;
    if (entry.isDirectory) await addTree(entry as FileSystemDirectoryEntry, `${path}/`, files);
    else files.set(path, await fileOf(entry as FileSystemFileEntry));
  }
}

// A folder chosen with the folder picker arrives as a flat list, each file carrying its path from the chosen folder.
export function pickedFolder(files: File[]): Gathered {
  const paths = new Map(files.map((file) => [file.webkitRelativePath, file]));
  const all = [...paths.keys()];
  const roots = all
    .filter((path) => path.endsWith(`/${INDEX_FILE}`))
    .map((path) => path.slice(0, -INDEX_FILE.length))
    .filter((root) => all.some((path) => path.startsWith(`${root}${NOTES_DIR}/`)));
  if (!roots.length) return { files: files.filter((file) => OPENABLE_IN_FOLDER.test(file.name)), libraries: [] };
  return { files: [], libraries: roots.map((root) => libraryAt(root, paths)) };
}

function libraryAt(root: string, paths: Map<string, File>): LibraryFiles {
  const library: LibraryFiles = new Map();
  for (const [path, file] of paths) {
    const inner = path.slice(root.length);
    if (path.startsWith(root) && (inner === INDEX_FILE || inner === LOG_FILE || inner.startsWith(`${NOTES_DIR}/`))) library.set(inner, file);
  }
  return library;
}

const fileOf = (entry: FileSystemFileEntry): Promise<File> => new Promise((resolve, reject) => entry.file(resolve, reject));

async function readFolder(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return all;
    all.push(...batch);
  }
}
