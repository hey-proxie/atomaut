/** What hc has of the board's runs (HEY-698). hc is asked only about this board's terminals. Its `status`, `turn` and exit code decide nothing. */
import type { ListedAgent, ListOptions, Occupant } from "../../index.types.ts";
import { listTerminals } from "./asks.ts";
import { isRunOf, LABEL, runIdOf } from "./ids.ts";
import type { Core, RunTerminal, Turn } from "./index.types.ts";
import { readTurn } from "./turns.ts";

export async function listRuns(core: Core, options?: ListOptions): Promise<readonly ListedAgent[] | null> {
  const runs = await runsOrNull(core, options);
  return runs?.map((run) => ({ label: runName(run), status: turnOf(core, run)?.state ?? "unknown", workspace: runIdOf(run) })) ?? null;
}

export async function sessionsOfRuns(core: Core): Promise<ReadonlyMap<string, string>> {
  const runs = (await runsOrNull(core)) ?? [];
  const sessions = runs.map((run) => [runIdOf(run), turnOf(core, run)?.session ?? null] as const);
  return new Map(sessions.filter((each): each is readonly [string, string] => each[1] !== null));
}

export async function occupantsOfRuns(core: Core): Promise<readonly Occupant[] | null> {
  const runs = await runsOrNull(core);
  return runs?.map((run) => occupantOf(core, run)) ?? null;
}

export async function panesOfRuns(core: Core): Promise<readonly string[]> {
  const runs = await runTerminals(core);
  return runs.map((run) => runIdOf(run));
}

function occupantOf(core: Core, run: RunTerminal): Occupant {
  const turn = turnOf(core, run);
  return { workspace: runIdOf(run), label: runName(run), name: null, session: turn?.session ?? null, status: turn?.state ?? "unknown" };
}

/** The runs on `core`, and null when hc could not be asked, which is never "none". A pass of the watch, said by `options`, notes why. */
async function runsOrNull(core: Core, options?: ListOptions): Promise<readonly RunTerminal[] | null> {
  try {
    return await runTerminals(core);
  } catch (error) {
    if (options?.watch === true) process.stderr.write(`hc could not be asked for its runs: ${(error as Error).message}\n`);
    return null;
  }
}

async function runTerminals(core: Core): Promise<readonly RunTerminal[]> {
  const listed = await listTerminals(core.client, { [LABEL.board]: core.board });
  return listed.filter((terminal) => isRunOf(core.board, terminal));
}

const runName = ({ labels }: RunTerminal): string => labels[LABEL.run] as string;

const turnOf = (core: Core, terminal: RunTerminal): Turn | null => readTurn(core.host.stateFolder, runName(terminal));
