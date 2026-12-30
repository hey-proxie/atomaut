/** WHICH workflow and WHICH report issue, per tracker, as the project declares them. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { homeHostConfig, primarySettingsOf } from "../../host/host-config.ts";
import type { DeclaredTrackers, NamedTracker, ProjectText, UncheckedTracker } from "../ci-health-liveness.types.ts";

/** The project's declaration, from the host's primary project's settings root (its checkout unless the host keeps them apart). */
export function declaredByProject(): DeclaredTrackers {
  const host = homeHostConfig();
  const checkout = primarySettingsOf(host);
  if (!checkout) return { refusal: `the project declaration (the host names no checkout for its primary project ${host.primary})` };
  return declarationAt(checkout);
}

function declarationAt(checkout: string): DeclaredTrackers {
  try {
    return declarationFrom(readFileSync(join(checkout, ".agent-org", "project.json"), "utf8"));
  } catch (error) {
    return { refusal: `the project declaration (${Error.isError(error) ? error.message : String(error)})` };
  }
}

const isProjectText = (read: unknown): read is ProjectText => typeof read === "object" && read !== null;

/**
 * The project's declaration of WHICH workflow and WHICH issue, beside `units.traceWeeklyIssue`'s own: `units.ciHealthWorkflow` and
 * `units.ciHealthIssue`, looked for in the repository of EVERY declared tracker, each answering for itself. An absent or malformed declaration is a reason, never a default.
 * @param text the project's `.agent-org/project.json`
 */
export function declarationFrom(text: string): DeclaredTrackers {
  const parsed = projectTextIn(text);
  if (parsed === undefined) return { refusal: "the project declaration (it is not valid JSON)" };
  const trackers = Array.isArray(parsed.tracker) ? parsed.tracker : [];
  const { ciHealthWorkflow: workflow, ciHealthIssue: issue } = parsed.units ?? {};
  if (trackers.length === 0 || !trackers.every(isNamedTracker)) {
    return { refusal: "the project declaration (it does not declare a `repo` for every entry of `tracker`)" };
  }
  if (typeof workflow !== "string" || workflow === "") return { refusal: "the project declaration (it does not declare units.ciHealthWorkflow, the workflow file name)" };
  if (typeof issue !== "number" || !Number.isSafeInteger(issue) || issue <= 0) return { refusal: "the project declaration (it does not declare units.ciHealthIssue, the report issue as a positive integer)" };
  return { declared: trackers.map((tracker) => ({ key: typeof tracker.key === "string" ? tracker.key : "", repo: tracker.repo, workflow, issue })) };
}

const isNamedTracker = (tracker: UncheckedTracker | null): tracker is NamedTracker => typeof tracker?.repo === "string" && tracker.repo !== "";

/** The declaration's `text` as parsed, or `undefined` when it is not JSON. A value that is no object declares nothing. */
function projectTextIn(text: string): ProjectText | undefined {
  const read = parseJsonOrUndefined(text);
  if (read === undefined) return undefined;
  return isProjectText(read) ? read : {};
}

function parseJsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
