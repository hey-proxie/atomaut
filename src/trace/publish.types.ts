import type { Held, PutOff } from "./reports/memory-share.types.ts";
import type { conditionalReader } from "./github-reads/conditional-github-reads.ts";
import type { Ask } from "./github-reads/conditional-github-reads.types.ts";
import type { WantedRow } from "./github-reads/recent-closed-rows.types.ts";

/** A row page's drawing: the input it was drawn from (its issue's `updated_at`) and when it was drawn. */
export type DrawnRow = { input: string; at: number };

/** The stamp of a publication: when it ran, the head of each repository it read, and the row pages it drew. */
export type Stamp = { at: number; heads: Record<string, string>; rows: Record<string, DrawnRow> };

/** One page to render: the map, or the swimlane of `row`. */
export type Page = { kind: "map" | "row"; row?: number; out: string };

/** Renders one page, under the lease the batch holds. */
export type Render = (page: Page, share?: Held) => void;

/** Renders one page into the staging directory, with no lease of its own. */
export type PageRenderer = (page: Page) => void;

/** Takes the batch's lease, or says why it is put off. */
export type Lease = () => Promise<Held | PutOff>;

/** What a run did: whether it published, why, which pages, and why it was put off when it was. */
export type Published = { ran: boolean; reason: string | null; pages: string[]; held: string[]; putOff?: string };

/** The counts of the GitHub reads of a run: how many were asked, and how many were answered 304. */
export type ReadCounts = { asked: number; notModified: number };

/** A run's result with the counts of its reads. */
export type PublishedRun = Published & { reads: ReadCounts };

/** The options of the renderer: the calls a process map may spend, and the time of the run. */
export type RendererOptions = { calls: number; now: number };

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

/** The inputs of placing the pages: the staging directory, the directory they are published into, and the pages. */
export type PlacePagesInput = { staging: string; out: string; pages: { file: string; held: boolean }[] };

/** A file to write into the staging directory, then to move into the directory it is published into. */
export type TextWrite = { staging: string; out: string; file: string; text: string };

/** The inputs of the stamp's rows: the rows wanted, the pages this run has, the stamp of the last publication, and the time. */
export type RowsToStampInput = { wanted: WantedRow[]; pages: { file: string; held: boolean }[]; stamp: Stamp | null; now: number };

/** The inputs of rendering every page: the staging directory, the rows, the rows already in place and the renderer. */
export type RenderAllInput = { staging: string; rows: number[]; held: Set<number>; render: PageRenderer };

/** A page that was rendered into the staging directory: its file, its label and whether it is still in place. */
export type RenderedPage = { file: string; label: string; held: boolean };

/** A page to render, with its file, its label and its page. */
export type PageToRender = { file: string; label: string; page: Page };

/** The inputs of one page's outcome: the page, the rows in place and the renderer. */
export type RenderOutcomeInput = { page: Page; held: Set<number>; render: PageRenderer };

/** The outcome of one page: whether it is still in place, and why it failed when it did. */
export type RenderOutcome = { held: boolean; failure: string | null };

/** The inputs of whether a page still holds: the row it is of, the stamp, the directory and the time. */
export type PageHoldsInput = { wanted: WantedRow; stamp: Stamp | null; out: string; now: number };

/** A link on the index page: the file and its label. */
export type PageLink = { file: string; label: string };

/** The inputs of the index page: when it was generated, why, the heads read, the pages and the failures. */
export type IndexPageInput = { generatedAt: number; reason: string; heads: Record<string, string>; pages: { file: string; label: string }[]; failed: string[] };

/** The inputs of whether a run must regenerate: the heads, the stamp, the time, the age and the gap. */
export type WhyRunInput = { heads: Record<string, string>; stamp: Stamp | null; now: number; maxAgeMs: number; minGapMs?: number };

/** The arguments of a publication, parsed from the command line. */
export type PublishArguments = { out: string; maxAgeMs: number; recent: number; rows: number[]; calls: number };

/** The fixture of a GitHub read in a test: the answers it gives, and the calls it logs. */
export type GhFixture = { ask: any; log?: any[]; heads?: any; closed?: any };

/** A page of a test's fixture renderer: its row, kind and output file. */
export type TestPage = { row: any; kind?: any; out?: any };

/** A page as a test's renderer receives it. */
export type TestRenderPage = { kind: any; row: any; out: any };

/** A test's renderer of one page. */
export type RenderPageFunction = (page: TestRenderPage) => void;

/** The options of a test's publisher run: the renderer, the clock and the overrides. */
export type GoOptions = { render: RenderPageFunction | (() => never); calls?: any[]; at?: number; over?: object };

/** The overrides of a test's `pageStillHolds`. */
export type HoldsOverrides = { wanted?: WantedRow; now?: number; stamp?: Stamp; out?: string };

/** A closed issue in a test's fixture list. */
export type TestIssue = { number: number; closed_at: string; updated_at: string; pull_request?: object };

/** The issues a test's fixture holds, and the list they are served in. */
export type IssuesAndServed = { issues: any[]; served: any[] };

/** The window of a test's closed-rows read: the earliest closing time, the count, and the label of the assertion. */
export type SinceCount = { since: number; count: number; label: string };

/** One request a test logs: its path, what was sent, and the status answered. */
export type LogEntry = { path: any; sent: any; status: number };

/** The commit of a test's branch reply. */
export type CommitBody = { sha: any; extra: string };

/** The body a test's ETag is made of: a list, or a commit reply. */
export type EtagBody = any[] | { commit: CommitBody };

/** How many reads a test's closed-rows read made, and how many of them were the whole list. */
export type ReadingCounts = { asked: number; wholeListPages: number };

/** A test's source of numbers. */
export type NextNumber = () => number;

/** A test's body, which may throw. */
export type TestBody = () => unknown;

/** A test's reducer of a reply body. */
export type Reducer = (argument0: any) => any;

/** A test's reply to a list request, by path. */
export type ListReply = (path?: any) => any;
