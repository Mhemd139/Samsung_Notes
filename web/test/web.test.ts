import { unzipSync, zipSync } from "fflate";
import initSqlJs from "sql.js";
import { describe, expect, it } from "vitest";
import { layout, MAX_FILES, packText } from "../src/aiPack";
import { attachmentFileName, folderPath } from "../src/exporters";
import { pickedFolder, sortFiles, type LibraryFiles } from "../src/intake";
import { LANGUAGES, matchLanguage } from "../src/i18n";
import { isLockedError } from "../src/parser";
import { openLibrary } from "../src/samsungLibrary";
import { inspectNote } from "../../src/sdocx.js";
import { fixtureBytes } from "../../test/helpers.js";
import { localStateFiles, type FixtureNote } from "../../test/windowsFixture.js";

const locales = import.meta.glob<{ default: Record<string, string> }>("../src/locales/*.ts", { eager: true });
const english = locales["../src/locales/en.ts"]!.default;
const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("translations", () => {
  it("exist for every language in the picker", () => {
    const files = Object.keys(locales).map((path) => path.replace(/^.*\/|\.ts$/g, "")).sort();
    expect(files).toEqual(LANGUAGES.map(([code]) => code).sort());
  });

  it.each(Object.entries(locales))("%s has every key, nothing empty, and the same placeholders", (_, { default: strings }) => {
    expect(Object.keys(strings).sort()).toEqual(Object.keys(english).sort());
    for (const [key, value] of Object.entries(strings)) {
      expect(value.trim(), key).not.toBe("");
      expect(placeholders(value), key).toEqual(placeholders(english[key]!));
    }
  });

  it("matches browser language tags", () => {
    expect(matchLanguage("pt-BR")).toBe("pt");
    expect(matchLanguage("zh-Hant-HK")).toBe("zh-TW");
    expect(matchLanguage("zh-SG")).toBe("zh-CN");
    expect(matchLanguage("iw-IL")).toBe("he");
    expect(matchLanguage("sw")).toBeUndefined();
  });
});

// What a note locked in Samsung Notes looks like to the parser: encrypted, with Samsung's marker at the end.
const LOCKED_NOTE = "encrypted payload Document for S-Pen SDK";

describe("sortFiles", () => {
  const note = (name: string) => new File([fixtureBytes("01-basic-formatting.sdocx") as BlobPart], name);

  it("keeps .sdocx notes and recognises a note shared without its extension", async () => {
    const { notes, problems } = await sortFiles([note("Shopping.sdocx"), note("Shopping")]);
    expect(notes.map((file) => file.name)).toEqual(["Shopping.sdocx", "Shopping.sdocx"]);
    expect(problems).toEqual([]);
  });

  it("unpacks the notes inside a zip and skips macOS clutter", async () => {
    const archive = zipSync({
      "Notes/a.sdocx": fixtureBytes("01-basic-formatting.sdocx"),
      "Notes/b.SDOCX": fixtureBytes("04-marker4-highlighter.sdocx"),
      "__MACOSX/Notes/._a.sdocx": new Uint8Array([1]),
      "Notes/readme.txt": new TextEncoder().encode("hi"),
    });
    const { notes } = await sortFiles([new File([archive as BlobPart], "export.zip")]);
    expect(notes.map((file) => file.name).sort()).toEqual(["a.sdocx", "b.SDOCX"]);
  });

  it("explains files it can't open", async () => {
    const { notes, problems } = await sortFiles([
      new File(["hello"], "notes.txt"),
      new File(["old"], "lecture.snb"),
      new File([zipSync({ "x.txt": new Uint8Array([1]) }) as BlobPart], "photos.zip"),
      new File([LOCKED_NOTE], "Diary.sdocx"),
    ]);
    expect(notes).toEqual([]);
    expect(problems).toEqual([
      { name: "notes.txt", reason: "notNote" },
      { name: "lecture.snb", reason: "oldFormat" },
      { name: "photos.zip", reason: "notNote" },
      { name: "Diary.sdocx", reason: "locked" },
    ]);
  });

  it("tells a locked note from a damaged one by the parser's own error", () => {
    const failure = (bytes: Uint8Array) => {
      try {
        inspectNote(bytes);
      } catch (error) {
        return error;
      }
      throw new Error("The parser opened it.");
    };
    expect(isLockedError(failure(new TextEncoder().encode(LOCKED_NOTE)))).toBe(true);
    expect(isLockedError(failure(zipSync({ "note.note": new Uint8Array([1]) })))).toBe(false);
  });
});

describe("attachmentFileName", () => {
  it("drops the media number, keeps the extension when cutting, and numbers duplicates", () => {
    const used = new Set<string>();
    const longHebrew = `${"חשבונית מהאינסטלטור ".repeat(5)}.pdf`;
    expect(attachmentFileName("0@invoice from the plumber.PDF", used)).toBe("invoice from the plumber.pdf");
    expect(attachmentFileName(longHebrew, used)).toMatch(/^חשבונית.*\.pdf$/);
    expect(new TextEncoder().encode(attachmentFileName(longHebrew, new Set())).length).toBeLessThanOrEqual(84);
    expect(attachmentFileName("1@scan.jpg", used)).toBe("scan.jpg");
    expect(attachmentFileName("2@scan.jpg", used)).toBe("scan (2).jpg");
    expect(attachmentFileName("3@Scan.JPG", used)).toBe("Scan (3).jpg");
    expect(attachmentFileName("4@recording", used)).toBe("recording");
    expect(attachmentFileName("5@a/b:c?.png", used)).toBe("a_b_c_.png");
  });
});

describe("folderPath", () => {
  it("turns Samsung Notes folders into safe, short ZIP folders", () => {
    expect(folderPath("")).toBe("");
    expect(folderPath("Work/Ideas")).toBe("Work/Ideas/");
    expect(folderPath("../..")).toBe("Folder/Folder/");
    expect(new TextEncoder().encode(folderPath("ש".repeat(40))).length).toBeLessThanOrEqual(31);
  });
});

describe("Samsung Notes for Windows library", () => {
  const FOLDERS = [
    { uuid: "root_container", name: "Default" },
    { uuid: "f-work", parent: "root_container", name: "Work" },
    { uuid: "f-ideas", parent: "f-work", name: "Ideas" },
  ];
  const NOTES: FixtureNote[] = [
    { uuid: "n-plain", fixture: "01-basic-formatting.sdocx", title: "Plain", folderId: "f-ideas" },
    { uuid: "n-loose", fixture: "02-shapes-and-dot-calibration.sdocx" },
    { uuid: "n-locked", fixture: "03-image-placement.sdocx", title: "Diary", locked: true },
    { uuid: "n-bin", fixture: "04-marker4-highlighter.sdocx", title: "Old", deleted: true },
    { uuid: "n-unlisted", fixture: "01-basic-formatting.sdocx", indexed: false },
  ];
  const asFiles = (entries: Record<string, Uint8Array>): LibraryFiles =>
    new Map(Object.entries(entries).map(([path, data]) => [path, new File([data as BlobPart], path.slice(path.lastIndexOf("/") + 1))]));
  const library = async (extra: Record<string, Uint8Array> = {}) => asFiles({ ...(await localStateFiles(NOTES, FOLDERS)), ...extra });
  const withoutFolders = (zip: Uint8Array) => Object.entries(unzipSync(zip)).filter(([name]) => !name.endsWith("/"));
  const chosen = (path: string) => Object.defineProperty(new File(["x"], path.slice(path.lastIndexOf("/") + 1)), "webkitRelativePath", { value: path });

  it("opens live notes in their folders, names locked ones, and leaves out the recycle bin and unlisted folders", async () => {
    const { notes, problems } = await openLibrary(await library(), await initSqlJs());
    expect(notes.map(({ name, folder }) => [name, folder]).sort()).toEqual([
      ["Plain", "Work/Ideas"],
      ["n-loose", ""],
    ]);
    expect(problems).toEqual([{ name: "Diary", reason: "locked" }]);
  });

  it("rebuilds each note folder into the note it came from", async () => {
    const { notes } = await openLibrary(await library(), await initSqlJs());
    const plain = notes.find((note) => note.name === "Plain")!;
    expect(withoutFolders(await plain.bytes())).toEqual(withoutFolders(fixtureBytes("01-basic-formatting.sdocx")));
  });

  it("waits while Samsung Notes still has unsaved index changes", async () => {
    const opened = await openLibrary(await library({ "Storage.sqlite-wal": new Uint8Array([1]) }), await initSqlJs());
    expect(opened).toEqual({ notes: [], problems: [{ name: "", reason: "libraryBusy" }] });
  });

  it("says so when the library has no notes yet", async () => {
    const opened = await openLibrary(asFiles(await localStateFiles([], [])), await initSqlJs());
    expect(opened).toEqual({ notes: [], problems: [{ name: "", reason: "emptyLibrary" }] });
  });

  it("finds every library in a chosen folder, even one above it, and keeps only the index and notes", () => {
    const top = "SamsungNotes_x";
    const picked = pickedFolder([
      chosen(`${top}/LocalState/Storage.sqlite`),
      chosen(`${top}/LocalState/wdoc/n1/note.note`),
      chosen(`${top}/LocalState/RendererCache/page.bin`),
      chosen(`${top}/AC/Temp/x.sdocx`),
      chosen(`${top}/Backup/Storage.sqlite`),
      chosen(`${top}/Backup/wdoc/n2/note.note`),
    ]);
    expect(picked.files).toEqual([]);
    expect(picked.libraries.map((library) => [...library.keys()].sort())).toEqual([
      ["Storage.sqlite", "wdoc/n1/note.note"],
      ["Storage.sqlite", "wdoc/n2/note.note"],
    ]);
  });

  it("opens the notes of a chosen folder that isn't a library", () => {
    const picked = pickedFolder([chosen("Notes/a.sdocx"), chosen("Notes/readme.txt"), chosen("Notes/old/b.zip")]);
    expect(picked.files.map((file) => file.name)).toEqual(["a.sdocx", "b.zip"]);
    expect(picked.libraries).toEqual([]);
  });
});

describe("Send to AI", () => {
  it("sends separate files while they fit one message, and one PDF of images when they don't", () => {
    expect(layout(3, 2)).toEqual({ separate: true, documents: 2 });
    expect(layout(9, 0)).toEqual({ separate: true, documents: 0 });
    expect(layout(9, 1)).toEqual({ separate: false, documents: 1 });
    expect(layout(40, 12)).toEqual({ separate: false, documents: MAX_FILES - 2 });
    expect(layout(0, 12)).toEqual({ separate: false, documents: MAX_FILES - 1 });
  });

  it("writes each note's text with its dates and where its pages and files went", () => {
    const text = packText([
      {
        title: "Plumber",
        createdMs: new Date(2026, 8, 1, 14, 3).getTime(),
        modifiedMs: null,
        text: "Total | 120",
        pages: ['page 2 → "Plumber p2.jpg"'],
        files: ['"invoice.pdf"'],
        notSent: ['"memo.m4a" (a voice recording)'],
      },
      { title: "Sketch", createdMs: null, modifiedMs: null, text: "", pages: [], files: [], notSent: [] },
    ]);
    expect(text).toContain("2 Samsung Notes, shared from Inkport.");
    expect(text).toContain(
      ["=== Plumber ===", "Created: 2026-09-01 14:03", 'Pages with handwriting or drawings: page 2 → "Plumber p2.jpg"', 'Attached: "invoice.pdf"', 'Not sent: "memo.m4a" (a voice recording)', "", "Total | 120"].join("\n"),
    );
    expect(text).toContain("=== Sketch ===\n\n(No typed text.)\n");
    expect(text).not.toContain("Modified:");
  });
});
