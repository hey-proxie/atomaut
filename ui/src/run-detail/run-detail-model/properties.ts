import { repositoryLabel } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/repository-labels.ts";
import { versionLine } from "../../../../src/ticket-mode/board-view/run-view/update-banner.ts";
import type { QueueView } from "../../api/types.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import { tokensOf } from "../../runs/runs-model.ts";
import type { Properties } from "./properties.types.ts";

/**
 * The plan a run was given: "Unattended plan" for a planned run, "Plan first" for one that plans before it works, else a dash.
 * @param entry the run whose plan is named
 */
const planOf = (entry: RunEntry): string => (entry.planned ? "Unattended plan" : (entry.plan ? "Plan first" : "—"));

/**
 * Whether a run holds its copy of agent-org: it is live, or a parked workspace is open.
 * @param entry the run to check
 */
const doesHoldItsVersion = (entry: RunEntry): boolean => entry.phase === "starting" || entry.phase === "running" || entry.workspace !== undefined;

/**
 * The version a run was started on when it is not the instance's, else null.
 * @param entry the run whose version is read
 * @param instance the version the instance runs, or null when it names none
 */
const otherVersion = (entry: RunEntry, instance: string | null): string | null => (instance === null || entry.toolVersion === instance ? null : (entry.toolVersion ?? null));

/**
 * The worker's instance, and its host when that is not the same word.
 * @param entry the run whose worker is named
 */
const workerOf = (entry: RunEntry): string | null => {
  if (entry.worker === undefined) return null;
  return entry.worker.host === entry.worker.instance ? entry.worker.instance : `${entry.worker.instance} · ${entry.worker.host}`;
};

/**
 * The Properties of a run. PURE.
 * @param entry the run whose properties are drawn
 * @param queue the queue the shell read, for its update and its instance version
 */
export const propertiesOf = (entry: RunEntry, queue: QueueView): Properties => ({
  repos: repositoryLabel(entry), model: `${entry.model}/${entry.effort}`, plan: planOf(entry), worker: workerOf(entry), tokens: tokensOf(entry), version: versionOf(entry, queue),
});

/**
 * A run that holds its copy of atomaut and was started on a version that is not the instance's says which, as `updateLines` decides it.
 * @param entry the run whose version is named
 * @param queue the queue the shell read, for the instance's version
 */
function versionOf(entry: RunEntry, queue: QueueView): string | null {
  const instance = queue.update?.version ?? null;
  const own = otherVersion(entry, instance);
  if (own === null || instance === null || !doesHoldItsVersion(entry)) return null;
  const line = versionLine(own, instance);
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}`;
}
