import type { readAgents } from "../../agents/herdr-agents.ts";
import type { postDaysTable, readProseFacts, boardTruthAudit } from "../../board/board-truth-audit.ts";

/** The board inputs the tick holds when it runs the board-truth step. */
export type BoardTruthInput = { openRowsRead: any[], claimedComments?: any[], waitFacts: import("../../holds/wait-condition.types.ts").WaitFacts | null, now: number };

/** The options of `boardTruthNow`: the repository, runner, listing, post and log, each defaulted. */
export type BoardTruthOptions = { repo?: string; run?: (commandArguments: string[]) => string; agents?: typeof readAgents; post?: typeof postDaysTable; log?: (line: string) => void; };

/** The options of `readBoardTruthAudit`: the repository, runner and listing, each defaulted. */
export type BoardAuditOptions = { repo?: string; run?: (commandArguments: string[]) => string; agents?: typeof readAgents; };

/** The options of `postBoardTruth`: the clock and the seams for the post. */
export type BoardPostOptions = { now: number; repo?: string; run?: (commandArguments: string[]) => string; post?: typeof postDaysTable; log?: (line: string) => void; };

/** The options of `boardTruthEffect`: the repository the board is in. */
export type BoardEffectOptions = { repo?: string; };

/** The board reads `readBoardGh` makes from the tick's inputs. */
export type BoardGhInput = { openRowsRead: any[]; claimedComments?: any[]; now: number; repo: string; run: (commandArguments: string[]) => string; agents: () => ReturnType<typeof readAgents>; };

/** The open rows as the audit reads them, and whether every claimed row has its comments. */
export type OpenBoardRows = { openRows: any[]; commentsComplete: boolean; };

/** A label on a row, as GitHub returns it by name. */
export type NamedLabel = { name: string; };

/** The inputs of `boardTruthFact`: the tick's board inputs, with the open rows possibly unread. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the open rows are the gh listing: null is a refused read (the gate's readLanes, rememberHomeRead), and undefined is a caller that does not ask (tick-and-poster.e2e.test.ts pins it as OMITTED)
export type BoardTruthFactInput = Omit<BoardTruthInput, "openRowsRead"> & { openRowsRead: any[] | null | undefined; };

/** Makes the board audit from the tick's board inputs. */
export type BoardTruthReader = (input: BoardTruthInput) => ReturnType<typeof boardTruthAudit> | undefined;

/** The `boardTruth` fact: the audit, `null` when unknown, or absent when not asked. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- boardTruth is null when the open-row read was refused (boardTruthFact, from the gate readLanes refusal) and absent when readBoardTruth is not named (the noRead default in tick-facts-and-seams.ts:72)
export type BoardTruthFact = { boardTruth?: ReturnType<typeof boardTruthAudit> | null; };

/** The options for labelling the rows a prose audit owes an answer: the repository, runner and log. */
export type LabelOwedOptions = { repo: string; run: (commandArguments: string[]) => string; log: (line: string) => void; };

/** The seams of `readProseAndOrder`: the repository the labels go in, and the log. */
export type ProseLabelOptions = { repo: string; log: (line: string) => void; };

/** One row and route the prose audit owes an answer label. */
export type OwedLabel = { prose: NonNullable<ReturnType<typeof readProseFacts>>; number: number; route: string; };

/** The prose read, with the label events of the rows that hold a handoff. */
export type LabelledProse = Pick<NonNullable<ReturnType<typeof readProseFacts>>, "proseEvidence">;

/** The state and newest comment of a row, as the label guard needs them. */
export type LabelRowFacts = { state: string; lastComment: { body: string; createdAt: string; } | null; };

/** The inputs for reading a row's state and newest comment: the runner, the repository and the number. */
export type LabelRowReadInput = { run: (commandArguments: string[]) => string; repo: string; number: number; };
