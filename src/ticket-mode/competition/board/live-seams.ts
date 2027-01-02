/**
 * The competition's seams on a real host: the setting read from the host file each time, and the stage as a ticket process in a unit of its own.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { attemptAsync } from "../../../lib/attempt.ts";
import { HOST_FILE_ENV,hostFilePath } from "../../jobserver/ticket-state-directory.ts";
import { log } from "../../pool/pool-state.ts";
import type { ProcessDependencies } from "../../ticket-process/command.types.ts";
import { isLive } from "../../ticket-process/command/live-units.ts";
import { startNew } from "../../ticket-process/command/starting.ts";
import { stopUnit } from "../../ticket-process/command/stopping.ts";
import { withTicketLock } from "../../ticket-process/command/ticket-lock.ts";
import { liveMachine } from "../../ticket-process/machine.ts";
import { processDirectory, processUnit } from "../../ticket-process/record.ts";
import type { ProcessSpec } from "../../ticket-process/record.types.ts";
import { settingsReader } from "../stage-settings.ts";
import type { CompetitionSeams, StageLaunch, StageProcess } from "./board.types.ts";

const NAME = "competition";
const STAGE = fileURLToPath(new URL("../stage-main.ts", import.meta.url));
const MINUTE_MS = 60_000;
/** The process outlives the competition's own limit by this, so the stage can write its result. */
const GRACE_MINUTES = 10;

/** What the board runs a competition with on this machine. */
export function liveCompetitionSeams(): CompetitionSeams {
  return { setting: hostSetting(hostFilePath()), stage: stageProcess(liveDependencies()) };
}

/** `tickets.competitive` as the host file at `path` has it at each call. A file that cannot be read turns it off. */
function hostSetting(path: string): CompetitionSeams["setting"] {
  let held = "";
  const read = settingsReader({ path, text: () => held, log });
  return async () => {
    const text = await attemptAsync(() => readFile(path, "utf8"));
    held = text.ok ? text.value : "";
    return read();
  };
}

const liveDependencies = (): ProcessDependencies =>
  ({ env: process.env, cwd: process.cwd(), stateDir: "", machine: liveMachine(), out: log, err: log });

/**
 * The stage's process over `dependencies`.
 * @param dependencies the machine and the environment it is started with
 */
export function stageProcess(dependencies: ProcessDependencies): StageProcess {
  return {
    isLive: (key) => isLive(dependencies, processUnit(key, NAME)),
    start: async (asked) => {
      const owned = { key: asked.key, ticketDir: asked.ticketDir };
      await withTicketLock(dependencies, owned, () => startNew(dependencies, owned, { dir: processDirectory(asked.ticketDir, NAME), spec: specOf(dependencies, asked) }));
    },
    stop: async (key, directory) => {
      await withTicketLock(dependencies, { key, ticketDir: directory }, () => stopUnit(dependencies, processUnit(key, NAME), processDirectory(directory, NAME)));
    },
  };
}

function specOf({ env, machine }: ProcessDependencies, { request, ticketDir, minutes }: StageLaunch): ProcessSpec {
  const startedAt = machine.now();
  const limit = minutes + GRACE_MINUTES;
  return {
    name: NAME, command: [process.execPath, STAGE, request], dir: ticketDir, ports: [], health: null,
    env: env[HOST_FILE_ENV] === undefined ? [] : [HOST_FILE_ENV], limit: `${limit}m`, startedAt, deadline: startedAt + limit * MINUTE_MS,
  };
}
