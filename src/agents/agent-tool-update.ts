#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: the one way to move Codex (the CLI and its app-server daemon) and Claude Code together, prove the result with a smoke start, and revert a move that fails
/**
 * This is the only thing that moves a version, and it proves the move before it keeps it. The seams that need a project are imported inside `liveDeps`, so a test that injects them resolves no project.
 */
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { FAILURE_LEDGER_FILE, recordFailures, type FailureEvent, type RecordResult } from "../failures/failure-ledger.ts";
import { SMOKES, TOOLS, describe, hostSeams, type SmokeKind, type SmokeRaw, type Tool, type Versions } from "../agent-tool-update/host-seams.ts";
import { awaitIdleSeats } from "../agent-tool-update/seat-holds.ts";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";

export { SMOKES, TOOLS, hostSeams, type SmokeKind, type SmokeRaw, type Tool, type Versions };
export { productOfSeat, toolsHeldBy } from "../agent-tool-update/seat-holds.ts";

/** The incident's kind, the epic's class. Not seeded in `FAILURE_KINDS`, which a test pins at the six first-move kinds; `repeatsIn` reads any key. */
export const TOOL_DRIFT_KIND = "tool-drift-interactive-prompt";

/**
 * `prompt` reached it with no dialog; `dialog` stands at one; `not-ready` never became ready. `unrun` and `unread` are UNPROVEN, which is neither a pass nor a failure:
 * a revert on a reading nobody made would strand the host's reviewers for a fault in the check.
 */
export type SmokeStatus = "prompt" | "dialog" | "not-ready" | "unrun" | "unread";
export type SmokeResult = { kind: SmokeKind, status: SmokeStatus, pane: string, detail: string };

export type Deps = {
  /** The three installed versions. Throws, naming the tool, when one cannot be read. */
  installed: () => Versions;
  /** One target per tool; a tool absent from the answer has no target and is named. */
  targets: () => Partial<Record<Tool, string>>;
  /** Every seat mid-turn, or `null` when the listing could not be read (which HOLDS the move: unknown is not idle). */
  working: () => string[] | null;
  /** What switching the daemon's own update loop off would do, as words, without doing it. Throws when it cannot read. */
  pinDaemonReading: () => string;
  /**
   * Switch the daemon's own update loop off, so no second program moves a version. Returns what it did, as words. Throws when it cannot.
   */
  pinDaemon: () => string;
  move: (tool: Tool, to: string, from: string) => void;
  revert: (tool: Tool, to: string) => void;
  smoke: (kind: SmokeKind) => SmokeRaw;
  /** The dialog a screen shows, or `null`. */
  dialogOf: (screen: string) => string | null;
  record: (events: FailureEvent[]) => RecordResult;
  now: () => number;
  sleep: (ms: number) => void;
};

export type Options = { check?: boolean, session?: string | null, letFinish?: string[], waitMs?: number, pollMs?: number };
export type Outcome = "at-target" | "check" | "kept" | "unproven" | "reverted" | "revert-failed" | "move-failed" | "busy" | "not-read";
export type Result = { outcome: Outcome, line: string, exitCode: number, smokes: SmokeResult[] };

const PREFIX = "agent-tool:update:";
const DEFAULT_WAIT_MS = 30 * 60_000;
const DEFAULT_POLL_MS = 30_000;

/** A plain text check for a screen that stops a session until a person answers: the shapes `PROMPT_SCREENS` (`wake.ts`, #3458) names, plus the ones an update itself raises. */
const PLAIN_DIALOGS: readonly { name: string, any: RegExp[] }[] = [
  { name: "a trust prompt", any: [/do you trust (?:the )?(?:files|contents)/i] },
  { name: "Codex's working-directory picker", any: [/working directory[\s\S]*(?:use|resume)[^\n]*(?:session|current) directory/i] },
  { name: "an update prompt", any: [/update (?:available|now)[\s\S]{0,200}(?:skip|later|enter|\[y\/n\])/i, /press enter to continue/i] },
  { name: "a confirmation prompt", any: [/\[y\/n\]|\(y\/n\)|\byes\b[^\n]*\bno\b[^\n]*\?\s*$/im] },
  { name: "a permission or onboarding dialog", any: [/bypass permissions mode[\s\S]*(?:accept|yes)/i, /choose the text style|select (?:a )?(?:login|theme)|let'?s get started/i] },
];

const oneLine = (text: string, max = 200): string => text.split("\n").map((line) => line.trim()).filter((line) => line !== "").slice(-3).join(" | ").replace(/[\t\r]/g, " ").slice(0, max);

const failed = (smoke: SmokeResult): boolean => smoke.status === "dialog" || smoke.status === "not-ready";
const pairs = (tools: readonly Tool[], from: Versions, to: Versions): string => tools.map((t) => `${t} ${from[t]}->${to[t]}`).join(", ");

/** What a run moves: each tool's version now (`before`), the version it should read (`target`), and the tools that differ (`toMove`). */
type Plan = { toMove: readonly Tool[], before: Versions, target: Versions };


/**
 * Three programs update on three clocks (the Codex daemon's own loop, the Codex CLI and Claude Code), so a tool can change underneath the org and leave an agent stuck on an interactive prompt.
 */
async function main() {
  refuseUnknownFlags(["--check", "--session=", "--let-finish=", "--wait-minutes=", "--claude=", "--ledger="],
    { entry: import.meta.url, command: "atomaut agent-tool:update" });
  const argv = process.argv.slice(2);
  const options = commandOptions(argv);
  const result = updateAgentTools(await liveDeps(argv), options);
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
    session: flagValue(argv, "session") ?? null,
    letFinish: (flagValue(argv, "let-finish") ?? "").split(",").map((s) => s.trim()).filter((s) => s !== ""),
    ...(Number.isFinite(waitMinutes) && waitMinutes > 0 ? { waitMs: waitMinutes * 60_000 } : {}),
  };
}

/**
 * The real {@link Deps}: the profile's own launch arguments, the wake ledger's directory and the pane-prompt reader come from the modules that own them, loaded here.
 * The launch arguments are a real seat's: the first cause whose profile is this product's, with `ready-row-unclaimed` first for the worker, so a dialog the posture flags raise is the dialog a spawned seat meets.
 * @param argv the command's arguments, after the program name
 */
async function liveDeps(argv: string[]): Promise<Deps> {
  const seams = hostSeams();
  const worker = await import("../worker-profile.ts");
  const seatResetModule = await import("../wake/seat-reset.ts");
  const wakeModule = await import("../wake.ts");
  return {
    ...seamsDeps(seams, argv, worker),
    ...recordAndClockDeps(join(dirname(seatResetModule.ledgerPathFrom(argv)), FAILURE_LEDGER_FILE)),
    dialogOf: wakeModule.promptOnScreen,
  };
}

/**
 * The host's seams as the run's {@link Deps}, with the claude pin the command was given and the smoke start's launch arguments.
 * @param seams the host's seams
 * @param argv the command's arguments, after the program name
 * @param worker the worker profile module, which names a seat's launch arguments
 */
function seamsDeps(seams: ReturnType<typeof hostSeams>, argv: string[], worker: typeof import("../worker-profile.ts")) {
  return {
    installed: seams.installed,
    targets: () => seams.targets(flagValue(argv, "claude") ?? undefined),
    working: seams.working,
    pinDaemonReading: seams.pinDaemonReading,
    pinDaemon: seams.pinDaemon,
    move: (tool: Tool, to: string) => seams.move(tool, to),
    revert: seams.revert,
    smoke: (kind: SmokeKind) => smokeRaw(seams, kind, worker),
  };
}

/**
 * One smoke start of the host's seams, or the refusal to open its pane when the launch arguments cannot be read.
 * @param seams the host's seams
 * @param kind the seat kind to smoke-start
 * @param worker the worker profile module, which names a seat's launch arguments
 */
function smokeRaw(seams: ReturnType<typeof hostSeams>, kind: SmokeKind, worker: typeof import("../worker-profile.ts")): SmokeRaw {
  try {
    return seams.smoke(kind, launchArgsOf(SMOKES.find((s) => s.kind === kind)!.product, worker));
  } catch (cause) {
    return { opened: false, why: describe(cause) };
  }
}

/**
 * The arguments a real seat of `product` is started with: the first cause whose profile is that product's, with `ready-row-unclaimed` first for the worker.
 * @param product the product whose seat is started
 * @param worker the worker profile module
 */
function launchArgsOf(product: "codex" | "claude", worker: typeof import("../worker-profile.ts")): string[] {
  const profiles = worker.PROFILES as Record<string, { kind: string }>;
  const cause = (product === "claude" && profiles["ready-row-unclaimed"]?.kind === "claude" ? "ready-row-unclaimed" : undefined)
    ?? Object.keys(profiles).find((name) => profiles[name].kind === product);
  if (cause === undefined) throw new Error(`no cause declares a ${product} profile, so there is no launch to smoke-start`);
  const profile = worker.profileFor(cause);
  if ("refusal" in profile) throw new Error(profile.refusal);
  return worker.agentArgs(profile);
}

/**
 * The failure ledger's recorder and the clock and sleep of the real run.
 * @param ledger the failure ledger's file
 */
function recordAndClockDeps(ledger: string) {
  return {
    record: (events: FailureEvent[]) => recordFailures({ logPath: ledger, events, now: Date.now() }),
    now: Date.now,
    sleep: (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
  };
}

/**
 * THE RUN. Never throws: every road ends in a {@link Result} whose `line` is what the command prints and whose `exitCode` is what it exits with.
 * Absence is not "at target": a tool that cannot be read or has no target is named and left alone.
 * The daemon's own update loop is switched off on every run, a move or not, because a loop left free drifts the host on the next tick.
 * @param deps the seams the run reads and moves through
 * @param options the flags the run was given
 */
export function updateAgentTools(deps: Deps, options: Options = {}): Result {
  const read = readInstalled(deps);
  if (!read.ok) return resultOf("not-read", `NOT READ: ${read.why}; nothing was moved.`, 1);
  const wanted = deps.targets();
  const unresolved = TOOLS.filter((t) => wanted[t] === undefined);
  if (unresolved.length > 0) return noTargetResult(unresolved, read.versions);
  return runPlan(deps, planOf(read.versions, wanted as Versions), options);
}

/**
 * The installed versions, or why they could not be read.
 * @param deps the seams the installed versions are read through
 */
function readInstalled(deps: Deps): { ok: true, versions: Versions } | { ok: false, why: string } {
  try {
    return { ok: true, versions: deps.installed() };
  } catch (cause) {
    return { ok: false, why: describe(cause) };
  }
}

function noTargetResult(unresolved: readonly Tool[], before: Versions): Result {
  return resultOf("not-read", `NO TARGET for ${unresolved.join(", ")} (installed: ${TOOLS.map((t) => `${t} ${before[t]}`).join(", ")}); nothing was moved.`, 1);
}

function planOf(before: Versions, target: Versions): Plan {
  return { toMove: TOOLS.filter((t) => before[t] !== target[t]), before, target };
}

function runPlan(deps: Deps, plan: Plan, options: Options): Result {
  const { check = false, session = null, letFinish = [], waitMs = DEFAULT_WAIT_MS, pollMs = DEFAULT_POLL_MS } = options;
  if (check) return checkOnly(deps, plan);
  const pinned = pinDaemonText(deps);
  if (plan.toMove.length === 0) return atTargetResult(plan, pinned);
  return movePhase({ deps, plan, session, letFinish, waitMs, pollMs, pinned });
}

function atTargetResult(plan: Plan, pinned: string): Result {
  return resultOf("at-target", `already at target, nothing moved: ${TOOLS.map((t) => `${t} ${plan.before[t]}`).join(", ")}. Daemon update loop: ${pinned}.`, pinned.startsWith("NOT SWITCHED OFF") ? 1 : 0);
}

/**
 * The daemon's update loop switched off, or the words of why it could not be.
 * @param deps the seams that switch it off
 */
function pinDaemonText(deps: Deps): string {
  try {
    return deps.pinDaemon();
  } catch (cause) {
    return `NOT SWITCHED OFF (${describe(cause)}): the daemon can still move itself, so this command can only detect`;
  }
}

function checkOnly(deps: Deps, plan: Plan): Result {
  const planText = plan.toMove.length === 0 ? "every tool is at its target" : `would move ${pairs(plan.toMove, plan.before, plan.target)}`;
  const loop = pinDaemonReadingText(deps);
  return resultOf("check", `${planText} (read only; the daemon's own update loop: ${loop}).`, 0);
}

/**
 * What switching the daemon's update loop off would do, or the words of why it could not be read.
 * @param deps the seams that read it
 */
function pinDaemonReadingText(deps: Deps): string {
  try {
    return deps.pinDaemonReading();
  } catch (cause) {
    return `NOT READ (${describe(cause)})`;
  }
}

function resultOf(outcome: Outcome, line: string, exitCode: number): Result {
  return { outcome, line: `${PREFIX} ${line}`, exitCode, smokes: [] };
}

type MovePhaseBound = Readonly<{ deps: Deps; plan: Plan; session: string | null; letFinish: string[]; waitMs: number; pollMs: number; pinned: string; }>;

function movePhase(bound: MovePhaseBound): Result {
  const refusal = awaitIdleSeats(bound.deps, bound.plan.toMove, { session: bound.session, letFinish: bound.letFinish, waitMs: bound.waitMs, pollMs: bound.pollMs });
  if (refusal !== null) return resultOf("busy", refusal, 1);
  const { moveError, touched } = moveAndReadBack(bound.deps, bound.plan);
  const smokes = moveError === null ? smokeEachKind(bound.deps) : [];
  const smokeText = smokes.map((s) => `${s.kind} ${s.status === "prompt" ? "ok" : s.status.toUpperCase()}${s.status === "prompt" ? "" : ` (${s.detail}${s.pane ? `: ${s.pane}` : ""})`}`).join(", ");
  const bad = smokes.filter(failed);
  const unproven = smokes.filter((s) => !failed(s) && s.status !== "prompt");
  if (moveError === null && bad.length === 0) return keptVerdict({ plan: bound.plan, smokes, smokeText, pinned: bound.pinned }, unproven);
  return revertedVerdict({ deps: bound.deps, plan: bound.plan, smokes, smokeText, moveError, touched, bad });
}

type KeptBound = Readonly<{ plan: Plan; smokes: SmokeResult[]; smokeText: string; pinned: string; }>;

function keptVerdict(bound: KeptBound, unproven: SmokeResult[]): Result {
  const moved = pairs(bound.plan.toMove, bound.plan.before, bound.plan.target);
  if (unproven.length > 0) {
    return { ...resultOf("unproven", `moved ${moved}; smoke start NOT PROVEN, so the move was KEPT but is unverified: ${bound.smokeText}. Daemon update loop: ${bound.pinned}.`, 1), smokes: bound.smokes };
  }
  return { ...resultOf("kept", `moved ${moved}; smoke start ok (${bound.smokeText}), kept. Daemon update loop: ${bound.pinned}.`, 0), smokes: bound.smokes };
}

type RevertBound = Readonly<{ deps: Deps; plan: Plan; smokes: SmokeResult[]; smokeText: string; moveError: string | null; touched: Tool[]; bad: SmokeResult[]; }>;

function revertedVerdict(bound: RevertBound): Result {
  const { refused, still } = revertAndReadBack(bound.deps, bound.touched, bound.plan.before);
  const ledger = recordIncidents(bound.deps, bound.bad, bound.plan);
  const why = bound.moveError !== null ? bound.moveError : `smoke start failed: ${bound.smokeText}`;
  const back = pairs(bound.touched, bound.plan.target, bound.plan.before).split(", ").reverse().join(", ");
  if (refused.length > 0 || still.length > 0) {
    return { ...resultOf("revert-failed", `${why}. REVERT FAILED, host left half-moved: ${[...refused, ...still].join("; ")}. Wanted back: ${back}.${ledger}`, 1), smokes: bound.smokes };
  }
  return { ...resultOf(bound.moveError !== null ? "move-failed" : "reverted", `${why}. REVERTED ${back}, read back ok.${ledger}`, 1), smokes: bound.smokes };
}

/**
 * MOVE, tool by tool, then READ BACK. The tools that were TOUCHED are the ones a revert undoes, a failed install included: a half-written install is not the version it was.
 * `touched` collects them as the move goes. An installer that exits 0 and leaves the old version is a failed move, not a kept one.
 * @param deps the seams the move and the read back go through
 * @param plan the versions the run moves between
 * @returns what went wrong, or `null` when every moved tool reads its target back, and the tools that were touched.
 */
function moveAndReadBack(deps: Deps, plan: Plan): { moveError: string | null, touched: Tool[] } {
  const { moveError, touched } = installAll(deps, plan);
  return { moveError: moveError === null ? readBackError(deps, plan) : moveError, touched };
}

/**
 * Installs each tool to move, in order, and stops at the first one that fails. `touched` is every tool up to and including that one.
 * @param deps the seams the installs go through
 * @param plan the versions the run moves between
 */
function installAll(deps: Deps, plan: Plan): { moveError: string | null, touched: Tool[] } {
  for (const [index, tool] of plan.toMove.entries()) {
    const failure = installTool({ deps, plan, tool });
    if (failure !== null) return { moveError: failure, touched: plan.toMove.slice(0, index + 1) };
  }
  return { moveError: null, touched: [...plan.toMove] };
}

/**
 * Installs one tool to its target.
 * @param options the seams, the plan and the tool
 * @param options.deps the seams the install goes through
 * @param options.plan the versions the run moves between
 * @param options.tool the tool to install
 */
function installTool({ deps, plan, tool }: { deps: Deps; plan: Plan; tool: Tool }): string | null {
  try {
    deps.move(tool, plan.target[tool], plan.before[tool]);
    return null;
  } catch (cause) {
    return `${tool} did not install ${plan.target[tool]} (${describe(cause)})`;
  }
}

/**
 * What the read back found after the installs, or the words of why the versions could not be read back.
 * @param deps the seams the read back goes through
 * @param plan the versions the run moves between
 */
function readBackError(deps: Deps, plan: Plan): string | null {
  try {
    return moveErrorAfterInstall({ deps, toMove: plan.toMove, target: plan.target });
  } catch (cause) {
    return `the versions could not be read back (${describe(cause)})`;
  }
}

function moveErrorAfterInstall({ deps, toMove, target }: { deps: Deps; toMove: Plan["toMove"]; target: Plan["target"]; }): string | null {
  const now = deps.installed();
  const wrong = toMove.filter((t) => now[t] !== target[t]);
  if (wrong.length > 0) return `${wrong.map((t) => `${t} reads ${now[t]}, not ${target[t]}`).join("; ")} after the installer said it was done`;
  return null;
}

/**
 * Smoke-starts each kind in {@link SMOKES}, in order, and judges what each one saw.
 * @param deps the seams the smoke starts and reads through
 */
function smokeEachKind(deps: Deps): SmokeResult[] {
  const smokes: SmokeResult[] = [];
  for (const { kind } of SMOKES) smokes.push(judgeSmoke(kind, smokeRawOf(deps, kind), deps.dialogOf));
  return smokes;
}

/**
 * What the smoke start of one kind saw, or the refusal to open its pane.
 * @param deps the seams the smoke start goes through
 * @param kind the seat kind that was smoke-started
 */
function smokeRawOf(deps: Deps, kind: SmokeKind): SmokeRaw {
  try {
    return deps.smoke(kind);
  } catch (cause) {
    return { opened: false, why: describe(cause) };
  }
}

/**
 * @param kind the seat kind that was smoke-started
 * @param raw what the seam saw
 * @param dialogOf reads the dialog a screen shows, or `null`
 * @returns the smoke's verdict from what the seam saw. A dialog on the screen outranks a start that reported ready.
 */
export function judgeSmoke(kind: SmokeKind, raw: SmokeRaw, dialogOf: (screen: string) => string | null): SmokeResult {
  if (!raw.opened) return { kind, status: "unrun", pane: "", detail: `no scratch pane could be opened (${oneLine(raw.why, 120)})` };
  const dialog = raw.pane === null ? null : (dialogOf(raw.pane) ?? plainDialogOnScreen(raw.pane));
  const pane = raw.pane === null ? "" : oneLine(raw.pane);
  if (dialog !== null) return { kind, status: "dialog", pane, detail: `a dialog is on the screen: ${dialog}` };
  if (!raw.started) return { kind, status: "not-ready", pane, detail: `it never reached its first prompt${raw.why ? ` (${oneLine(raw.why, 120)})` : ""}` };
  if (raw.pane === null) return { kind, status: "unread", pane, detail: "it reported ready but its screen could not be read, so no dialog is ruled out" };
  return { kind, status: "prompt", pane, detail: "reached its first prompt with no dialog" };
}

/**
 * @param screen the pane text the dialog is read from
 * @returns the dialog `screen` shows, or `null`.
 */
export function plainDialogOnScreen(screen: string): string | null {
  return PLAIN_DIALOGS.find((d) => d.any.some((pattern) => pattern.test(screen)))?.name ?? null;
}

/**
 * REVERT every touched tool, newest first, then READ BACK. Every touched tool is reverted, so the set stays one version-set.
 * The chairman's fix-forward rule is for code: a tool version is not a commit, and the previous release directories are still on disk.
 * @param deps the seams the revert and the read back go through
 * @param touched the tools a run moved, a failed install included
 * @param before the versions the run started from
 * @returns the reverts the installer refused, and the tools that still do not read their old version.
 */
function revertAndReadBack(deps: Deps, touched: readonly Tool[], before: Versions): { refused: string[], still: string[] } {
  const refused = revertAll(deps, touched, before);
  return { refused, still: stillAfterRevert({ deps, touched, before, refused }) };
}

/**
 * Reverts each touched tool, newest first, and returns the reverts the installer refused.
 * @param deps the seams the reverts go through
 * @param touched the tools a run moved, a failed install included
 * @param before the versions the run started from
 */
function revertAll(deps: Deps, touched: readonly Tool[], before: Versions): string[] {
  const refused: string[] = [];
  for (const tool of [...touched].reverse()) {
    const refusal = revertTool({ deps, tool, before });
    if (refusal !== null) refused.push(refusal);
  }
  return refused;
}

/**
 * Reverts one tool to its version before the run.
 * @param options the seams, the tool and the versions the run started from
 * @param options.deps the seams the revert goes through
 * @param options.tool the tool to revert
 * @param options.before the versions the run started from
 */
function revertTool({ deps, tool, before }: { deps: Deps; tool: Tool; before: Versions }): string | null {
  try {
    deps.revert(tool, before[tool]);
    return null;
  } catch (cause) {
    return `${tool} (${describe(cause)})`;
  }
}

/**
 * The touched tools that still do not read their version from before the run, or the words of why the versions could not be read back after the revert.
 * @param options the seams, the touched tools, the versions the run started from and the reverts refused
 * @param options.deps the seams the read back goes through
 * @param options.touched the tools a run moved, a failed install included
 * @param options.before the versions the run started from
 * @param options.refused the reverts the installer refused
 */
function stillAfterRevert({ deps, touched, before, refused }: { deps: Deps; touched: readonly Tool[]; before: Versions; refused: string[] }): string[] {
  try {
    const after = deps.installed();
    return touched.filter((t) => after[t] !== before[t] && !refused.some((r) => r.startsWith(t))).map((t) => `${t} reads ${after[t]}, not ${before[t]}`);
  } catch (cause) {
    return [`the versions could not be read back after the revert (${describe(cause)})`];
  }
}

/**
 * THE INCIDENTS: one per failed smoke, naming the tools, both versions and the pane text. A failed install is not a prompt drift and records none.
 * @param deps the clock and the failure ledger
 * @param bad the failed smokes, one incident each
 * @param plan the versions the run moved between
 * @returns the sentence the run's line carries about the ledger, or `""` when nothing was recorded or refused.
 */
function recordIncidents(deps: Deps, bad: SmokeResult[], plan: Plan): string {
  const { before, target } = plan;
  const day = new Date(deps.now()).toISOString().slice(0, 10);
  const events: FailureEvent[] = bad.map((smoke) => {
    const entry = SMOKES.find((x) => x.kind === smoke.kind)!;
    return { classKey: TOOL_DRIFT_KIND, ref: `${day} ${smoke.kind} smoke ${smoke.status}: ${pairs(entry.tools, before, target)} | pane: ${smoke.pane || smoke.detail}`.replace(/[\t\r\n]+/g, " ") };
  });
  const recorded = events.length === 0 ? null : deps.record(events);
  return recorded === null ? "" : recorded.refused === null ? ` ${events.length} ${TOOL_DRIFT_KIND} incident${events.length === 1 ? "" : "s"} recorded.` : ` INCIDENT NOT RECORDED (${recorded.refused}).`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await main();
