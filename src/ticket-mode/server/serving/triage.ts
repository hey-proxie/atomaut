// @ts-check
/**
 * The triage run's sweep (HEY-675), with what it reaches of this machine and the tracker.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { log } from "../../pool/pool-state.ts";
import { readChoice } from "../../read-routes.ts";
import type { SweepRun } from "../../server.types.ts";
import { filingRoom } from "../../tracker-upkeep/filing-room.ts";
import { loadUpkeep } from "../../tracker-upkeep/state.ts";
import { boardCode } from "../../triage/board/board-code.ts";
import type { Git } from "../../triage/board/board-code.types.ts";
import { hostSeams } from "../../triage/board/host-seams.ts";
import { openTicketsOf } from "../../triage/board/open-tickets.ts";
import { queueOwn } from "../../triage/board/queue-own.ts";
import { triageSweep } from "../../triage/board/sweep.ts";
import type { Repository } from "../../triage/triage.types.ts";
import type { BoardDependencies } from "../board-types.types.ts";
import type { createBoard } from "../create-board.ts";
import { hostLoadOf, trackerLabelOf } from "./idle-fill.ts";
import { isStartsHeld } from "./starts-held.ts";

const run = promisify(execFile);
const GIT_MS = 120_000;

const git: Git = async (clone, commandArguments) => {
  const { stdout } = await run("git", ["-C", clone, ...commandArguments], { env: sandboxGitEnvironment({ GIT_TERMINAL_PROMPT: "0" }), timeout: GIT_MS, maxBuffer: 64 * 1024 * 1024 });
  return stdout;
};

/**
 * The triage sweep of a board made by {@link createBoard}, which `serve` schedules with the feedback sweeps.
 * @param board the board's store and its pool
 * @param dependencies what the board was made with: the tracker, the settings and the clock
 */
export function triageOf(board: Pick<ReturnType<typeof createBoard>, "store" | "pool" | "api" | "queueWritten">, dependencies: BoardDependencies): SweepRun {
  const { settings } = dependencies;
  const now = dependencies.now ?? Date.now;
  return triageSweep({
    settings: () => settings.triage, stateDir: settings.stateDir, queue: board.store.get, held: () => isStartsHeld(board.pool), load: hostLoadOf(dependencies), now, log,
    code: () => boardCode(git, settings.clones, now()), openTickets: () => openTicketsOf(dependencies.source, trackerLabelOf(settings)), seams: hostSeams,
    evidence: { pullCommit, readTicket: (key) => dependencies.source.read(key) },
    post: (path, body) => board.api("POST", path, { body }), queueTicket: (key) => queueOwn({ store: board.store, queueWritten: board.queueWritten, stateDir: settings.stateDir, choice: () => readChoice(dependencies.choicePath) }, key), room: () => filingRoom(loadUpkeep(settings.stateDir)),
  });
}

/** What the history of `clone`, up to `commit`, says of the commit that merged pull request `number`: its message and the files it changed. */
async function pullCommit({ clone, commit }: Repository, number: number): Promise<string> {
  return git(clone, ["log", "--first-parent", "-n", "1", "-E", String.raw`--grep=^Merge pull request #${number} |\(#${number}\)$`, "--stat", "--format=%s%n%b", commit]);
}

