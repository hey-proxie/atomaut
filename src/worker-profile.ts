// @ts-check
import { fileURLToPath } from "node:url";

import { codexArguments, modelRefusal, OPENCODE_EFFORTS, opencodeArguments } from "./agents/agent-kinds.ts";
import { PROFILES } from "./failures/cause-declaration.ts";
import { flagValue, refuseUnknownFlags } from "./lib/cli-flags.ts";
import type { AgentLaunch, AgentProfile, HeadlessCaps, ProfileEntry, ProfileOverride, ProfileRefusal, ResolvedProfile } from "./worker-profile.types.ts";
export { PROFILES } from "./failures/cause-declaration.ts";
export type { TierProfile } from "./worker-profile.types.ts";

/** The effort levels the `claude` CLI accepts. A value outside this set is a typo, not a preference. */
export const CLAUDE_EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max"]);

/** `codex`'s `model_reasoning_effort`. A separate list because it is a separate product's knob. */
export const CODEX_EFFORTS = Object.freeze(["minimal", "low", "medium", "high"]);

/** The model aliases the `claude` CLI accepts. Full model IDs are allowed too; these are the shorthands. */
export const MODELS = Object.freeze(["haiku", "sonnet", "opus", "fable"]);

/**
 * THE CLAUDE MODELS THE ORG RUNS, and the effort the org depends on for each (#2783). Keyed by the alias `PROFILES` and
 * the host's `settings.json` `model` use; `id` is what a session's transcript records, which is how a live session is
 * checked against this table.
 *
 * WHY `effortLevel` IS DECLARED HERE. Claude Code's `modelSettings.<id>.effortLevel` in the host's
 * `~/.claude/settings.json` is per MODEL ID, so a model change silently drops effort to that model's default unless
 * somebody adds the entry. 2026-09-29: the chairman moved the org to `claude-sonnet-5-5` and added
 * `modelSettings.claude-sonnet-5-5.effortLevel: high` by hand -- host state no repo file recorded. `modelEffortDrift`
 * (host-units/) reads the host against this table. It is the FLOOR: the highest effort any `PROFILES` entry on the alias asks for.
 */
export const DECLARED_CLAUDE_MODELS = Object.freeze({
  sonnet: Object.freeze({ id: "claude-sonnet-5-5", effortLevel: "high" }),
});

/** Effort vocabulary per agent kind -- the three products do not share one. */
export const EFFORTS = Object.freeze({ claude: CLAUDE_EFFORTS, codex: CODEX_EFFORTS, opencode: OPENCODE_EFFORTS });

/**
 * The gap Claude Code compacts below the `--autocompact` window, not at it, as measured. It is rounded up from the worse (larger) margin observed, so a future measurement inside this range needs no second fix.
 */
export const AUTO_COMPACT_TRIGGER_MARGIN_TOKENS = 35_000;

/**
 * A fresh per-row worker's own usage before any work: the system prompt, the tools, CLAUDE.md and the rules files loaded on every wake. It is rounded up, so a rules file growing by a few hundred bytes does not silently eat the margin this constant holds.
 */
export const MEASURED_FRESH_WORKER_BASE_TOKENS = 65_000;

/**
 * The working room a row needs above its base before compaction fires, enough to read a large doc or module more than once in one turn. The first 120,000 window left about 22k of it, one such read away from thrashing.
 */
export const MIN_WORKING_ROOM_TOKENS = 100_000;

/**
 * The `--autocompact` window for a per-row Claude engineer, DERIVED rather than picked so the next
 * change to any of the three constants above re-lands this number rather than silently under-cutting it.
 * Still far below the 479k-615k peaks #2717 set out to cap in the first place (see `worker-profile.ts`'s
 * own history), so a genuinely runaway row still compacts before reaching them -- the margin and the
 * base are cleared FIRST, not assumed away.
 * @param parts the token counts to add up
 */
const sumTokens = (...parts: number[]): number => parts.reduce((total, part) => total + part, 0);

export const AUTOCOMPACT_WINDOW_TOKENS = sumTokens(
  AUTO_COMPACT_TRIGGER_MARGIN_TOKENS, MEASURED_FRESH_WORKER_BASE_TOKENS, MIN_WORKING_ROOM_TOKENS,
);

export const HAIKU_TIER_LABEL = "tier:haiku";
export const HAIKU_MODEL_ID = "claude-haiku-5-5";
/** The most tokens a Haiku 5.5 prompt may hold: the model refuses a larger one, while the Sonnet window is 200,000. */
export const HAIKU_PROMPT_CEILING_TOKENS = 100_000;
export const HAIKU_TRIGGER_HEADROOM_TOKENS = 5000;
/**
 * The Haiku window: the ceiling less a little headroom, plus the trigger margin, so the trigger lands at 95,000, inside the ceiling. A fresh worker's base leaves about 30,000 tokens of working room, so more than 10 compactions of one Haiku worker is a stop-rule hit on the row, not a number to tune.
 */
export const HAIKU_AUTOCOMPACT_WINDOW_TOKENS =
  HAIKU_PROMPT_CEILING_TOKENS - HAIKU_TRIGGER_HEADROOM_TOKENS + AUTO_COMPACT_TRIGGER_MARGIN_TOKENS;

/**
 * A bare tool name on `--disallowedTools` removes that tool's full definition from the prompt, and a per-row engineer never needs these: publishing, feedback on Claude Code itself, orchestrating other agents, a code-review report, and the list of agents, since this org's channel between sessions is the GitHub row. `Agent` stays, since disallowing it would cut against the subagent routing rule in `agent-practices.md`.
 */
export const PER_ROW_DISALLOWED_TOOLS =
  Object.freeze(["AskUserQuestion", "Artifact", "SendFeedback", "Workflow", "ReportFindings", "ListAgents"]);

/** `worker-settings.json`'s own absolute path, resolved from this file's rather than the caller's cwd. */
export const WORKER_SETTINGS_PATH = fileURLToPath(new URL("worker-settings.json", import.meta.url));

/**
 * CAUSE -> the worker that should take it.
 *
 * #2621 (child 3e of #69): COMPUTED, NOT SPELLED HERE. `PROFILES` used to be a fourth hand-maintained
 * list a cause had to be added to, beside `work-gate.ts`'s `CAUSES`, `JUDGMENT_CAUSES` and
 * `START_CAUSES` -- four lists in two files, and a cause added to one and not the others is a recorded
 * trap. `cause-declaration.ts` is now the one place a cause is declared (`{cause, group, profile}`), and
 * this name -- unchanged from here on, same keys, same `kind`/`model`/`effort`/`why` shape -- is its
 * computation. See that file's `TOOL_CAUSE_DECLARATIONS` for every cause's own profile and the reasoning
 * behind it, kept verbatim from this file's own history.
 *
 * Keyed on `cause` and not on `session`, deliberately. `session` says WHO is free, which is a scheduling
 * fact that changes minute to minute; `cause` says WHAT THE WORK IS, which is what decides how much
 * thinking it deserves. Two engineers taking different causes should not run at the same effort merely
 * because they are both engineers -- that conflation is how one setting ended up covering everything.
 *
 * `kind` IS PART OF THE PROFILE BECAUSE THE ORG IS NOT ALL ONE PRODUCT. The reviewers are `codex` and
 * the engineers are `claude`; a table that named only a model would have handed a reviewer a Claude
 * alias that `codex -m` cannot resolve. The first version of this file did exactly that.
 *
 * Nothing starts on Opus: the routing rule in `.claude/rules/agent-practices.md` allows it only where a cheaper tier has measurably got a cause wrong, and no such measurement exists yet for any of these causes.
 * A cause moves up a model only here, with the run that showed it, so the reason stays attached to the number and no session is quietly restarted on a bigger model.
 */

/**
 * What a spawn hands an agent's arguments beside the profile: the headless caps (#4075), and `claimedWorktree` -- the claimed tree a codex worker starts in, which marks it as an
 * ENGINEER that commits and pushes rather than a reviewer that reads (`agent-kinds.ts`'s `codexArguments` says why that changes its sandbox). A claude worker ignores it.
 */
export function main(): number {
  checkMainFlags();
  const cause = flagValue(process.argv, "cause");
  if (!cause) return listProfiles();
  const got = profileFromFlags(cause);
  if ("refusal" in got) {
    process.stderr.write(`worker-profile: ${got.refusal}\n`);
    return 1;
  }
  process.stdout.write(`${agentArguments(got).join(" ")}\n`);
  return 0;
}

function checkMainFlags() {
  refuseUnknownFlags(["--cause", "--model", "--effort"], {
    entry: new URL("commands/worker-profile-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/worker-profile-cli.ts",
  });
}

function listProfiles(): number {
  process.stdout.write(`${Object.entries(PROFILES)
    .map(([name, p]) => `${name}\t${p.model}\t${p.effort}\t${p.why}`).join("\n")}\n`);
  return 0;
}

function profileFromFlags(cause: string) {
  return profileFor(cause, {
    model: flagValue(process.argv, "model") ?? undefined,
    effort: flagValue(process.argv, "effort") ?? undefined,
  });
}

/**
 * The profile for a cause, or a refusal. Its key is the cause, which a script derives from GitHub state, so choosing costs no model turn: a router that had to think would rebuild the spend it removes.
 *
 * REFUSES AN UNKNOWN CAUSE rather than defaulting. Both defaults are wrong in a way that hides: falling
 * back to opus/xhigh silently restores exactly the spend this table exists to end, and falling back to
 * haiku/low silently gives hard work to a tier that cannot do it. A refusal is the only answer that
 * makes a new cause someone's decision -- and `work-gate` adding one is the moment to make it.
 *
 * @param cause the cause name, a key of PROFILES
 * @param [override] operator override, both fields optional
 * @param override.model the string
 * @param override.effort the string
 */
export function profileFor(cause: string, override: ProfileOverride = {}): ResolvedProfile | ProfileRefusal {
  const base = (PROFILES as Record<string, ProfileEntry>)[cause];
  if (!base) return { refusal: `no profile for cause "${cause}" -- add one to PROFILES with the reason. `
    + `Known causes: ${Object.keys(PROFILES).join(", ")}` };
  const model = override.model ?? base.model;
  const effort = override.effort ?? base.effort;
  const refusal = refusalOfProfile(base.kind, model, effort);
  if (refusal !== null) return { refusal };
  return { kind: base.kind, model, effort,
    why: override.model || override.effort ? `${base.why} [OVERRIDDEN]` : base.why };
}

function refusalOfProfile(kind: ProfileEntry["kind"], model: string, effort: string): string | null {
  if (kind === "claude" && !MODELS.includes(model) && !model.includes("-")) return `model "${model}" is not a known claude alias (${MODELS.join(", ")}) or a full id`;
  const badModel = modelRefusal(kind, model);
  if (badModel !== null) return badModel;
  const allowed = EFFORTS[kind];
  if (!allowed.includes(effort)) return `effort "${effort}" is not one of ${allowed.join(", ")} for a ${kind} worker`;
  return null;
}

/**
 * The agent's own arguments for this profile -- everything after herdr's `--`.
 *
 * THREE PRODUCTS, THREE SPELLINGS, and none is guessable from the others. `claude` takes `--model` and
 * `--effort` as flags; `codex` takes `-m` and sets its reasoning effort through `-c key=value`, the same
 * override mechanism its own `config.toml` uses; `opencode` takes NEITHER at the TUI level (`agent-kinds.ts`'s `opencodeArguments`)
 * and is started with `--auto` alone.
 *
 * NOT STOPPING TO ASK IS DELIBERATE ON BOTH AND IS THE WHOLE POINT OF A SPAWNED WORKER:
 * nobody is sitting at that terminal, so a worker that stops to ask is a worker that hangs until a human
 * notices. It is defensible HERE and would not be on a developer's own machine -- these run in a
 * throwaway pane on the agent host, against a checkout the org owns, and what they may do is bounded by
 * the repository's own guards rather than by an interactive prompt. `codex`'s box already runs
 * `approval_policy = "never"` for the same reason.
 *
 * `launch.headless` is the ONE switch to the other form (#4075, #4055 move 9): absent, which is every caller today,
 * the arguments are the pane form below, byte for byte. No `PROFILES` entry carries it and no cause turns it on.
 *
 * A Claude worker has no equivalent of codex's `approval_policy`, so it could raise a menu and wait, which herdr reports as blocked until a human clears it. So `AskUserQuestion` is disallowed, and a session that cannot ask must escalate.
 * `--autocompact` bounds compaction within a turn, not only between orders, and its window is derived from the measured margin and base, since the window itself is not the trigger.
 * `--settings` turns off the auto-memory index and three plugins that only org process work needs, which a row never does.
 *
 * @param profile the object with `kind`, `model`, `effort`, and 1 more
 * @param profile.kind the string
 * @param profile.model the string
 * @param profile.effort the string
 * @param profile.autocompactWindow the number
 * @param launch the headless caps and claimed worktree, optional
 */
export function agentArguments(profile: AgentProfile, launch: AgentLaunch = {}): string[] {
  if (launch.headless) return headlessClaudeArguments(profile, launch.headless);
  if (profile.kind === "codex") return codexArguments(profile, launch);
  if (profile.kind === "opencode") return opencodeArguments();
  return ["--model", profile.model, "--effort", profile.effort, "--dangerously-skip-permissions",
    "--disallowedTools", PER_ROW_DISALLOWED_TOOLS.join(","), "--autocompact", String(profile.autocompactWindow ?? AUTOCOMPACT_WINDOW_TOKENS),
    "--settings", WORKER_SETTINGS_PATH];
}

/**
 * A worker as `claude -p` over stream-json instead of a pane (#4075, the report's move 9): the same process, but its
 * cost and its end are the CLI's to report and to enforce rather than a transcript's to be summed after the fact.
 *
 * THE CAPS HAVE NO DEFAULT HERE, ON PURPOSE. A turn or dollar ceiling that nobody measured is a number invented to
 * look safe, and a stop that bites mid-row is a cost of its own; the caller who turns this on names both.
 * Measured 2026-10-08 on claude 2.1.294 (n of one, a read-only task): `--max-turns 2` ended the run with exit 1 and
 * `subtype: error_max_turns`, `--max-budget-usd` is in `--help`, and `--max-turns` is NOT in `--help` though the CLI
 * accepts it -- so a release may drop it, and the test that pins this argument list is what would notice.
 *
 * WHAT THE PANE FORM HAS THAT THIS ONE LEAVES OUT: `--dangerously-skip-permissions` (`--permission-prompts none` denies
 * what would prompt, and the permission mode decides the rest, so a headless worker is granted its tools by settings
 * rather than bypassing them) and `--autocompact` (the pane's context window knob, #2717; not measured in print mode).
 * `--verbose` is required by the CLI for stream-json output under `-p`.
 *
 * @param profile the claude profile to run
 * @param profile.kind the product, which must be claude
 * @param profile.model the model id or alias
 * @param profile.effort the effort level
 * @param caps the turn and dollar ceilings, both required
 * @param caps.maxTurns the most turns the run may take
 * @param caps.maxBudgetUsd the most dollars the run may spend
 */
function headlessClaudeArguments(profile: AgentProfile, caps: HeadlessCaps): string[] {
  if (profile.kind !== "claude") throw new Error(`headless workers are claude-only, not "${profile.kind}"`);
  refuseBadCaps(caps);
  return ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--max-turns", String(caps.maxTurns), "--max-budget-usd", String(caps.maxBudgetUsd),
    "--permission-prompts", "none",
    "--model", profile.model, "--effort", profile.effort,
    "--disallowedTools", PER_ROW_DISALLOWED_TOOLS.join(","), "--settings", WORKER_SETTINGS_PATH];
}

function refuseBadCaps(caps: HeadlessCaps) {
  for (const name of (["maxTurns", "maxBudgetUsd"] as const)) {
    const value = caps[name];
    if (!Number.isFinite(value) || value <= 0) throw new Error(`headless cap ${name} must be a positive number, got ${value}`);
  }
  if (!Number.isSafeInteger(caps.maxTurns)) throw new TypeError(`headless cap maxTurns must be a whole number, got ${caps.maxTurns}`);
}
