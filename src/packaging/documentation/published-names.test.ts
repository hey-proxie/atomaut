/** The names other projects import from this package keep working: `package.json`'s `exports` promises the paths, and this the names behind them that have a longer name inside. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { document } from "../../board/board-document.ts";
import * as projectConfig from "../../project/project-config.ts";
import * as pullOpening from "../../pulls/pr-open.ts";
import * as acceptanceCommands from "../../specs/acceptance-commands.ts";
import type { PublishedCalls, PublishedTypes } from "./published-names.types.ts";

test("a function renamed inside is still published under the name other projects import", () => {
  assert.equal(projectConfig.toolRepoIn, projectConfig.toolRepositoryIn);
  assert.equal(pullOpening.acceptanceEnv, pullOpening.acceptanceEnvironment);
  assert.equal(pullOpening.bodyFromArgs, pullOpening.bodyFromArguments);
  assert.equal(pullOpening.originRepoOf, pullOpening.originRepositoryOf);
  assert.equal(acceptanceCommands.outsideAcceptanceOn, acceptanceCommands.isOutsideAcceptanceOn);
  assert.equal(acceptanceCommands.prAuthorFromEnv, acceptanceCommands.pullRequestAuthorFromEnvironment);
});

test("a type moved to a types file is still published by its entry point", () => {
  const home: PublishedTypes["homeProject"] = { checkout: "/srv/project", settings: "/srv/settings" };
  assert.deepEqual(Object.keys(home), ["checkout", "settings"], "the type check of published-names.types.ts is what fails when a type is no longer published");
});

test("a published function takes its arguments in the places other projects give them", () => {
  const calls: PublishedCalls = { acceptanceSourceOfThisPullRequest: acceptanceCommands.acceptanceSourceOfThisPullRequest, document, main: pullOpening.main };
  for (const [name, call] of Object.entries(calls)) assert.equal(typeof call, "function", `${name} is published; the type check is what fails when its arguments move`);
});
