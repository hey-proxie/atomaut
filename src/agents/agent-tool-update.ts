// @ts-check
/**
 * This is the only thing that moves a version, and it proves the move before it keeps it.
 */
import { recordIncidents } from "../agent-tool-update/drift-incidents.ts";
import { describe } from "../agent-tool-update/host-seams/cause-words.ts";
import { TOOLS } from "../agent-tool-update/host-seams/tool-names.ts";
import type { Tool, Versions } from "../agent-tool-update/index.types.ts";
import { liveDependencies } from "../agent-tool-update/live-dependencies.ts";
import { moveAndReadBack } from "../agent-tool-update/move.ts";
import { revertAndReadBack } from "../agent-tool-update/revert.ts";
import { awaitIdleSeats } from "../agent-tool-update/seat-holds.ts";
import { hasFailed, smokeEachKind } from "../agent-tool-update/smoke-verdict.ts";
import type { SmokeResult } from "../agent-tool-update/smoke-verdict.types.ts";
import { pairs } from "../agent-tool-update/version-pairs.ts";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import type { Dependencies, InstalledReading, KeptBound, MovePhaseBound, Options, Outcome, Plan, Result, RevertBound } from "./agent-tool-update.types.ts";

const PREFIX = "agent-tool:update:";
const DEFAULT_WAIT_MS = 30 * 60_000;
const DEFAULT_POLL_MS = 30_000;

/**
 * Three programs update on three clocks (the Codex daemon's own loop, the Codex CLI and Claude Code), so a tool can change underneath the org and leave an agent stuck on an interactive prompt.
 */
export async function main() {
  refuseUnknownFlags(["--check", "--session=", "--let-finish=", "--wait-minutes=", "--claude=", "--ledger="],
    { entry: new URL("../commands/agents/agent-tool-update-cli.ts", import.meta.url).href, command: "atomaut agent-tool:update" });
  const argv = process.argv.slice(2);
  const options = commandOptions(argv);
  const result = updateAgentTools(await liveDependencies(argv), options);
  process.stdout.write(`${result.line}\n`);
  process.exitCode = result.exitCode;
}

/**
 * The run's options, read from the command's flags.
 * @param argv the command's arguments, after the program name
 */
function commandOptions(argv: string[]): Options {
  const waitMinutes = Number(flagValue(argv, "wait-minutes") ?? "");
  return {
    check: argv.includes("--check"),
    session: flagValue(argv, "session"),
    letFinish: (flagValue(argv, "let-finish") ?? "").split(",").map((s) => s.trim()).filter((s) => s !== ""),
    ...(Number.isFinite(waitMinutes) && waitMinutes > 0 && { waitMs: waitMinutes * 60_000 }),
  };
}

/**
 * THE RUN. Never throws: every road ends in a {@link Result} whose `line` is what the command prints and whose `exitCode` is what it exits with.
 * Absence is not "at target": a tool that cannot be read or has no target is named and left alone.
 * The daemon's own update loop is switched off on every run, a move or not, because a loop left free drifts the host on the next tick.
 * @param dependencies the seams the run reads and moves through
 * @param options the flags the run was given
 */
export function updateAgentTools(dependencies: Dependencies, options: Options = {}): Result {
  const read = readInstalled(dependencies);
  if (!read.ok) return resultOf("not-read", `NOT READ: ${read.why}; nothing was moved.`, 1);
  const wanted = dependencies.targets();
  const unresolved = TOOLS.filter((t) => wanted[t] === undefined);
  if (unresolved.length > 0) return noTargetResult(unresolved, read.versions);
  return runPlan(dependencies, planOf(read.versions, wanted as Versions), options);
}

/**
 * The installed versions, or why they could not be read.
 * @param dependencies the seams the installed versions are read through
 */
function readInstalled(dependencies: Dependencies): InstalledReading {
  try {
    return { ok: true, versions: dependencies.installed() };
  } catch (error) {
    return { ok: false, why: describe(error) };
  }
}

function noTargetResult(unresolved: readonly Tool[], before: Versions): Result {
  return resultOf("not-read", `NO TARGET for ${unresolved.join(", ")} (installed: ${TOOLS.map((t) => `${t} ${before[t]}`).join(", ")}); nothing was moved.`, 1);
}

function planOf(before: Versions, target: Versions): Plan {
  return { toMove: TOOLS.filter((t) => before[t] !== target[t]), before, target };
}

function runPlan(dependencies: Dependencies, plan: Plan, options: Options): Result {
  const { check = false, session, letFinish = [], waitMs = DEFAULT_WAIT_MS, pollMs = DEFAULT_POLL_MS } = options;
  if (check) return checkOnly(dependencies, plan);
  const pinned = pinDaemonText(dependencies);
  if (plan.toMove.length === 0) return atTargetResult(plan, pinned);
  return movePhase({ dependencies: dependencies, plan, session, letFinish, waitMs, pollMs, pinned });
}

function atTargetResult(plan: Plan, pinned: string): Result {
  return resultOf("at-target", `already at target, nothing moved: ${TOOLS.map((t) => `${t} ${plan.before[t]}`).join(", ")}. Daemon update loop: ${pinned}.`, pinned.startsWith("NOT SWITCHED OFF") ? 1 : 0);
}

/**
 * The daemon's update loop switched off, or the words of why it could not be.
 * @param dependencies the seams that switch it off
 */
function pinDaemonText(dependencies: Dependencies): string {
  try {
    return dependencies.pinDaemon();
  } catch (error) {
    return `NOT SWITCHED OFF (${describe(error)}): the daemon can still move itself, so this command can only detect`;
  }
}

function checkOnly(dependencies: Dependencies, plan: Plan): Result {
  const planText = plan.toMove.length === 0 ? "every tool is at its target" : `would move ${pairs(plan.toMove, plan.before, plan.target)}`;
  const loop = pinDaemonReadingText(dependencies);
  return resultOf("check", `${planText} (read only; the daemon's own update loop: ${loop}).`, 0);
}

/**
 * What switching the daemon's update loop off would do, or the words of why it could not be read.
 * @param dependencies the seams that read it
 */
function pinDaemonReadingText(dependencies: Dependencies): string {
  try {
    return dependencies.pinDaemonReading();
  } catch (error) {
    return `NOT READ (${describe(error)})`;
  }
}

function resultOf(outcome: Outcome, line: string, exitCode: number): Result {
  return { outcome, line: `${PREFIX} ${line}`, exitCode, smokes: [] };
}

function movePhase(bound: MovePhaseBound): Result {
  const refusal = awaitIdleSeats(bound.dependencies, bound.plan.toMove, { session: bound.session, letFinish: bound.letFinish, waitMs: bound.waitMs, pollMs: bound.pollMs });
  if (refusal !== null) return resultOf("busy", refusal, 1);
  const { moveError, touched } = moveAndReadBack(bound.dependencies, bound.plan);
  const smokes = moveError === null ? smokeEachKind(bound.dependencies) : [];
  const smokeText = smokes.map((s) => `${s.kind} ${s.status === "prompt" ? "ok" : s.status.toUpperCase()}${s.status === "prompt" ? "" : ` (${s.detail}${s.pane ? `: ${s.pane}` : ""})`}`).join(", ");
  const bad = smokes.filter(hasFailed);
  const unproven = smokes.filter((s) => !hasFailed(s) && s.status !== "prompt");
  if (moveError === null && bad.length === 0) return keptVerdict({ plan: bound.plan, smokes, smokeText, pinned: bound.pinned }, unproven);
  return revertedVerdict({ dependencies: bound.dependencies, plan: bound.plan, smokes, smokeText, moveError, touched, bad });
}

function keptVerdict(bound: KeptBound, unproven: SmokeResult[]): Result {
  const moved = pairs(bound.plan.toMove, bound.plan.before, bound.plan.target);
  if (unproven.length > 0) {
    return { ...resultOf("unproven", `moved ${moved}; smoke start NOT PROVEN, so the move was KEPT but is unverified: ${bound.smokeText}. Daemon update loop: ${bound.pinned}.`, 1), smokes: bound.smokes };
  }
  return { ...resultOf("kept", `moved ${moved}; smoke start ok (${bound.smokeText}), kept. Daemon update loop: ${bound.pinned}.`, 0), smokes: bound.smokes };
}

function revertedVerdict(bound: RevertBound): Result {
  const { refused, still } = revertAndReadBack(bound.dependencies, bound.touched, bound.plan.before);
  const ledger = recordIncidents(bound.dependencies, bound.bad, bound.plan);
  const why = bound.moveError === null ? `smoke start failed: ${bound.smokeText}` : bound.moveError;
  const back = pairs(bound.touched, bound.plan.target, bound.plan.before).split(", ").toReversed().join(", ");
  if (refused.length > 0 || still.length > 0) {
    return { ...resultOf("revert-failed", `${why}. REVERT FAILED, host left half-moved: ${[...refused, ...still].join("; ")}. Wanted back: ${back}.${ledger}`, 1), smokes: bound.smokes };
  }
  return { ...resultOf(bound.moveError === null ? "reverted" : "move-failed", `${why}. REVERTED ${back}, read back ok.${ledger}`, 1), smokes: bound.smokes };
}
