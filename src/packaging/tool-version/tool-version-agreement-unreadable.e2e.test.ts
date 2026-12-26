// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the only `gh` is a stub first on PATH that answers from a file; nothing here reaches GitHub
/** The default `gh` over a log of megabytes, which only a real child's buffer can show (`tool-version-agreement-unreadable.test.ts` holds the rest). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readLastCiRun } from "../../lib/versions/tool-version-agreement-program.ts";
import type { VersionOrUnreadable } from "./tool-version-agreement-unreadable.e2e.test.types.ts";

const WHERE = { checkout: "/c", tool: "/t", repo: "a11ign/a11ign" };
/** The resolver's notice as GitHub prints it into a run's log. */
const RESOLVED_NEWEST = "##[notice]resolved v0.54.2, the newest stable of 143 tags, into /home/runner/work/_temp/agent-org";
const noLock = () => { throw new Error("path 'pnpm-lock.yaml' does not exist"); };

test("a real merge_group log is megabytes: the default `gh` reads one whole, with the notice at its END (measured: 5.0 MB, where a 1 MiB buffer ended the read in UNREAD)", () => {
  const bin = temporaryDirectory("tool-version-log-");
  const runs = join(bin, "runs.json");
  writeFileSync(runs, JSON.stringify({ workflow_runs: [{ id: 37389463315, head_sha: String(37389463315).padStart(40, "0"), event: "merge_group", created_at: "2026-10-05T23:36:36Z" }] }));
  const stub = `#!/bin/sh\nif [ "$1" = api ]; then cat '${runs}'; else head -c 3000000 /dev/zero | tr '\\0' 'x'; echo; echo '${RESOLVED_NEWEST}'; fi\n`;
  writeFileSync(join(bin, "gh"), stub);
  chmodSync(join(bin, "gh"), 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${bin}:${before}`;
  const fact = readLastCiRun(WHERE, { git: noLock, toolGit: noLock }) as VersionOrUnreadable;
  process.env.PATH = before;
  assert.equal(fact.unreadable, undefined);
  assert.equal(fact.version, "v0.54.2");
});
