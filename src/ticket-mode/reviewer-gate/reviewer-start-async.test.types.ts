import type { WorkspaceAgent } from "./reviewer-invocation.types.ts";
import type { GitWorldOptions, Outcome, SpawnOrder } from "./reviewer-start-async.types.ts";

/** What the door's run rejects with: its exit status, `null` when it never ran, and what it wrote on stderr. */
export type DoorFailure = { status: number | null; stderr?: string; message: string };

/** What a scripted herdr answers to the arguments of one call, or it throws. */
export type HerdrAnswer = (arguments_: string[]) => string;

/** A removal: the git world it runs in, and the answer, the git calls and the ledger lines it must give. */
export type RemovalCase = { name: string; world: GitWorldOptions; answer: string | null; calls: string[]; ledger: { event: string; detail?: string }[] };

/** A read of a tree's uncommitted paths: the git world, and the paths or the error it must give. */
export type UncommittedCase = { name: string; world: GitWorldOptions; expected: Outcome<string[]> };

/** The parts of a started reviewer's answer that a spawn case states. */
export type StartedReviewer = { label: string; workspace: string; kind: string; model: string; effort: string };

/** A reviewer's start: what herdr answers, the seats listed, the order's changes and the mint's reason, and the start or refusal and the herdr calls in `tree` it must give. */
export type SpawnCase = { name: string; herdr: HerdrAnswer; agents?: WorkspaceAgent[]; order?: Partial<SpawnOrder>; token?: string; answer: string | StartedReviewer; calls: (tree: string) => string[][] };

/** A close of a reviewer's workspaces: what herdr answers, and whether all closed, the calls and the warnings it must give. */
export type CloseCase = { name: string; herdr: HerdrAnswer; closed: boolean; calls: string[]; warned: string[] };
