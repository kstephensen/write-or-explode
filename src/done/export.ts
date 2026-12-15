import { isoDate, slugify } from "../lib/text";

export type DownloadFormat = "md" | "txt";

/** YYYY-MM-DD-<slug or "draft">.<ext> */
export function draftFilename(title: string, date: Date, ext: DownloadFormat): string {
  return `${isoDate(date)}-${slugify(title) || "draft"}.${ext}`;
}

/** A Google Doc's name: "YYYY-MM-DD Title", or "YYYY-MM-DD Draft". */
export function draftDocName(title: string, date: Date): string {
  return `${isoDate(date)} ${title.trim() || "Draft"}`;
}

/**
 * Paragraphs are single line breaks in the editor. In files, separate them
 * with a blank line, which Markdown needs to see separate paragraphs and
 * which reads well as plain text.
 */
export function spaceParagraphs(text: string): string {
  return text
    .split("\n")
    .map((p) => p.replace(/\s+$/, ""))
    .filter((p) => p.length > 0)
    .join("\n\n");
}

/** File body: the title (H1 in Markdown) as the first line, then the draft. */
export function draftFileContent(text: string, title: string, format: DownloadFormat): string {
  const body = spaceParagraphs(text) + "\n";
  const t = title.trim();
  if (!t) return body;
  return format === "md" ? `# ${t}\n\n${body}` : `${t}\n\n${body}`;
}

/** Copy plain text. Falls back to execCommand where the async API is unavailable (e.g. file://, older Safari). */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* fall through */
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
  document.body.append(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("Copy failed");
}

/** The file's media type, without a charset. */
export function mimeFor(format: DownloadFormat): string {
  return format === "md" ? "text/markdown" : "text/plain";
}

export function downloadText(content: string, filename: string, format: DownloadFormat): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${mimeFor(format)};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
