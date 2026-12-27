import type { ClaimMoves } from "../../work-gate/claim-stall-tick/claim-row-readings.types.ts";
import type { Agent } from "../work-gate-claims/work-gate-closed-claim-keyed-pane.types.ts";

/** The claim-stall tick's reading of the claimed rows: their moves, and herdr's listing of the holders. */
export type HoldersIn = { moves: Map<number, ClaimMoves> | null; agents: Agent[] | null };

/** One case of the outcome clock: a pull request or a claimed row, the bound it is raised at, and the reason the classifier gives it. */
export type ClockShape = { name: string; boundMs: number; reason: string; kind: "pr" | "row";
  at: (ageMs: number) => { prs?: Record<string, unknown>[]; rows?: Record<string, unknown>[]; comments?: Record<string, unknown>[]; holders?: HoldersIn } };

/** The options of a held row: its body, its holder, herdr's status for the holder, its moves and the other herdr instances. */
export type HeldRowOptions = { status?: string; body?: string; moves?: Partial<ClaimMoves>; holder?: string; others?: Agent[] };

/** A label as a pull request or a row carries it, with its name. */
export type NamedLabel = { name?: string };

/** A pull request an idle holder is waiting on, with the herdr instances that are not the holder. */
export type PrWait = { pr: Record<string, unknown> & { reviewDecision: string | null }; others?: Agent[] };
