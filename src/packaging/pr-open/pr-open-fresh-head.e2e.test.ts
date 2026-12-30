/**
 * HEY-540: `pr:open` reads the head it compares with this tree past the `gh` wrapper's read cache. The real wrapper runs with its cache ON over a stub
 * `gh-real` that prints the head held in a file, so a push is a change of that file that drops no entry, as a real one is not a `gh` call.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createCodeHost } from "../../../plugins/github/code-host/code-host.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { fakePluginDependencies } from "../../plugins/fakes/dependencies.ts";
import { realExec } from "../../plugins/programs/real-seams.ts";
import { rows } from "../../plugins/rows.ts";
import { defaultBranchHead, defaultBranchPulls, defaultPrHead, defaultPullState } from "../../pr-open/git-and-row-reads.ts";
import { editTreeRefusal } from "../../pr-open/tree-and-author-refusals.ts";
import { renderedWrapper } from "../gh-wrapper/gh-wrapper-run.test.support.ts";
import type { FreshHeadHost } from "./pr-open-fresh-head.e2e.types.ts";

const WRAPPER = renderedWrapper("pr-open-fresh-head-render-");
const REPOSITORY = "hey-proxie/atomaut";
const BRANCH = "admin/topic";
const OLD = "1".repeat(40);
const PUSHED = "2".repeat(40);
const OTHER = "3".repeat(40);

/**
 * The GitHub code host over the wrapper, its cache on: the caller's `A11Y_GH_READ_CACHE` is blanked, so a shell that turns the cache off cannot pass the test.
 * The stub prints the status line and `Etag` the wrapper reads when it asks with `-i`, which it does only while it caches.
 */
function installCachingGh(): FreshHeadHost {
  const root = temporaryDirectory("pr-open-fresh-head-");
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  const head = join(root, "head");
  const stub = join(root, "gh-real");
  writeFileSync(stub, String.raw`#!/bin/sh
case " $* " in *" -i "*) printf 'HTTP/2.0 200 OK\r\nEtag: "%s"\r\n\r\n' "$(cat "${head}")";; esac
case "$*" in
  */branches/*) echo stderr-of-branch-read >&2; cat "${head}";;
  "pr view 7 --repo ${REPOSITORY} "*) echo stderr-of-state-read >&2; printf '{"state":"%s"}\n' "$(cat "${head}")";;
  "pr list --repo ${REPOSITORY} --head ${BRANCH} "*) echo stderr-of-pulls-read >&2; printf '[{"number":7,"state":"%s"}]\n' "$(cat "${head}")";;
  */pulls/*) printf '{"ref":"${BRANCH}","oid":"%s"}\n' "$(cat "${head}")";;
esac
`, { mode: 0o755 });
  const sandbox = { A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, A11Y_GH_READ_CACHE: "" };
  const logged: string[] = [];
  substituteCodeHost(createCodeHost(fakePluginDependencies({ log: (line) => { logged.push(line); }, exec: (_file, commandArguments, options = {}) =>
    realExec(WRAPPER, commandArguments, { ...options, env: { ...sandbox, ...options.env } }) })));
  const push = (oid: string) => writeFileSync(head, `${oid}\n`);
  push(OLD);
  return {
    push,
    logged,
    cachedBranchPulls: () => rows().pullStatesOfBranchIn({ repo: REPOSITORY, branch: BRANCH, run: rows().runnerWith() }),
    cachedPrHead: () => rows().pullHeadForOpening({ repo: REPOSITORY, number: "7", run: rows().runnerWith() }),
    cachedPullState: () => rows().pullStateOf({ repo: REPOSITORY, number: "7", run: rows().runnerWith() }),
    cachedBranchHead: () => rows().branchHeadForOpening({ repo: REPOSITORY, branch: BRANCH, run: rows().runnerWith() }),
  };
}

/**
 * The tree at the `PUSHED` commit, asked whether `edit 7` may go on.
 */
const editRefusal = () => editTreeRefusal("edit", ["7", "--repo", REPOSITORY], {
  git: (commandArguments) => (commandArguments.includes("--abbrev-ref") ? BRANCH : PUSHED),
  prHead: defaultPrHead,
});

test("an edit right after a push goes through, while a plain read still answers the cached old head", () => {
  const host = installCachingGh();
  assert.deepEqual(host.cachedPrHead(), { ref: BRANCH, oid: OLD });
  host.push(PUSHED);
  assert.deepEqual(host.cachedPrHead(), { ref: BRANCH, oid: OLD }, "the cache is live");
  assert.equal(editRefusal(), null);
});

test("a head that really differs is still refused, naming both commits", () => {
  const host = installCachingGh();
  host.cachedPrHead();
  host.push(OTHER);
  const refusal = editRefusal() ?? "";
  assert.match(refusal, new RegExp(`REFUSED.*${OTHER}.*${PUSHED}`, "s"));
});

test("the branch head of another repository is read fresh too", () => {
  const host = installCachingGh();
  assert.equal(host.cachedBranchHead(), OLD);
  host.push(PUSHED);
  assert.equal(host.cachedBranchHead(), OLD, "the cache is live");
  assert.equal(defaultBranchHead(REPOSITORY, BRANCH), PUSHED);
});

test("the branch head read keeps gh's stderr to the failure", () => {
  const host = installCachingGh();
  defaultBranchHead(REPOSITORY, BRANCH);
  assert.deepEqual(host.logged, []);
});

test("HEY-543: a pull request's state is read fresh, so a merge made on the code host's page is seen", () => {
  const host = installCachingGh();
  host.push("OPEN");
  assert.equal(host.cachedPullState(), "OPEN");
  host.push("MERGED");
  assert.equal(host.cachedPullState(), "OPEN", "the cache is live");
  host.logged.length = 0;
  assert.equal(defaultPullState(REPOSITORY, "7"), "MERGED");
  assert.deepEqual(host.logged, [], "gh's stderr is kept to the failure");
});

test("HEY-567: the pull requests of a stacked base are read fresh, and gh's stderr is kept to the failure", () => {
  const host = installCachingGh();
  host.push("OPEN");
  host.cachedBranchPulls();
  host.push("MERGED");
  assert.deepEqual(host.cachedBranchPulls(), [{ number: 7, state: "OPEN" }], "the cache is live");
  host.logged.length = 0;
  assert.deepEqual(defaultBranchPulls(REPOSITORY, BRANCH), [{ number: 7, state: "MERGED" }]);
  assert.deepEqual(host.logged, []);
});
