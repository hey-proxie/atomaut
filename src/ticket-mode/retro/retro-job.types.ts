import type { ExecResult } from "../../plugins/manifest.ts";
import type { RunEvent } from "../queue/run-log.ts";
import type { RetroItem } from "./evidence.types.ts";
import type { Lesson } from "./lessons-store.types.ts";
export type RetroDependencies = Readonly<{
  /** Whether `tickets.lessons` is on. */
  on: () => boolean;
  stateDir: string;
  /** The queue's run logs, by ticket key. */
  runLog: () => Readonly<Record<string, readonly RunEvent[]>>;
  /** Ask the model `prompt`, headless: the board's is {@link askClaude}. */
  ask: (prompt: string) => Promise<ExecResult>;
  now: () => number;
  log: (line: string) => void;
}>;

/** The file that records the day the retro last ran: `ranOn` is that day, when the file reads. */
export type RetroStateFile = { ranOn?: unknown };

/** One repository's retro input: the items its runs left, and the time the retro runs at. */
export type RepositoryRetroInput = { items: readonly RetroItem[]; now: number };

/** What the model is asked about one repository: the lessons it has and the items to read. */
export type RetroPromptInput = { lessons: readonly Lesson[]; items: readonly RetroItem[] };

/** The retro's sweep: called once per tick, it runs the day's retro the first time. */
export type RetroSweep = () => Promise<void>;

/** Asks the model one prompt, headless, and answers what it said as an exec result. */
export type RetroAsk = (prompt: string) => Promise<ExecResult>;
