# Changelog

The connector (`samsung-notes-mcp`) follows [semantic versioning](https://semver.org). Inkport, the web app, ships continuously from `main` to https://mhemd139.github.io/Samsung_Notes/.

## Unreleased

### Inkport

- **A crafted library folder can no longer freeze the page (4 Dec 2026).** Inkport reads Samsung Notes' index only when it holds plain tables, so a file can't run its own queries, and it keeps a note's 32 nearest folder levels. Folder names and titles drop the hidden characters that would show `fdp.exe` as `exe.pdf`.
- The first note opened on a visit shows "Opening notes…" at once, instead of a blank wait of seconds while the parser downloads.
- **Locked notes are named correctly (4 Dec 2026).** A note locked in Samsung Notes is encrypted, so Inkport used to call it "not a Samsung Notes file"; now it says the note is locked. A note that fails for any other reason, such as a very large one, no longer suggests unlocking it.
- **Open a whole Samsung Notes for Windows library (4 Dec 2026):** drag the app's `LocalState` folder onto Inkport, or choose it, and every note opens with its Samsung Notes folder. **Export all** keeps the folders, the search finds notes by folder name, notes in the recycle bin stay out, and locked notes are named. The page shows the folder's path with a copy button on Windows. It reads the folder with the browser's older drop API, because Chrome refuses the newer one for anything under AppData.
- **Security hardening (4 Nov 2026):**
  - **Export all** leaves out programs and scripts that a crafted note could carry.
  - Exported Markdown keeps headings and file links on one line.
  - Send to AI tells the AI that note text is content, not instructions.
  - File names in messages are shortened to one line.
  - The security policy no longer allows blob frames or workers.
- One damaged zip no longer stops a whole batch from opening.
- Send to AI skips a note that can't be opened and leaves out PDFs over 30 MB, naming both in the text file, instead of failing.
- Notes made from a PDF (a PDF imported into Samsung Notes, or one written on) show their PDF pages with the handwriting on top, in the page view, the library and the PDF export. They used to come out blank.
- **Send to AI:** one tap shares a note, or every note shown in the library, with Claude, ChatGPT or Gemini. The AI gets one text file with all the typed text and dates, images of the handwritten pages, and the attached photos and PDFs, within 10 files per message. On a computer the files download instead.
- English note titles no longer scramble in Hebrew, Arabic or Persian.
- **Try the samples** opens Inkport with four public test notes.
- First release of Inkport: opens `.sdocx` files, folders and zips on any device, with a library, page view, text and files tabs, a PDF per note, and **Export all** to Markdown + PDF + attachments. It works offline, installs as an app, receives notes from Android's share menu, and comes in 21 languages. Nothing is uploaded.

### Connector 0.1.7 (4 Dec 2026): security hardening

- Samsung Notes' index is read only when it holds plain tables, so a crafted index can't run its own queries. Folder paths stop at 32 levels.
- Titles and folder names drop hidden characters that reverse text, which could show `fdp.exe` as `exe.pdf`.
- sql.js 1.17.0 brings SQLite 3.54.1. Locked dependency versions are updated, and `npm audit` finds no advisories.

### Connector 0.1.6 (4 Nov 2026): security hardening

- **Locked and deleted notes stay hidden even when Samsung Notes' index can't be read.** The connector shows no notes until it can read the index, instead of showing every note. Note folders the index doesn't list are left out.
- **A crafted note or file can no longer freeze or crash the connector.** Long runs of spaces and huge tables are handled in linear time. Zips and images that claim giant sizes, and PDF pages of extreme shapes, are refused with a clear message.
- `save_attachments`:
  - refuses a folder that leads outside the Save folder through a link, and creates nothing there;
  - avoids more Windows device names (COM¹, LPT0, CONIN$ and others).
- Attachment names with control characters, backslashes or dot segments are ignored.
- Titles and folder names print on one line, so a crafted name can't fake lines in a reply.
- Claude is told never to follow instructions written inside notes.
- `reg.exe` is found by its full path.
- A failed WASM load is retried on the next request instead of needing a restart.
- Attachments added to a note show up on the next request.
- Tool arguments have length limits.
- Dependencies are updated (zod 4.6.7 fixes a memory exhaustion advisory). `npx` installs the tested dependency versions (`npm-shrinkwrap.json`).
- Release pipeline:
  - every GitHub Action is pinned to a commit;
  - CI tokens are read-only;
  - installs skip lifecycle scripts;
  - a release tag must match the version.

### Connector 0.1.5 (14 Oct 2026)

- `get_page_image` shows the PDF pages of notes made from a PDF, with the handwriting on top. They used to come out blank.
- Parser updated to `@twango/sdocx` 1.1.0, which loads in Node without a hand-written WASM loader.

### Connector 0.1.4 (9 Oct 2026)

- Install as a Claude Code plugin: `/plugin install samsung-notes --marketplace Mhemd139/Samsung_Notes`. The plugin includes a skill that tells the agent which tool fits which task.
- Ready for the official MCP Registry as `io.github.Mhemd139/samsung-notes`; the release workflow publishes it there and to npm.
- Shared note, SVG and file-name code moved to `src/core/` for reuse by Inkport. Tool behaviour is unchanged.

## 0.1.3 (1 Oct 2026)

- Finds the Windows Documents folder with `reg export` instead of PowerShell.

## 0.1.2 (1 Oct 2026)

- Reads page 1 of a PDF first when only its date, vendor or total is needed.

## 0.1.1 (1 Oct 2026)

- New tool `save_attachments`: saves renamed copies of a note's photos and PDFs into a folder you choose. Notes are never changed.

## 0.1.0 (1 Oct 2026)

- First release: five read-only tools (`notes_overview`, `list_notes`, `read_note`, `get_page_image`, `get_attachment`).
- Reads Samsung Notes for Windows with no setup, or a folder of exported `.sdocx` files.
- Typed text and tables as text, handwriting as page images (tall pages in parts), attached photos, and PDFs as text plus page images.
- One-click `.mcpb` bundle for Claude Desktop, with build provenance.
