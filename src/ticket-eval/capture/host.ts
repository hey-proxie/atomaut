/**
 * What `capture` reads and writes on a real host: the host file's tracker and state directory, the code host's rows, and the project's leak patterns.
 */
import { leakPatterns } from "../../lib/leak-patterns.ts";
import { activatePlugins, realPluginDependencies } from "../../plugins/active.ts";
import { gateHelpers } from "../../plugins/handed-to-plugins/reviewing-gate.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { rows } from "../../plugins/rows.ts";
import { readTicketSettings } from "../../ticket-mode/settings/host-file-reading.ts";
import type { TicketSettings } from "../../ticket-mode/settings/index.types.ts";
import type { CaptureDependencies, FileRead, PastCodeHost, RefusedRead } from "./case.types.ts";

/** A pull request's diff can be large. */
const BIG_BUFFER = 256 * 1024 * 1024;
const NOT_THERE = /\b404\b/;

/** The real reads of `capture`. The tracker is only read, and only for a ticket the board saved no text of. */
export function captureDependencies(): CaptureDependencies {
  const settings = readTicketSettings();
  return { readTicket: ticketReader(settings), codeHost: codeHost(), stateDir: settings.stateDir, leakPatterns: leakPatterns(), now: Date.now };
}

function ticketReader(settings: TicketSettings): CaptureDependencies["readTicket"] {
  return async (key) => {
    const dependencies = realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick });
    const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: dependencies, blocks: ["tracker"] });
    return active.tracker().read(key);
  };
}

function codeHost(): PastCodeHost {
  const run = rows().runnerWith({ maxBuffer: BIG_BUFFER, echo: false });
  return {
    pullOf: (repository, number) => rows().pastPullOf({ repo: repository, number, run }),
    commitsNaming: (repository, text) => rows().commitsNamingOf({ repo: repository, text, run }),
    manifestAt: (repository, ref) => orNone(() => rows().rawFileTextOf({ repo: repository, path: "package.json", ref, run })),
  };
}

/** What `read` answers, or null when the file it asks for is not there. Any other refusal is thrown on. */
function orNone(read: FileRead): string | null {
  try {
    return read();
  } catch (error) {
    if (NOT_THERE.test(`${(error as RefusedRead).stderr ?? ""}${(error as Error).message}`)) return null;
    throw error;
  }
}
