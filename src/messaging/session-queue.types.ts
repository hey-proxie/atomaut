import type { createSessionQueue } from "./session-queue.ts";

/** One ask in the queue: the closed schema, every field a string. */
export type Ask = { id: string; askedAt: string; approvedByMessage: string; what: string; why: string; resultWanted: string };

/** The delivery ledger as the queue reads and writes it. */
export type QueueLedger = { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; };

/** The queue's working state: its file, its ledger, the clock and the id maker. */
export type Desk = { path: string; ledger: QueueLedger; now: () => number; newId: () => string; };

/** What a command says, and whether it was done or refused. */
export type Reply = { outcome: "done" | "refused"; say: string; };

/** A new ask as the command gives it: the message ref of the chairman's OK, his words from stdin or null, and the three fields. */
export type NewAsk = { ref: string; words: string | null; what: string; why: string; resultWanted: string; };

/** The closing of an ask: its id, its one-line result and whether it was a hand-fix. */
export type Closing = { id: string; result: string; handFix: boolean; };

/** The options of the queue: its file, its ledger, the clock and, optionally, the id maker. */
export type SessionQueueDependencies = { path: string; ledger: QueueLedger; now: () => number; newId?: () => string; };

/** An ask found in the queue, with its state. */
export type FoundAsk = { ask: Ask; taken: boolean; done: Record<string, any> | null; };

/** What has happened to one ask: whether it was taken, and the ledger line that closed it. */
export type AskState = { taken: boolean; done: Record<string, any> | null; };

/** The input of the status line: every ask in the queue file, and the delivery ledger lines. */
export type StatusInput = { asks: Ask[]; lines: Record<string, any>[]; };

/** The input of the check on a new ask: the ledger lines, the asks already queued, its fields and the OK it names. */
export type RefusalInput = { lines: Record<string, any>[]; asks: Ask[]; fields: Record<string, string>; ref: string; words: string | null; };

/** The OK being checked: the message ref it names, and the chairman's own words from stdin or null. */
export type ApprovalCheck = { ref: string; words: string | null; };

/** Whether an OK is the chairman's, and if not, why not. */
export type ApprovalResult = { ok: true; } | { ok: false; why: string; };

/** The input of a command: its verb, its positional arguments, its option values and its stdin reader. */
export type PerformInput = { verb: string; positionals: string[]; values: Record<string, any>; stdin: () => Promise<string>; };

/** What a command prints, and the exit code it ends with. */
export type PerformResult = { lines: string[]; code: number; };

/** A function that writes one line of output. */
export type LineWriter = (line: string) => void;

/** The options of a test queue: the "Do it for me" press its ledger also holds, by ref. */
export type FreshQueueOptions = { press?: string; };

/** One case the secret refusal runs over: the queue, its file, and the file's bytes before the add. */
export type SecretRefusalCase = { queue: ReturnType<typeof createSessionQueue>; path: string; before: string; };

/** What a scan of the messaging sources found: the modules that touch the queue file, and those of them that spawn a process. */
export type ScanResult = { touching: string[]; executors: string[]; };

/** Where a command runs: its home directory and its project root. */
export type CommandPlace = { home: string; root: string; };

/** The options of a test place: whether messaging is switched on in the project. */
export type PlaceOptions = { messaging?: boolean; };
