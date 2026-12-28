import type { FileStamp } from "./verdict-reader.types.ts";

/** The fields of a verdict a reviewer wrote as JSON. */
export type JsonVerdict = Readonly<{ head: string; verdict: string; body: string }>;

/** The Markdown file beside a JSON verdict, and its stamp when this call wrote it (null when one was there already). */
export type MarkdownBeside = Readonly<{ target: string; written: FileStamp | null }>;
