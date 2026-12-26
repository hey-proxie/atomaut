import type { NodeStripFact } from "../host/node-strips-types.types.ts";
import type { boardTruthTable } from "../board/board-truth-audit.ts";
import type { IdleRows } from "../idle-with-open-rows.types.ts";
import type { ToolAgreement } from "./index.types.ts";

/** An open row as the state-label rule reads it: its number, its state, its creation time, and its labels. */
export type StateLabelRow = { number: number; state?: string; createdAt?: string; labels?: (string | { name?: string; })[]; };

/** The input of the state-label reading: the open rows, or `null` when they could not be read, and the time the grace is measured from. */
export type StateLabelReadingInput = { rows: StateLabelRow[] | null; now?: number; };

/** A row that is not in exactly one state: its number, its labels, and whether it has none (`NONE`) or more than one (`MANY`). */
export type StateLabelFinding = { number: number; labels: string[]; kind: "NONE" | "MANY" };

/** The board table's input, as `boardTruthTable` takes it. */
export type BoardTruthTableInput = Parameters<typeof boardTruthTable>[0];

/** The inputs of the board-truth readings: the board audit, the day its table is for, and the pairs offered this tick. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the offers read gives null when it could not be read (tick-facts.boardTruthOffers) and the caller leaves the key out when it does not ask (fleet-build-readings.ts askedReadings), two facts the readings keep apart
export type BoardTruthReadingsInput = { audit: BoardTruthTableInput | null; day?: string; offers?: BoardTruthOffer[] | null; };

/** The findings and unread questions of one board audit, as the board-truth reading reads them. */
export type BoardTruthAuditFacts = { findings: { question: string; number: number; }[]; unread: string[]; };

/** The input of the board-truth reading: the board audit, or `null` when the board could not be read, and the day its table is for. */
export type BoardTruthReadingInput = { audit: BoardTruthAuditFacts | null; day?: string; };

/** One pair the board disagreed on: how many times it has been offered, and the last tick it was on the board (epoch ms). */
export type BoardTruthPairs = Record<string, { offers: number; lastSeen: number; }>;

/** One offer the pair step makes: the `(row, question)` pair, and the discriminator it is keyed on (`board-disagrees-with-reality@<pair>`, with `:<n>` from its second offer). */
export type BoardTruthOffer = { pair: string; discriminator: string; };

/** The input of the pair step: the pairs the board has offered, the disagreeing pairs this tick, and the tick's time. */
export type BoardTruthPairStepInput = { pairs: BoardTruthPairs; present: string[]; now: number; };

/** The result of the pair step: the pairs with this tick's sightings recorded, and the offers this tick makes. */
export type BoardTruthPairStepResult = { pairs: BoardTruthPairs; offers: BoardTruthOffer[]; };

/** The input of the idle-with-open-rows reading: the idle answer, `null` for a held row, or an unread one. */
export type IdleSignalInput = { idle: IdleRows };

/** A pull request as the circle reading needs it: the fields the gate's `prsRead` already carries (`repo` is on a PR of any repository but the first). */
export type CirclePr = { number: number, repo?: string, labels?: (string | { name?: string })[], body?: string, statusCheckRollup?: any[] };

/** An open row as the circle reading needs it: its number, its body, and the rows that block it. */
export type CircleRow = { number: number, body?: string, blockedBy?: { nodes?: { number?: number }[] } };

/** A row the gate shelved against a pull request that waits on it: the row, the pull request's name, the route back, and why the PR is not its own. */
export type ShelvedCircle = { row: number, pr: string, waits: string, declared: string };

/** The input of the shelved-circle finder: the shelved rows, the pull requests, the open rows, and the tracker's repository. */
export type ShelvedCirclesInput = { shelved: ReadonlyMap<number, string>; prs: CirclePr[]; rows: CircleRow[]; trackerRepo?: string; };

/** The input of the circles one pull request makes against the shelved rows. */
export type CirclesAgainstInput = { pr: CirclePr; shelved: ReadonlyMap<number, string>; rows: CircleRow[]; trackerRepo: string; };

/** The input of the route from a pull request back to a shelved row. */
export type RouteBackInput = { pr: CirclePr; closed: number[]; rows: CircleRow[]; row: number; trackerRepo: string; };

/** The input of the route through one row the pull request closes. */
export type ClosedRouteInput = { number: number; rows: CircleRow[]; row: number; };

/** The input of the explanation of why a pull request is not the row's own PR. */
export type NotOwnPrInput = { pr: CirclePr; row: number; trackerRepo: string; };

/** The input of the shelved-circle reading: the circles found, or `null` when the reads they need were refused. */
export type ShelvedCircleReadingInput = { circles: ShelvedCircle[] | null; };

/** One declared copy: where it came from and where it sits (both relative to the checkout), how many lines its own header says it changed (`null` when the header says none), the original's text (`null` when it could not be read) and the copy's text. */
export type CopyPair = { original: string, copy: string, allowedLines: number | null, originalText: string | null, copyText: string, comparedIn?: string };

/** The result of the tool-version read: the tool's agreement, from the child that read it. */
export type ToolAgreementRead = { now: number; result: ToolAgreement; };

/** The input of the tool-version reading: the agreement read, or `null` when the read was refused. */
export type ToolVersionReadingInput = { agreement: { result: ToolAgreement; } | null; };

/** The input of the node-cannot-strip reading: the fact the host read, or `null` when the read was refused. */
export type NodeStripReadingInput = { fact: NodeStripFact | null; };

/**
 * The code host's listing of what a team reaches (`teamRepositoriesTextOf`) is one `full_name<TAB>admin<TAB>maintain<TAB>push<TAB>triage<TAB>pull` line per repository.
 */
export type TeamRepository = { repo: string, level: string };

/** `reached` is `null` for a read that could not run, and `why` then says what GitHub answered */
export type TeamAccess = { team: string, layer: string, exceptions?: Record<string, string>, declared: string[], reached: TeamRepository[] | null, why: string };

/** A team's access across the declaration, or the reason it could not be read. */
export type TeamAccessFact = { teams: TeamAccess[] } | { unreadable: string };

/** The input of the team-access reading: the teams' access as read, or the reason the declaration could not be read. */
export type TeamAccessReadingInput = { access: TeamAccessFact; };

/** One team level that differs from the declaration: the `team:repository` key it is keyed on, and the sentence that says it. */
export type TeamFinding = { key: string; text: string; };

/** The input of the admin finder: the findings so far, the levels the team holds, the team, and the repositories declared. */
export type TeamAdminInput = { found: Map<string, string>; held: Map<string, string>; team: string; declared: string[] };

/** One declared repository's last WHOLE read, as the webhook gate stamps it in `other-scopes-memory.json`. `readAtMs` is OMITTED when nothing is stamped for it. */
export type SweepRead = { name: string, readAtMs?: number };
