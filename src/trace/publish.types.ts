import type { conditionalReader } from "./github-reads/conditional-github-reads.ts";
import type { Ask } from "./github-reads/conditional-github-reads.types.ts";
import type { WantedRow } from "./github-reads/recent-closed-rows.types.ts";
import type { Page, PageRenderer } from "./publish-program/render-pages.types.ts";
import type { Stamp } from "./publish-program/stamp.types.ts";
import type { Held, PutOff } from "./reports/memory-share.types.ts";

/** Renders one page, under the lease the batch holds. */
export type Render = (page: Page, share?: Held) => void;

/** Takes the batch's lease, or says why it is put off. */
export type Lease = () => Promise<Held | PutOff>;

/** What a run did: whether it published, why, which pages, and why it was put off when it was. */
export type Published = { ran: boolean; reason: string | null; pages: string[]; held: string[]; putOff?: string };

/** The counts of the GitHub reads of a run: how many were asked, and how many were answered 304. */
export type ReadCounts = { asked: number; notModified: number };

/** A run's result with the counts of its reads. */
export type PublishedRun = Published & { reads: ReadCounts };

/** The name and page of one repository the project declares. */
export type CodeRepository = { repo: string };

/** The options of the line a run prints: the directory the pages are published into and the age a publication may reach. */
export type SayOptions = { out: string; maxAgeMs: number };

/** The inputs of one run of the publisher. */
export type RunInputs = { out: string; repos: string[]; trackerRepo: string; recent: number; rows: number[]; ask: Ask; render: Render; lease: Lease; now: number; maxAgeMs: number; minGapMs?: number };

/** The reader of the closed-rows list, which sends no validator. */
export type FreshReader = ReturnType<typeof conditionalReader>["readFresh"];

/** The inputs of the rows a run draws: the tracker, how many closed rows, the named rows, the earliest closing time and the reader. */
export type WantedRowsInput = { trackerRepo: string; recent: number; rows: number[]; since: number; readFresh: FreshReader };

/** The inputs of one publication: the directory, the repositories, the rows, the head reader and the renderer. */
export type PublishInputs = { out: string; repos: string[]; rows: () => WantedRow[]; readHead: (repository: string) => string; render: Render; lease: Lease; now: number; maxAgeMs: number; minGapMs?: number };

/** The regeneration of a publication under its lease. */
export type Regeneration = { out: string; rows: () => WantedRow[]; render: PageRenderer; now: number; heads: Record<string, string>; stamp: Stamp | null; reason: string };

/** What a test's fixture GitHub holds, which a test changes between runs: the head of each repository and its closed issues. */
export type GhState = { heads: Record<string, string>; closed: Record<string, TestIssue[]> };

/** The fixture of a GitHub read in a test: the answers it gives, the calls it logs, and what it holds. */
export type GhFixture = GhState & { ask: Ask; log: LogEntry[] };

/** The options of a test's publisher run: the renderer, the clock and the overrides. */
export type GoOptions = { render: PageRenderer; calls?: string[]; at?: number; over?: Partial<RunInputs> };

/** The overrides of a test's `pageStillHolds`. */
export type HoldsOverrides = { wanted?: WantedRow; now?: number; stamp?: Stamp; out?: string };

/** A closed issue in a test's fixture list. */
export type TestIssue = { number: number; closed_at: string; updated_at: string; pull_request?: object };

/** The issues a test's fixture holds, and the list they are served in. */
export type IssuesAndServed = { issues: TestIssue[]; served: TestIssue[] };

/** The window of a test's closed-rows read: the earliest closing time, the count, and the label of the assertion. */
export type SinceCount = { since: number; count: number; label: string };

/** One request a test logs: its path, what was sent, and the status answered. */
export type LogEntry = { path: string; sent: string | null; status: number };

/** The commit of a test's branch reply. */
export type CommitBody = { sha: string; extra: string };

/** The body a test's ETag is made of: a list, or a commit reply. */
export type EtagBody = TestIssue[] | { commit: CommitBody };

/** How many reads a test's closed-rows read made, and how many of them were the whole list. */
export type ReadingCounts = { asked: number; wholeListPages: number };

/** A test's source of numbers. */
export type NextNumber = () => number;

/** A test's body, which may throw. */
export type TestBody = () => unknown;

/** A test's reply to a list request, by path. */
export type ListReply = (path: string) => unknown;
