/** A board over fakes whose competitions are a fake's: the stage is started, lives and is stopped in memory, and a test writes the record it would have left. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { setup } from "../../pool/fixtures/run-setup-fixture.test.support.ts";
import { source } from "../../pool/fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { PLANNER } from "../../pool/fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { herdrName, ticketDirectory } from "../../pool/pool.ts";
import type { CompetitiveSettings } from "../../settings/index.types.ts";
import type { Program, Result } from "../competition.types.ts";
import type { BoardGiven, BriefedBoard, FakeStage, HerdrRecorded, SettingsHeld } from "./board.test.support.types.ts";

export const ON: CompetitiveSettings = { enabled: true, builders: 2, reviewers: 2, maxReviewRounds: 2, maxUsd: 10, maxMinutes: 30, models: null };
export const ASKS = "**Strategy:** competitive -- two ways to do it";

/** The repository each ticket's plan names. */
const REPOSITORY = "nbl-ui-netbox";

/**
 * A board whose tickets are planned, those in `asking` for two builds, with its plans already downloaded as queueing leaves them.
 * @param given what differs from one selected ticket of one, the setting on
 */
export async function board(given: BoardGiven = {}) {
  const { keys = ["NBF-1"], asking = ["NBF-1"], max = 3 } = given;
  const fake = fakeStage();
  const settings: SettingsHeld = { current: "setting" in given ? given.setting : ON };
  const tracker = plannedSource(asking);
  const competition = given.isAbsent === true ? undefined : { setting: async () => settings.current, stage: fake.stage };
  const made = setup({ max, keys: [...keys], tickets: PLANNER, source: tracker, competition });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, plannedRepo: REPOSITORY })) });
  for (const key of keys) await tracker.download({ key } as Parameters<TicketSource["download"]>[0], ticketDirectory(made.settings, key));
  return { ...made, ...fake, setting: settings, source: tracker };
}

/** A tracker whose tickets each have a plan, with the strategy line for those in `asking`. */
function plannedSource(asking: readonly string[]): TicketSource {
  return {
    ...source,
    download: async (ticket, directory) => {
      const path = join(directory, `${ticket.key}-plan-a.md`);
      mkdirSync(directory, { recursive: true });
      writeFileSync(path, planText(ticket.key, asking.includes(ticket.key) ? `${ASKS}\n\n` : ""));
      return [path];
    },
  };
}

const planText = (key: string, line: string): string => `# A plan\n\n${line}## Paths\n\n- \`${REPOSITORY}:src/${key}/\`\n`;

function fakeStage(): FakeStage {
  const launches: FakeStage["launches"] = [];
  const stopped: string[] = [];
  const live = new Set<string>();
  const stage: FakeStage["stage"] = {
    start: async (launch) => { launches.push(launch); live.add(launch.key); },
    isLive: async (key) => live.has(key),
    stop: async (key) => { stopped.push(key); live.delete(key); },
  };
  return { stage, launches, stopped, live };
}

/** The `keys` of the workers the herdr of `made` was asked to start, one for each start: only a worker can open a pull request. */
export function workersStarted(made: HerdrRecorded, keys: readonly string[]): string[] {
  return made.fakeHerdr.calls.filter((call) => call.includes("agent") && call.includes("start")).flatMap((call) => keys.filter((key) => call.includes(herdrName(key))));
}

/**
 * Writes in `folder` the record a stage leaves, and the starting commit its patches apply to.
 * @param folder the competition's folder
 * @param result how it ended, null while it runs
 * @param programs what it started
 */
export function stageEnds(folder: string, result: Result | null, programs: readonly Program[] = []): void {
  writeFileSync(join(folder, "base.json"), JSON.stringify({ sha: "abc123", branch: "main" }));
  writeFileSync(join(folder, "record.json"), JSON.stringify({ version: 1, starts: 1, startedAt: 100, programs, result }));
}

export const briefOf = (made: BriefedBoard, key: string): string =>
  readFileSync(join(ticketDirectory(made.settings, key), "brief.md"), "utf8");
