import type { PaperworkAnswer } from "../paperwork/command-read.types.ts";

/** What each pull request's paperwork misses, and a line for each one not read. */
export type PaperworkLists = Readonly<{ lists: string[]; unread: string[] }>;

/** The paperwork a pull request is read with, by its URL. */
export type PaperworkRead = (url: string) => PaperworkAnswer;
