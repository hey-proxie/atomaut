// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the paperwork read is an injected fake; nothing is spawned
/** HEY-375: a `ready-pr` stop with paperwork missing is refused with all of it. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stopVerdict } from "../hook.ts";
import type { PaperworkRead } from "./paperwork-stop.types.ts";
import type { PaperworkAnswer } from "../paperwork/command-read.types.ts";

const URL_ONE = "https://github.com/o/r/pull/1";
const MISSES: PaperworkAnswer = {
  head: "h", unchecked: [],
  misses: [
    { kind: "region", what: "src/a.ts is outside the Region and no line says why", add: "Outside-Region: src/a.ts — <reason>" },
    { kind: "tests-removed", what: "gone: src/a.test.ts: it works", add: "Tests-removed: 1 -- <why>" },
  ],
};

function ticketDirectoryWith(kind: string): string {
  const directory = temporaryDirectory("paperwork-stop-");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind, prs: [{ repo: "o/r", url: URL_ONE }], reason: "Opened it." }));
  return directory;
}

const stop = (directory: string, paperwork: PaperworkRead) => stopVerdict(directory, { paperwork });

test("a ready-pr stop with paperwork missing is refused with every miss and the line to add for each", () => {
  const verdict = stop(ticketDirectoryWith("ready-pr"), () => MISSES);
  assert.equal(verdict.code, 2);
  const said = verdict.say.join("\n");
  for (const part of [`${URL_ONE} is missing 2 pieces of paperwork:`, "src/a.ts is outside the Region", "Outside-Region: src/a.ts — <reason>", "gone: src/a.test.ts: it works", "Tests-removed: 1 -- <why>"]) {
    assert.ok(said.includes(part), `the refusal says ${part}: ${said}`);
  }
});

test("the refusals are bounded by the stop's own limit, after which the stop is allowed", () => {
  const directory = ticketDirectoryWith("ready-pr");
  const codes = [1, 2, 3].map(() => stop(directory, () => MISSES).code);
  assert.deepEqual(codes, [2, 2, 0]);
});

test("a pull request whose paperwork is complete, and a draft, are let through", () => {
  assert.equal(stop(ticketDirectoryWith("ready-pr"), () => ({ head: "h", misses: [], unchecked: [] })).code, 0);
  assert.equal(stop(ticketDirectoryWith("draft-pr"), () => MISSES).code, 0);
});

test("facts that cannot be read allow the stop, with a line saying so", () => {
  const verdict = stop(ticketDirectoryWith("ready-pr"), () => ({ unread: "gh is down" }));
  assert.equal(verdict.code, 0);
  assert.match(verdict.say.join("\n"), /the paperwork of https:\/\/github\.com\/o\/r\/pull\/1 could not be read \(gh is down\), so it is not checked here/);
});
