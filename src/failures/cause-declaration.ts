// @ts-check
/**
 * Relative imports only, like `work-gate.ts` and `region-paths.ts`: this module is on both files' import graph and both must run before any `pnpm install` or build.
 * Keep this file free of top-level await: Node 22 loads it through `require`, which cannot wait for one.
 * `GROUPS`, `declareCause` and the combinators live in the leaf `cause-shape.ts` and are only re-exported here, because a plugin importing them from this file would import this file back, a cycle.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { HOME_PROJECT, ProjectDeclarationRefusal, TICKET_ONLY_CHECKOUT, oneFolder } from "../project/project-config.ts";
import { GROUPS, declareCause, declaredCauses, causesOf, judgmentCausesOf, startCausesOf, profilesOf } from "./cause-shape.ts";
import type { HomeProject } from "../project/project-config.types.ts";
export { CauseDeclarationRefusal, GROUPS, declareCause, declaredCauses, causesOf, judgmentCausesOf, startCausesOf, profilesOf } from "./cause-shape.ts";

const SOURCE = ".agent-org/project.json";
const require = createRequire(import.meta.url);

/**
 * The project's own cause declarations, loaded from the plugin its settings name. It is a plugin rather than the tool's code because deciding when `fleet-batch-due` fires runs project code; a project with no such file gets no plugin and no extra cause.
 * It uses `require`, not `import`, because `declared-walk-scope.test.ts` refuses a computed `import()` inside a declaring guard's closure and cannot see the ESM loader's reads.
 * The settings are read under the settings root, but the plugin is project code that imports the project's own modules, so it is read from the checkout even when the settings live apart from it.
 * It reads the settings file again rather than teaching `project-config.ts`'s strict reader a field it does not otherwise need, as `project-vocabulary.ts` does.
 * @param where the project's checkout (one folder), or both its folders
 * @returns the causes the plugin declares, or none when the project has no plugin
 */
export function projectCauseDeclarations(where: string | Readonly<HomeProject> = HOME_PROJECT): ReturnType<typeof declareCause>[] {
  const { checkout, settings } = typeof where === "string" ? oneFolder(where) : where;
  if (settings === TICKET_ONLY_CHECKOUT) return [];
  const path = `${settings}/${SOURCE}`;
  const modulePath = parseProjectCauseModule(readSettingsDocument(path));
  if (modulePath === undefined) return [];
  return loadCauseDeclarations(join(checkout, ".agent-org", modulePath), path);
}

function readSettingsDocument(path: string): unknown {
  return parseSettingsText(path, readSettingsText(path));
}

function readSettingsText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "the declaration cannot be read", source: path, options: { cause: error } });
  }
}

function parseSettingsText(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "it is not valid JSON", source: path, options: { cause: error } });
  }
}

function loadCauseDeclarations(resolved: string, path: string): ReturnType<typeof declareCause>[] {
  const imported = require(resolved);
  if (!Array.isArray(imported.causeDeclarations)) {
    throw new ProjectDeclarationRefusal({ field: "causes.module", reason: `${resolved} must export a \`causeDeclarations\` array`, source: path });
  }
  return imported.causeDeclarations;
}

/**
 * Reads the `causes` key of the parsed settings document. An absent key reads as no plugin, so a project with no fleet, lab or corpus loses no other rule.
 * @param parsed the whole parsed JSON document
 * @returns the plugin module's path, relative to `.agent-org/`
 */
export function parseProjectCauseModule(parsed: unknown): string | undefined {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "it must be a JSON object", source: SOURCE });
  }
  const holder = (parsed as Record<string, unknown>);
  if (!Object.hasOwn(holder, "causes")) return undefined;
  const module = causesObjectOf(holder).module;
  if (typeof module !== "string" || module === "") {
    throw new ProjectDeclarationRefusal({ field: "causes.module", reason: "it must be a non-empty string", source: SOURCE });
  }
  return module;
}

function causesObjectOf(holder: Record<string, unknown>): Record<string, unknown> {
  const causes = holder.causes;
  if (typeof causes !== "object" || causes === null || Array.isArray(causes)) {
    throw new ProjectDeclarationRefusal({ field: "causes", reason: `it must be an object, not ${Array.isArray(causes) ? "an array" : typeof causes}`, source: SOURCE });
  }
  return causes as Record<string, unknown>;
}

/**
 * The causes the tool declares itself, every one except `fleet-batch-due`, which a project supplies as a plugin. Each `why` names the routing decision its cause encodes, and the profiles follow `.claude/rules/agent-practices.md`.
 * Why each cause has its model, effort and group is in `docs/cause-profiles.md`: read a cause's entry there before you change it.
 */
export const TOOL_CAUSE_DECLARATIONS = Object.freeze([
  declareCause("draft-awaiting-verdict", GROUPS.ACTION, {
    kind: "codex",
    model: "gpt-5.6-luna",
    effort: "medium",
    why: "review is judgment over a bounded diff, on the model the chairman named; effort one notch "
      + "below the box's global `high` because a wrong `convinced` merges bad code",
  }),
  declareCause("draft-convinced-not-ready", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "promotion is a one-comment decision someone else already reasoned about -- the judgment was "
      + "spent writing the verdict, not reading it",
  }),
  declareCause("verdict-not-convinced", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "two recipients, both high -- the PR's own session reworking a refusal is debugging against an "
      + "argument, where a wrong guess costs a CI cycle; and on an unlabelled PR product-manager weighs "
      + "whether the objection stands, where a wrong call abandons a good change or overrides a refusal",
  }),
  declareCause("pr-checks-failing", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "fixing a red build is debugging, and a wrong guess costs a full CI cycle on top of the tokens, "
      + "so the cheaper tier is not cheaper here",
  }),
  declareCause("pr-approval-not-counted", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the approval is in hand and the question is which of several rules is still owed; a wrong guess "
      + "re-asks a reviewer who already answered, or routes a PR to an owner who cannot fix it",
  }),
  declareCause("ready-queue-empty", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "promotion decides what every engineer does next, and a row promoted without a Region or an "
      + "Acceptance costs more than the reading that would have caught it",
  }),
  declareCause("lane-backlog-unpromoted", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "a lane owner is the only session that may promote its own rows, so a wrong call here strands "
      + "work nobody else can pick up",
  }),
  declareCause("chairman-blocked", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the output is a brief for a person outside the org, and a vague one costs another day of "
      + "everything downstream standing still",
  }),
  declareCause("chairman-answered", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "low",
    why: "reading one row and doing one of two label writes over times the gate already compared",
  }),
  declareCause("org-stalled", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "diagnosis from an absence: the gate found nothing and the answer is whichever of a dozen gates "
      + "silently stopped being true. Measured over 48 hours, every instance was a different shape, and "
      + "the only thing that ever noticed was a human reading a terminal.",
  }),
  declareCause("epic-unfiled", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "splitting an epic into claimable rows is the judgment the whole queue's supply rests on",
  }),
  declareCause("epic-finished", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "deciding whether a fully-closed epic is finished or merely unfiled is the same supply "
      + "judgment as splitting one, and the cheap answer is wrong half the time",
  }),
  declareCause("answer-owed", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "a question that reached another session is one the asker could not answer, with someone "
      + "already stopped waiting on the reply",
  }),
  declareCause("blocked-unexaminable", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "judging whether a claim nobody can evaluate still holds is exactly the work a machine cannot do",
  }),
  declareCause("blocker-cleared", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "resuming a parked claim is the same multi-step build as taking a fresh row, with the prior "
      + "state to re-establish on top of it",
  }),
  declareCause("pr-green-unarmed", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the act is one command; telling a repository-wide credential outage from one PR that missed "
      + "its arming event is the judgment, and the cheap answer leaves the outage running",
  }),
  declareCause("claimed-row-amended", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "reading one declared constraint against work already in hand -- the gate hands over the marker "
      + "and the row, so nothing here is diagnosed from an absence and nothing is built from scratch",
  }),
  declareCause("row-branch-unshipped", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "reading one branch's diff and choosing between three named one-command exits -- the work "
      + "already exists on origin, so nothing here is built and nothing is diagnosed from an absence",
  }),
  declareCause("ready-row-incomplete", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "low",
    why: "adding one named template section to a row, or taking the label off -- the gate hands over the "
      + "row and the section, so nothing is diagnosed and nothing is built",
  }),
  declareCause("closes-unresolved-repo-wide", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "low",
    why: "reading whether GitHub is degraded and whether the post-merge closer ran, over a named set of pull "
      + "requests -- the gate hands over the set and its age, so nothing is built and nothing is inferred",
  }),
  declareCause("primary-stale", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "salvaging or clearing a named set of uncommitted edits in the primary and re-running `primary:update` -- the "
      + "gate hands over the paths and the commit distance, so nothing is diagnosed from an absence",
  }),
  declareCause("host-units-stale", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "confirming no drifting unit is a live orphan before running a remedy that deletes unshipped "
      + "units is judgment, but a bounded one the order's own procedure carries",
  }),
  declareCause("pr-review-blocked", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the act is one command; telling an unreviewed pull request from a refused one -- and a live "
      + "refusal from one posted at a head the author has already fixed -- is the judgment",
  }),
  declareCause("unclaimed-blocker-cleared", GROUPS.JUDGMENT_START, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "deciding whether one named, now-startable row should be promoted, with the row, the cleared "
      + "set and any hiding label already in the prompt -- judgment over gathered material, not a build",
  }),
  declareCause("pr-merge-conflict", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "resolving a merge conflict is judgment about which side of each hunk wins, and a wrong guess "
      + "either costs a CI cycle or silently drops the other pull request's change",
  }),
  declareCause("trunk-red", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "a red trunk is a debugging job on the branch every pull request lands on, so a wrong guess costs "
      + "the whole org a CI cycle, and the cheaper tier is not cheaper here",
  }),
  declareCause("verdict-comment-unreviewed", GROUPS.ACTION, {
    kind: "codex",
    model: "gpt-5.6-luna",
    effort: "low",
    why: "the verdict already exists as a comment; the act is one `pr-review-verdict` call, so the "
      + "reasoning was spent writing it and low effort is enough to re-post it correctly",
  }),
  declareCause("reviewer-auth-failed", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the instances and the signal; the output is a short brief for the "
      + "chairman, whose only action is a re-login no session can perform",
  }),
  declareCause("awaiting-evidence-stale", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the act is routing a short list of stalled waits, and the order already carries the pull requests "
      + "and the label's age",
  }),
  declareCause("disk-headroom-low", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already read the filesystem and named the low resource; the output is a decision about "
      + "what to remove, and a full disk is the one fault that stops every session at once",
  }),
  declareCause("tick-overran", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "a killed tick left no cost line and no trend, so the tick has only found its marker; the output is a decision about which phase to chase "
      + "and who owns it, over figures the order states (a slow tick is recorded on a standing row and wakes nobody)",
  }),
  declareCause("repeating-log-line", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already counted the run and quoted the line; the output is a fix, a row filed ready, or an allowlist entry "
      + "with its reason, chosen by reading what one stated line reports",
  }),
  declareCause("backlog-aged-unpromoted", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already established that the row carries no wait and named its age; the output is a promotion or a "
      + "declared wait, a short judgment over one stated row",
  }),
  declareCause("claim-stalled", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already read the claim and named what has not moved; the output is one commit, push or comment, "
      + "or a declared wait, by a session that is mid-build with its context loaded",
  }),
  declareCause("hold-holder-idle", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has read the hold, its holder's status and what was declared; the output is a release or a field naming the wait, "
      + "or a decision on the pull request with its reason written there",
  }),
  declareCause("verified-close", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has read the claimant's VERIFIED note and its idle interval; the output is one close naming each Done-when "
      + "item and its reading, or the item that is not met, by a judgment over the row's own stated criteria",
  }),
  declareCause("row-off-board", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the rows with no Project 1 item; the output is adding each at the Status its "
      + "label says and declaring a release where none exists",
  }),
  declareCause("pr-codeowner-review-missing", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the order names the pull request, and the judgment is reading a pipeline diff before approving "
      + "or refusing it -- the one review #1756 makes load-bearing for the whole merge queue",
  }),
  declareCause("row-call-count-signal", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the row and its call count; the output is a judgment about whether to "
      + "split it, over a number already in the prompt",
  }),
  declareCause("answer-label-unexplained", GROUPS.ACTION, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the bare label and when it was applied; the output is posting the "
      + "question or removing the label, by a session that already holds the row",
  }),
  declareCause("answer-given", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the answer's author, time and comment; the claimant that asked "
      + "reads one comment and resumes work it was stopped on",
  }),
  declareCause("ready-row-unclaimed", GROUPS.ACTION_START, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "building a row is multi-step, but no measurement shows sonnet failing it -- agent-practices "
      + "reserves opus for a cheaper tier measurably getting it wrong, and that evidence does not exist",
  }),
  declareCause("ready-row-unclaimable", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already read and quoted the claim's refusal; the output is a decision about whose "
      + "tree it is, over a fact already in the prompt",
  }),
  declareCause("row-closed-under-open-half", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has already named the closed row and the open pull request that still closes it; the output is a decision to reopen the row or say why not, "
      + "over a fact already in the prompt",
  }),
  declareCause("ready-rows-untiered", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "medium",
    why: "the gate has counted and named the ready rows with no tier decision; the output is a tier label or a "
      + "`Tier: sonnet -- <reason>` line on each, a judgment over each row's Acceptance already in the prompt",
  }),
  declareCause("org-health", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the gate read a number that says nothing is landing, a red PR is unattended, a row is refused or the primary is stale; "
      + "the output is which link is stuck and a fix or a ready row, diagnosed from an absence",
  }),
  declareCause("org-retrospective", GROUPS.JUDGMENT, {
    kind: "claude",
    model: "sonnet",
    effort: "high",
    why: "the gate has computed the numbers; the output is finding the class behind each one that worsened and filing a "
      + "row whose test covers the class -- reasoning no script does, once a day",
  }),
]);

/** Every cause this project and the tool together declare, computed once at import time. */
const DECLARED = declaredCauses([...TOOL_CAUSE_DECLARATIONS], projectCauseDeclarations());

/** The causes this gate can emit. `wake.ts` and the matrix validate against this list, never a copy. */
export const CAUSES = causesOf(DECLARED);
/** Causes whose answer is a JUDGMENT about the current state, not an action on a named thing. See `GROUPS`. */
export const JUDGMENT_CAUSES = judgmentCausesOf(DECLARED);
/** The causes that START new work, as opposed to finishing work already begun. See `GROUPS`. */
export const START_CAUSES = startCausesOf(DECLARED);
/** CAUSE -> the worker that should take it, kind/model/effort/why. See `worker-profile.ts`. */
export const PROFILES = profilesOf(DECLARED);
