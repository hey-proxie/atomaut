// @ts-check
/** The line for GitHub's jobs as the board sends it to the host's monitoring (HEY-690), on its minute. */
import { hostname } from "node:os";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { sendSamples } from "../failure-alerts/remote-write.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import type { GithubLine, Labels, OrganisationLine } from "./line.types.ts";
import { heldLine } from "./live.ts";

/** The boards whose last send failed, so the failure is said once. */
const unsent = new WeakSet<PoolContext>();

/** Send the line the board of `context` holds to the store its settings name, if they name one. Never rejects. */
export async function publishLineFigures(context: PoolContext): Promise<void> {
  const metrics = context.settings.monitoring?.metrics ?? null;
  const { line } = heldLine(context);
  if (metrics === null || line === undefined) return;
  const samples = lineSamples(hostname(), line);
  if (samples.length === 0) return;
  const sent = await attemptAsync(() => sendSamples(metrics, samples, context.now()));
  if (sent.ok) return void unsent.delete(context);
  if (!unsent.has(context)) log(`monitoring: the figures of the line for GitHub could not be sent to ${metrics}: ${messageOf(sent.error)}`);
  unsent.add(context);
}

/** The samples of `line` on `host`. While an organisation's reading is unknown its jobs and wait are not sent, so a gap never looks like an empty line. PURE. */
export function lineSamples(host: string, line: GithubLine): Sample[] {
  return Object.entries(line.organisations).flatMap(([organisation, read]) => organisationSamples({ host, organisation }, read));
}

function organisationSamples(labels: Labels, { figures, readAt, isUnread, isHolding }: OrganisationLine): Sample[] {
  const sample = (name: string, value: number, more: Readonly<Record<string, string>> = {}): Sample => ({ labels: { __name__: name, ...labels, ...more }, value });
  const holding = sample("atomaut_github_line_holding", isHolding === true ? 1 : 0);
  if (figures === undefined || readAt === undefined) return [holding];
  const read = [holding, sample("atomaut_github_line_read_at_seconds", Math.floor(readAt / 1000))];
  if (isUnread === true) return read;
  return [...read, sample("atomaut_github_jobs", figures.waiting, { state: "waiting" }), sample("atomaut_github_jobs", figures.running, { state: "running" }),
    sample("atomaut_github_job_wait_longest_seconds", Math.round(figures.longestMs / 1000))];
}
