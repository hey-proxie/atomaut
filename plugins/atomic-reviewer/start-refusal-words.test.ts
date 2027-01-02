/**
 * HEY-706: core reads two of the plugin's refusals by their words, since a refusal carries none of them otherwise: a Codex config it cannot use asks a person at 10 minutes, and a spent usage limit never does.
 * The words here are the plugin's own, so a reworded sentence fails.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { createFakeReviewer } from "../../src/plugins/fakes/reviewer.ts";
import type { PoolContext } from "../../src/ticket-mode/pool/pool-context.types.ts";
import { askingRefusalOf, noteRefusal } from "../../src/ticket-mode/pool-reviewers/reviewer-look/standing-refusal.ts";
import { ensureTrusted } from "./codex-trust.ts";
import { chooseEngine } from "./engine/engine-choice.ts";

/** Whether a person is asked about `words`, refused for `minutes`, of a pull request that has a seat. */
function isAsked(words: string, minutes: number): boolean {
  const clock = { now: 0 };
  const reviewer = Object.assign(createFakeReviewer(), { seatLabelOf: () => "reviewer-7" });
  const context = { reviewer, now: () => clock.now } as unknown as PoolContext;
  noteRefusal(context, { url: "u", head: "h" }, { refusal: words, isOver: false });
  clock.now = minutes * 60_000;
  return askingRefusalOf(context, "u") !== null;
}

/** Codex's config as it is in `config`, asked to trust a folder: the refusal. */
function refusalOver(config: string): string {
  const home = temporaryDirectory("codex-home-");
  const root = temporaryDirectory("codex-root-");
  writeFileSync(join(home, "config.toml"), config);
  const answer = ensureTrusted(root, { env: { CODEX_HOME: home }, clones: { a: root } });
  assert.ok(answer.kind === "refused", config);
  return answer.reason;
}

test("HEY-706: each refusal of a Codex config that cannot be used asks a person at 10 minutes", () => {
  const reasons = ["not = [toml", "projects = 1\n", `projects = { "x" = { trust_level = "trusted" } }\n`].map((config) => refusalOver(config));
  assert.deepEqual(reasons.filter((reason) => !isAsked(reason, 10)), []);
});

const SPENT = [{ name: "weekly", window: { resetsAt: 60_000 } }] as never;

/** The refusal of a spent limit with no engine left to take over, for the choice's `engines`. */
function spentRefusal(engines: Pick<Parameters<typeof chooseEngine>[0], "fallback" | "holds">): string {
  const choice = chooseEngine({ spent: SPENT, ...engines, now: 0 });
  assert.ok("refusal" in choice);
  return choice.refusal;
}

test("HEY-706: the refusals of a spent limit never ask", () => {
  const refusals = [spentRefusal({ fallback: false, holds: {} }), spentRefusal({ fallback: true, holds: { claude: 120_000 } })];
  assert.deepEqual(refusals.filter((refusal) => isAsked(refusal, 600)), []);
});
