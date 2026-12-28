/** HEY-497: GitHub's part of the board's figures comes from what a check-in had worked out, and the publisher asks the code host nothing */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { MergedPull, MergedPullsWindow } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import { valuesOf } from "../board-figures/flow-figures.test.support.ts";
import { flowFigures } from "../board-figures/flow-figures.ts";
import { flowReadsOf, flowReadsSettled } from "../board-figures/flow-reads.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { until } from "../pool-settle/pool-settled-fixture.ts";
import type { RetroAnswer } from "./figures.types.ts";
import { keptAnswer } from "./kept-answers.ts";
import { retroRoute } from "./route.ts";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const APP = "a11ign/app";
const MERGED: MergedPull = {
  url: `https://github.com/${APP}/pull/1`, repository: APP, number: 1, openedAt: "2026-12-25T10:00:00Z", mergedAt: "2026-12-25T11:00:00Z", firstReviewAt: "2026-12-25T10:30:00Z", approvedAt: "2026-12-25T10:45:00Z", removals: [],
};

const answering = {
  async readMergedPulls(repositories: readonly string[], window: MergedPullsWindow) {
    return repositories.map((repository) => ({ repository, pulls: window.since.startsWith("2026-12-25") ? [MERGED] : [] }));
  },
  async readApprovedUnqueued() { return []; },
} as unknown as CodeHost;

/** A code host that throws whatever is asked of it. */
const untouchable = new Proxy({}, { get: (_target, name) => () => { throw new Error(`the code host was asked ${String(name)}`); } }) as CodeHost;

const ask = async (stateDirectory: string, path: string) =>
  present(await retroRoute({ codeHost: answering, repositories: async () => [APP], now: () => NOW, stateDir: stateDirectory }, { method: "GET", path, query: new URLSearchParams() }), "the reply the retro route gives")[1];

test("the publisher asks the code host nothing, and after a check-in's work-out the pull request figures are those of GET /api/retro", async () => {
  const made = poolFixture({ now: () => NOW });
  const context = newPoolContext(made.store, made.deps({ codeHost: untouchable }));
  const { stateDir } = context.settings;
  const read = async () => {
    flowReadsOf(context);
    await flowReadsSettled(context);
    return flowFigures("h", flowReadsOf(context));
  };
  assert.deepEqual(valuesOf(await read(), "atomaut_stage_seconds"), []);

  await ask(stateDir, "/api/retro/news");
  await until(() => keptAnswer(stateDir) !== null, "the kept answer");
  const retro = await ask(stateDir, "/api/retro") as RetroAnswer;
  const figures = present(retro.time.find(({ repository }) => repository === APP), "the retro time entry of the app repository").figures;
  const sent = await read();
  const seconds = (name: string) => present(present(figures.find((each) => each.name === name), "the named retro figure of the app repository").median, "the median of the named retro figure") / 1000;
  assert.deepEqual(valuesOf(sent, "atomaut_stage_seconds").filter((line) => line.includes(" median ")), [
    `${APP} last_approval_to_merged median = ${seconds("last approval to merged")}`, `${APP} opened_to_first_review median = ${seconds("opened to first review")}`,
  ]);
  const openedToMergedFigure = present(figures.find(({ name }) => name === "opened to merged"), "the opened-to-merged retro figure of the app");
  assert.ok(valuesOf(sent, "atomaut_pulls_7d").includes(`${APP} merged = ${openedToMergedFigure.count}`));
});
