// @ts-check
/** The ticket's Region, After-merge lines and tracker words, read from the tracker the host file names and the plan files the ticket holds. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { activatePlugins, realPluginDependencies } from "../../../plugins/active.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { DEFAULT_KEYWORDS } from "../../../plugins/contracts/tracker-records.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { gateHelpers } from "../../../plugins/handed-to-plugins/reviewing-gate.ts";
import { defaultCatalog } from "../../../plugins/registry.ts";
import { afterMergeRunsOf } from "../../after-merge/body-part.ts";
import type { TicketFacts } from "../../paperwork/misses.types.ts";
import { pathsAsRegion } from "../../plan-claims/overlap.ts";
import { stepPathsOf } from "../../plan-claims/plan-step-sections.ts";
import { currentPlanOf, readPlanFile } from "../../pool-ticket-text/plan-file-reading.ts";
import type { TicketSettings } from "../../settings/index.types.ts";
import type { TicketRegion,TrackerOpener } from "../pr-open-ticket.types.ts";
import type { RegionFilesInputs } from "./ticket-region.types.ts";

/**
 * What a run's pull request is read against, as `pr:open` reads it: the Region (the current plan's `## Paths`, then the ticket's description, then that plan), the After-merge lines and the tracker's words. Throws when the ticket cannot be read.
 * @param key the ticket's key
 * @param host the host settings
 * @param source the tracker, built from the settings
 */
export async function ticketPaperworkOf(key: string, host: TicketSettings, source: TrackerOpener = trackerOf): Promise<TicketFacts> {
  const tracker = await source(host);
  const ticket = await tracker.read(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}`);
  const { regionText, stepPaths, afterMerge = [] } = await regionOf(tracker, ticket, host.plan);
  return { regionText, stepPaths, afterMerge, keywords: tracker.keywords ?? DEFAULT_KEYWORDS };
}

export async function regionOf(tracker: TicketSource, ticket: Ticket, plan: string | null): Promise<TicketRegion> {
  const directory = mkdtempSync(join(tmpdir(), "pr-open-ticket-"));
  try {
    return await regionFilesOf({ tracker, ticket, plan, directory });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function regionFilesOf({ tracker, ticket, plan, directory }: RegionFilesInputs): Promise<TicketRegion> {
  const files = await tracker.download(ticket, directory);
  const text = currentTextOf(files, plan);
  const texts = text === null ? [] : [text];
  const derived = texts.map(pathsAsRegion).filter((region) => region !== null);
  return {
    regionText: [...derived, ticket.description, ...texts].join("\n\n"),
    regionFrom: derived.length > 0 ? "the plan's `## Paths`" : "the ticket's `## Region`",
    stepPaths: text === null ? {} : stepPathsOf(text),
    afterMerge: afterMergeRunsOf(ticket.description, texts),
  };
}

/** The text of the current plan among `files`, or null when this machine names no plan (`plan`) or none is there. */
function currentTextOf(files: readonly string[], plan: string | null): string | null {
  const current = plan === null ? null : currentPlanOf(files, plan);
  return current === null ? null : readPlanFile(current);
}

/**
 * The tracker the host file names: the enabled tracker plugin's source, built with the key its block names. It alone is built: a command that reads one ticket needs no publisher or reviewer, whose plugin a broken package must not refuse it for. The ticket is read through ticket mode's tracker, not the port of ADR 0046, which belongs to the gate and is synchronous.
 * @param host the host settings the run reads
 */
export const trackerOf = async (host: TicketSettings): Promise<TicketSource> => {
  const active = await activatePlugins(host.providers, defaultCatalog(), { deps: realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: host.stateDir, pick: host.pick }), blocks: ["tracker"] });
  return active.tracker();
};
