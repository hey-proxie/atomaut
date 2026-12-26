// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the only `gh` is a stub first on PATH that answers from files; nothing here reaches GitHub
/** #744: the command started as CI starts it, over a host file of its own whose project declares two trackers (`closes-mismatch-check.test.ts` holds the rest). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClaimedRow } from "./closes-mismatch-check-program.ts";
import type { ClaimedWorld } from "./closes-mismatch-check.e2e.types.ts";
import { temporaryDirectory } from "./lib/temporary-fixture.ts";
import { FIXTURE, FIXTURE_DECLARATION, OTHER_BRANCH, OTHER_ROWS, ROWS } from "./closes-mismatch-check.test.support.ts";

const CHECK_CLI = fileURLToPath(new URL("./closes-mismatch-check.ts", import.meta.url));

const issuesOf = (list: ClaimedRow[]) => ({ data: { repository: { issues: { totalCount: list.length,
  nodes: list.map((r) => ({ number: r.number, comments: { totalCount: r.comments.length, nodes: r.comments } })) } } } });

/**
 * A child process cannot be handed the in-memory fake code host, so this writes a `gh` on PATH that answers only what the CLI must read.
 * @param world the pull request's head branch, and the claimed rows of each tracker
 * @param world.headRef the pull request's head branch
 * @param world.rows the claimed rows of the pull request's own tracker
 * @param world.other the claimed rows of the second tracker
 * @param body the pull request's body
 */
function runCheck(world: ClaimedWorld, body: string) {
  const directory = temporaryDirectory("closes-claimed-branch-");
  const fake = join(directory, "gh");
  const repository = FIXTURE.repo;
  const pull = { head: { ref: world.headRef, repo: { full_name: repository } }, base: { repo: { full_name: repository } } };
  const rows = issuesOf(world.rows);
  const own = { data: { repository: { pullRequest: { closingIssuesReferences: { nodes: [] } } } } };
  writeFileSync(join(directory, "pull.json"), JSON.stringify(pull));
  writeFileSync(join(directory, "rows.json"), JSON.stringify(rows));
  writeFileSync(join(directory, "other.json"), JSON.stringify(issuesOf(world.other)));
  writeFileSync(join(directory, "own.json"), JSON.stringify(own));
  writeFileSync(fake, `#!/bin/sh
case "$*" in
  *pulls/*) cat "${directory}/pull.json" ;;
  *"issues(states"*"name=${FIXTURE.other.split("/", 2)[1]}"*) cat "${directory}/other.json" ;;
  *"issues(states"*) cat "${directory}/rows.json" ;;
  *) cat "${directory}/own.json" ;;
esac
`);
  chmodSync(fake, 0o755);
  const result = spawnSync(process.execPath, [CHECK_CLI, "4800"], {
    encoding: "utf8", env: { ...process.env, PATH: `${directory}:${process.env.PATH}`, PR_BODY: body, ATOMAUT_HOST: twoTrackerHost(directory) },
  });
  return { status: result.status, out: result.stdout };
}

/**
 * A host file whose primary project declares two trackers, in a fresh directory.
 * @param directory the fresh directory the host file is written into
 * @returns the path of the host file
 */
function twoTrackerHost(directory: string): string {
  const checkout = join(directory, "checkout");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  mkdirSync(join(checkout, "roles"));
  writeFileSync(join(checkout, "roles/sessions.json"), JSON.stringify({ live: [{ name: "ceo" }], retired: [] }));
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(FIXTURE_DECLARATION));
  const hostFile = join(directory, "host.json");
  writeFileSync(hostFile, JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
  }));
  return hostFile;
}

test("#744 CLI: `Closes: none` on a branch the OTHER tracker's claim record names exits 1, naming that row in full (the CLI reads every declared tracker of its project)", () => {
  const { status, out } = runCheck({ headRef: OTHER_BRANCH, rows: ROWS, other: OTHER_ROWS }, "Closes: none -- the rest is a later step");
  assert.equal(status, 1);
  assert.match(out, /^CLOSES MISMATCH: REFUSED -- a claimed row's own pull request cannot keep the row open:/);
  assert.ok(out.includes(`claimed branch of open row ${FIXTURE.other}#744`), out);
});
