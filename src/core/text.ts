import type { TextSpan } from "./note.js";

const OBJECT_CHAR = "￼";
const MAX_TITLE_LENGTH = 80;
const HIGH_SURROGATE_FIRST = 0xd800;
const HIGH_SURROGATE_LAST = 0xdbff;
const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&amp;": "&",
};

interface TableContent {
  rows?: { cells?: { content?: { text?: string } }[] }[];
}
interface CodeBlockContent {
  title?: { text?: string };
  body?: { text?: string };
}
interface ImageContent {
  media_id?: number;
}

export interface TitleParts {
  title: string;
  indexTitle?: string;
  text: string;
  modifiedMs: number | null;
}

export function buildNoteText(rawText: string, spans: TextSpan[], attachmentFiles: string[]): string {
  const pieces: string[] = [];
  const misplaced: string[] = [];
  let from = 0;
  for (const span of [...spans].sort((a, b) => a.text_index_utf16 - b.text_index_utf16)) {
    const at = span.text_index_utf16;
    const rendered = renderSpan(span, attachmentFiles);
    if (at >= from && rawText[at] === OBJECT_CHAR) {
      pieces.push(rawText.slice(from, at), rendered);
      from = at + 1;
    } else {
      misplaced.push(rendered);
    }
  }
  pieces.push(rawText.slice(from));
  // The lookbehind starts each match at the beginning of a run of spaces; without it, a long run that doesn't end
  // its line costs quadratic time.
  return decodeEntities([pieces.join(""), ...misplaced].join("\n").replaceAll(OBJECT_CHAR, ""))
    .replace(/(?<![ \t])[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function noteTitle({ title, indexTitle, text, modifiedMs }: TitleParts): string {
  const chosen = oneLine(title) || oneLine(indexTitle ?? "") || oneLine(firstLine(text));
  if (chosen) return truncate(chosen);
  return modifiedMs === null ? "Untitled note" : `Untitled note (${formatDate(modifiedMs)})`;
}

export function cutText(value: string, max: number): string {
  if (value.length <= max) return value;
  const lastKept = value.charCodeAt(max - 1);
  const end = lastKept >= HIGH_SURROGATE_FIRST && lastKept <= HIGH_SURROGATE_LAST ? max - 1 : max;
  return `${value.slice(0, end)}\n…(cut at ${max.toLocaleString("en-US")} characters)`;
}

const pad = (n: number): string => String(n).padStart(2, "0");

export function formatDate(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDateTime(ms: number): string {
  const date = new Date(ms);
  return `${formatDate(ms)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const formatPageRanges = (pages: number[]): string =>
  pages
    .reduce<[number, number][]>((runs, page) => {
      const last = runs.at(-1);
      if (last && page === last[1] + 1) last[1] = page;
      else runs.push([page, page]);
      return runs;
    }, [])
    .map(([start, end]) => (start === end ? `${start}` : `${start}–${end}`))
    .join(", ");

function renderSpan(span: TextSpan, attachmentFiles: string[]): string {
  const content = span.content ?? {};
  if ("Table" in content) return `\n${tableToMarkdown(content.Table as TableContent)}\n`;
  if ("CodeBlock" in content) {
    const block = content.CodeBlock as CodeBlockContent;
    return `\n\`\`\`${block.title?.text ?? ""}\n${block.body?.text ?? ""}\n\`\`\`\n`;
  }
  if ("Image" in content) {
    const mediaId = (content.Image as ImageContent).media_id;
    const file = attachmentFiles.find((name) => name.startsWith(`${mediaId}@`));
    return file ? `[image: ${file}]` : "[image]";
  }
  return `[${span.object_type}]`;
}

function tableToMarkdown(table: TableContent): string {
  const rows = (table.rows ?? []).map((row) =>
    (row.cells ?? []).map((cell) =>
      (cell.content?.text ?? "").replace(/(?<!\s)\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim(),
    ),
  );
  if (rows.length === 0) return "";
  const width = rows.reduce((widest, row) => Math.max(widest, row.length), 1);
  const line = (row: string[]) => `| ${row.join(" | ")} |`;
  const [header, ...body] = rows;
  // Only the header needs every column: Markdown fills short rows with empty cells, and padding each row of a
  // crafted wide-and-long table would build an enormous string.
  const fullHeader = Array.from({ length: width }, (_, i) => header![i] ?? "");
  return [line(fullHeader), `|${" --- |".repeat(width)}`, ...body.map(line)].join("\n");
}

const decodeEntities = (text: string): string =>
  text.replace(/&(?:lt|gt|quot|#39|apos|amp);/g, (entity) => ENTITIES[entity] ?? entity);

const firstLine = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => /[\p{L}\p{N}]/u.test(line) && !/^(\[image|\||```)/.test(line)) ?? "";

// A title or folder name prints on one line, so a crafted name can't fake extra lines in a tool reply,
// and without bidi overrides, which would show "fdp.exe" as "exe.pdf".
export const oneLine = (value: string): string =>
  value.replace(/[‪-‮⁦-⁩]/gu, "").replace(/[\s\p{Cc}]+/gu, " ").trim();

const truncate = (value: string): string => {
  const chars = Array.from(value);
  return chars.length > MAX_TITLE_LENGTH ? `${chars.slice(0, MAX_TITLE_LENGTH - 1).join("")}…` : value;
};
