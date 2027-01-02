/** With the setting absent or off, the board behaves as it did without competitions. */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { test } from "node:test";

import type { OutcomeRecord } from "../../outcomes/index.types.ts";
import { appendOutcome, outcomesPath, readOutcomes } from "../../outcomes/outcome-record.ts";
import { ticketDirectory } from "../../pool/pool.ts";
import type { CompetitiveSettings } from "../../settings/index.types.ts";
import { board, briefOf, ON, workersStarted } from "./board.test.support.ts";
import type { Offered } from "./board.test.support.types.ts";

const FAILED: OutcomeRecord = { v: 1, run: "NBF-1@1", ticket: "NBF-1", at: 2, model: "sonnet", effort: "high", repos: [], labels: [], rounds: [], final: "crashed", needsYou: 0, wallMs: 0, tokens: {} };
const OFF = [["absent", undefined], ["disabled", { ...ON, enabled: false }]] as const;

const failedTwice = (stateDirectory: string): void => {
  for (const [run, final] of [["NBF-1@1", "crashed"], ["NBF-1@2", "no-outcome"]]) appendOutcome(outcomesPath(stateDirectory), { ...FAILED, run, final });
};

for (const [name, setting] of OFF) {
  test(`HEY-641: with the setting ${name}, a strategy line and two failed runs start no stage, and the work and planning briefs are byte for byte as without the feature`, async () => {
    for (const kind of ["work", "plan"] as const) await assertSameBrief(setting, kind);
  });
}

async function assertSameBrief(setting: CompetitiveSettings | undefined, kind: "work" | "plan"): Promise<void> {
  const asking = kind === "work" ? ["NBF-1"] : [];
  assert.equal(await briefFrom({ asking, setting }, kind), await briefFrom({ asking, isAbsent: true }, kind), kind);
}

/** The brief of the one run of a board as `given`, of a `kind` of run, with the folder of that board taken out. */
async function briefFrom(given: Parameters<typeof board>[0], kind: "work" | "plan"): Promise<string> {
  const made = await board(given);
  failedTwice(made.settings.stateDir);
  if (kind === "plan") made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, plan: { model: "opus", effort: "max" } })) });
  mkdirSync(ticketDirectory(made.settings, "NBF-1"), { recursive: true });
  await made.pool.tick();
  assert.equal(made.launches.length, 0);
  assert.deepEqual(workersStarted(made, ["NBF-1"]), ["NBF-1"]);
  return briefOf(made, "NBF-1").replaceAll(made.root, "ROOT");
}

test("HEY-641: a planner is offered the strategy line only while the setting is on", async () => {
  for (const [setting, isOffered] of [[ON, true], [undefined, false]] as const) await assertOffered(setting, { isOffered });
});

async function assertOffered(setting: CompetitiveSettings | undefined, { isOffered }: Offered): Promise<void> {
  const made = await board({ asking: [], setting });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, plan: { model: "opus", effort: "max" } })) });
  await made.pool.tick();
  assert.equal(briefOf(made, "NBF-1").includes("**Strategy:** competitive -- <reason>"), isOffered);
}

test("HEY-641: two failed runs in a row start a competition without a strategy line", async () => {
  const made = await board({ asking: [] });
  failedTwice(made.settings.stateDir);
  await made.pool.tick();
  assert.equal(made.launches.length, 1);
});

test("HEY-641: an outcome record without competition still reads, and one with it gives the cost", async () => {
  const made = await board();
  const path = outcomesPath(made.settings.stateDir);
  const competition = { result: "winner", usd: 2, tokens: 10, ms: 5 } as const;
  appendOutcome(path, FAILED);
  appendOutcome(path, { ...FAILED, run: "NBF-1@2", competition });
  assert.deepEqual(readOutcomes(path).map((record) => record.competition), [undefined, competition]);
});
