import type { Answer, Body } from "../../board-routes/index.types.ts";
import type { McpRouteDependencies } from "../../board-routes/mcp-routes.types.ts";
import type { DecisionDependencies } from "../../decisions/decision-route.types.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { Candidate } from "../detectors.types.ts";
import type { Severity } from "../drain-order.types.ts";
import type { RunFiles } from "../gather.types.ts";
import type { HeldEntry } from "../held/held.types.ts";
import type { FilingsView, NamedGroup, Read, Refusal } from "../route.types.ts";

/** What reading and taking held filings needs of the board: where its state is, its clock and, on a board that serves one, its queue. */
export type FindingsBoard = Readonly<{ stateDir: string; now: () => number; queue?: () => Queue }>;

/** What the runs' files say of one held filing. A `text` that cannot be read is null, and `textMissing` says why; a severity or repository nobody recorded is null. */
export type WholeText = Readonly<{ text: string | null; textMissing?: string; severity: Severity | null; repository: string | null }>;

/** A held filing whose text is asked for. */
export type AskedText = Pick<HeldEntry, "id" | "runKey" | "severity">;

/** What the runs and the board's signals hold, as read once for the filings asked for. */
export type Sources = Readonly<{ runs: ReadonlyMap<string, RunFiles>; detected: ReadonlyMap<string, Candidate>; shared: ReadonlyMap<string, string> }>;

/** What one run's files are asked: the filing, the run's files and the repositories of its queue entry. */
export type RunAsk = Readonly<{ id: string; runKey: string; file: RunFiles; severity: Severity | null; queued: string | null }>;

/** One finding as a ticket's part holds it. */
export type PartFinding = Readonly<{ title: string; runKey: string | null; severity: Severity | null; repository: string | null; text: string }>;

/** What a held filing is called, and who found it. */
export type Finder = Readonly<{ title: string; runKey: string | null }>;

/** How a part's title stands: a heading in a ticket's description, a bold line in a Decisions entry. */
export type PartStyle = "heading" | "bold";

/** A line that holds a title, or stands without it. */
export type TitleWriter = (title: string | null) => string;

/** A fence the text has open at a line, or null, and the lines written so far. */
export type Neutralising = Readonly<{ open: string | null; lines: readonly string[] }>;

/** Who takes an id: a filing pass that settles it, a call that writes it, or nobody since a call wrote its mark, which no pass has read yet. */
export type TakenBy = "pass" | "call" | "written";

/** What runs while ids are taken. */
export type Run<Result> = () => Promise<Result>;

/** The findings a call has taken: every id of every group named, and each group as the parts hold it. */
export type Taken = Readonly<{ ids: readonly string[]; groups: readonly (readonly PartFinding[])[] }>;

/** What taking answers: the findings taken, or the refusal. */
export type TakeAnswer = Taken | Readonly<{ refusal: Answer }>;

/** The groups a call named, or its refusal. */
export type NamedFindings = Readonly<{ groups: readonly NamedGroup[] }> | Refusal;

/** The members of each named group, the one named first. */
export type Members = readonly (readonly Readonly<{ id: string; title: string; runKey: string | null }>[])[];

/** The held filings and the marks, and the groups named among them. */
export type Reading = Readonly<{ read: Read; members: Members; ids: readonly string[] }>;

/** The JSON body of a refusal. */
export type Refused = Readonly<{ error: string }>;

/** The JSON body of a filed or found ticket. */
export type FiledKey = Readonly<{ key: string }>;

/** A filing of taken findings: the board, the request's body and what was taken. */
export type TakenFiling = Readonly<{ board: FindingsBoard; body: Body; taken: Taken }>;

/** What a repeat of a filing knows of its first try: the ids named, every text, and the ticket found. */
export type FirstTry = Readonly<{ read: Read; entries: readonly HeldEntry[]; texts: ReadonlyMap<string, WholeText>; key: string; ticketWords: string }>;

/** What records a decision, and the board the findings are held on. */
export type DecisionWrite = Readonly<{ decisions: DecisionDependencies; board: FindingsBoard }>;

/** A decision of taken findings: where it is written, the ticket's key, the request's body and what was taken. */
export type TakenDecision = Readonly<{ write: DecisionWrite; key: string; body: Body; taken: Taken }>;

/** The request the detail of the filings is read from. */
export type DetailRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;

/** A board's dependencies that keep held filings. */
export type KeepingDependencies = McpRouteDependencies & Readonly<{ stateDir: string }>;

/** A view of the filings, or the refusal of a name in it. */
export type NamedView = Readonly<{ view: FilingsView }> | Refusal;

/** How many findings are held, how many of them are silent failures or defects, and since when the oldest of those has waited. */
export type HeldCounts = Readonly<{ findings: number; serious: number; seriousSince: number | null }>;
