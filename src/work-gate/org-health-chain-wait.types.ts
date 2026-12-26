import type { CanaryState } from "../org-health/fleet-build-readings.ts";
import type { LineSink } from "./index.types.ts";
import type { Wait } from "../holds/wait-condition.ts";

/** One holder waiting on one blocked pull request, as the tick read it. `session` is the holder's `session:` label, `null` when it carries none. `target` is how a person is told (`owner/repo#n`), `targetRef` the ledger spelling (`n`, or `key#n`). */
export type ChainWait = { key: string; holder: string; holderKind: "pull request" | "row"; session: string | null; target: string; targetRef: string; reason: string };

/** A chain standing across ticks: when it was first read, when its holder was woken (`null` for not yet), and whether it was escalated. */
export type ChainEpisode = { since: number; woke: number | null; escalated: boolean };

/** The move a standing chain owes this tick: wake its holder, or escalate it. */
export type ChainMove = { kind: "wake-holder"; wait: ChainWait; since: number } | { kind: "escalate"; wait: ChainWait; since: number; woken: boolean };

/** Whether a waiting item is a pull request or a row. */
export type HolderKind = "pr" | "row";

/** The inputs of `chainWaitOrders`, by name. */
export type ChainWaitOrdersInput = { prs: readonly any[]; rows: readonly any[]; stateDir: string; state: CanaryState; now: number; log: LineSink };

/** The inputs of the chain record, without the canary state. */
export type ChainRecordInput = Omit<ChainWaitOrdersInput, "state">;

/** The path of the chain record file. */
export type ChainRecordPath = { path: string };

/** A chain that stopped standing: its key and how many minutes it stood. */
export type BrokenChain = { key: string; minutes: number };

/** The result of advancing the chains: the next episodes, the moves owed, and the chains that stopped. */
export type ChainAdvance = { episodes: Record<string, ChainEpisode>; moves: ChainMove[]; broken: BrokenChain[] };

/** The inputs of `chainWaitEscalationText`, by name: how long the holder waited and whether it was woken. */
export type ChainEscalationOptions = { minutes: number; woken: boolean };

/** The inputs of `stepChainWait`, by name. */
export type StepChainInput = { previous: Record<string, ChainEpisode>; episodes: Record<string, ChainEpisode>; wait: ChainWait; now: number };

/** The result of one chain's step: its episode and the moves it owes. */
export type ChainStep = { episode: ChainEpisode; moves: ChainMove[] };

/** The inputs of `brokenChainsOf`, by name. */
export type BrokenChainsInput = { previous: Record<string, ChainEpisode>; episodes: Record<string, ChainEpisode>; now: number };

/** The result of `nextChainMove`: the episode after the move, and the move. */
export type ChainMoveResult = { episode: ChainEpisode; move: ChainMove };

/** The inputs of `chainWaitsOf`, by name. */
export type ChainWaitsOfInput = { prs: readonly any[]; rows: readonly any[] };

/** A pull request that is blocked, with the raw item and why. */
export type BlockedItem = { raw: any; reason: string };

/** The inputs of `noteChainWait`, by name. */
export type NoteChainWaitInput = { raw: any; kind: HolderKind; wait: Wait; blocked: Map<string, BlockedItem>; found: Map<string, ChainWait> };
