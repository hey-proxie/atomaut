/** HEY-443: a verdict written as JSON, as on #2907, is found, and its body is what the door posts. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { REPO } from "../../../src/project/project-identity.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort, claiming, ghFor, herdr, verdictFileIn } from "./port-fixture.ts";
import { isVerdictFileFor } from "./verdict-files.ts";
import type { JsonVerdict } from "./verdict-json.types.ts";
import { verdictReader } from "./verdict-reader.ts";

const FIXTURE = readFileSync(new URL("../fixtures/verdict-2907.json", import.meta.url), "utf8");
const WRITTEN = JSON.parse(FIXTURE) as JsonVerdict;
const HEAD = WRITTEN.head;
const WRITTEN_AT = Date.parse("2026-12-26T16:17:00Z");

/** A checkout whose `review-verdict.json` holds `content`, written at {@link WRITTEN_AT}. */
function checkout(content: string) {
  const tree = temporaryDirectory("verdict-json-");
  const json = join(tree, "review-verdict.json");
  writeFileSync(json, content);
  utimesSync(json, WRITTEN_AT / 1000, WRITTEN_AT / 1000);
  return { tree, json };
}

test("the file as it was written on #2907 is found, and its body is posted through the door", async () => {
  await loadReviewerGate();
  const { tree, json } = checkout(FIXTURE);
  const posted: unknown[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(ghFor({ head: HEAD })),
    heads: new Map([["reviewer-2907", HEAD]]), checkoutOf: () => tree, mint: async () => null,
    door: async (_file, [number, word, path]) => { posted.push([number, word, readFileSync(path, "utf8")]); } });
  const ref = { pr: `https://github.com/${REPO}/pull/2907`, head: HEAD };
  const file = present(await port.verdictFileOf(ref), "the verdict file found for the pull request");
  assert.equal(file, `${json}.md`);
  assert.equal(statSync(file).mtimeMs, WRITTEN_AT, "it is as old as the JSON, so no later reviewer takes it for its own");
  assert.deepEqual(await port.repostVerdict(ref, file), { posted: true });
  assert.deepEqual(posted, [["2907", "convinced", WRITTEN.body]]);
});

test("what a repost added to the Markdown is kept while the JSON is no newer", async () => {
  const { tree } = checkout(FIXTURE);
  const file = present(await verdictFileIn(tree, 2907, HEAD), "the verdict file of pull 2907");
  writeFileSync(file, `${WRITTEN.body}\nadded`);
  assert.equal(await verdictFileIn(tree, 2907, HEAD), file);
  assert.equal(readFileSync(file, "utf8"), `${WRITTEN.body}\nadded`);
});

const written = (changes: object): string => JSON.stringify({ ...WRITTEN, ...changes });
const NOT_A_VERDICT: readonly [string, string, number, string][] = [
  ["for another head", FIXTURE, 2907, "b".repeat(40)],
  ["for another pull request", FIXTURE, 2906, HEAD],
  ["whose head field is another", written({ head: "b".repeat(40) }), 2907, HEAD],
  ["whose head field is too short to name a commit", written({ head: HEAD.slice(0, 3) }), 2907, HEAD],
  ["whose head field is empty", written({ head: "" }), 2907, HEAD],
  ["whose verdict contradicts its body", written({ verdict: "not-convinced" }), 2907, HEAD],
  ["with no body", written({ body: undefined }), 2907, HEAD],
  ["that is broken JSON", FIXTURE.slice(0, -3), 2907, HEAD],
  ["over a megabyte", written({ extra: "x".repeat(1_000_000) }), 2907, HEAD],
];

for (const [what, content, number, head] of NOT_A_VERDICT) {
  test(`a JSON file ${what} posts nothing`, async () => {
    const { tree, json } = checkout(content);
    assert.equal(await verdictFileIn(tree, number, head), null);
    assert.equal(existsSync(`${json}.md`), false);
  });
}

test("a verdict word spelled with spaces is the door's word", async () => {
  const body = `**Review of #2907 at \`${HEAD.slice(0, 8)}\`, by reviewer: not convinced.**`;
  const { tree } = checkout(written({ verdict: "Not convinced", body }));
  assert.notEqual(await verdictFileIn(tree, 2907, HEAD), null);
});

test("a retired checkout does not count the JSON verdict as discarded work, and writes nothing to say so", async () => {
  const { json } = checkout(FIXTURE);
  assert.deepEqual([await isVerdictFileFor(verdictReader(), json, 2907), await isVerdictFileFor(verdictReader(), json, 2906), existsSync(`${json}.md`)], [true, false, false]);
});
