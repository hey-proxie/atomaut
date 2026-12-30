import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { parseProjectDeclaration } from "../../project/project-config.ts";
import { readRepository } from "../../readings/dora/repository-reading.ts";

const FIRST = "a11ign/first";
const HUNG = "a11ign/hung";
const THIRD = "a11ign/third";
const LAST = "a11ign/last";
const NOW = Date.parse("2026-10-06T01:00:00Z");
const declaration = parseProjectDeclaration(JSON.stringify({
  schema: 1,
  tracker: [{ key: "", repo: FIRST, board: { owner: "a11ign", number: 1 } }],
  code: [{ key: "", repo: FIRST }],
  dora: [FIRST, HUNG, THIRD, LAST].map((repository) => ({ repo: repository, release: { kind: "tag" }, releasablePaths: ["src/"] })),
}));
const REPOSITORIES = declaration.dora;

/** The refusal the unreadable repository's reads are answered with. */
const REFUSAL = "HTTP 502: Bad Gateway";

beforeEach(() => {
  const host = createFakeCodeHost();
  for (const repository of [FIRST, HUNG, THIRD, LAST]) {
    host.rowsWorld.reports.dora.releases.set(repository, []);
    host.rowsWorld.reports.dora.issuesEnabled.set(repository, false);
  }
  host.rowsWorld.reports.dora.unreadable.set(HUNG, new Error(REFUSAL));
  substituteCodeHost(host);
});
afterEach(() => forgetActivation());

const TIGHT = { timeoutMs: 400, repositoryMs: 2000 };

test("a repository that reads fine is read, not unknown (the fake world is healthy outside the refused repository)", () => {
  const reading = readRepository({ repository: REPOSITORIES[0], now: NOW, limits: TIGHT });
  assert.equal(reading.status, "no release yet");
});
