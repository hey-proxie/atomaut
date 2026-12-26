// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- an environment and the git calls of a clone, over plain data; no program starts
/** The eval's sandbox as decided: what the worker's environment holds, and what the throwaway clone asks of git. What git and a shell then do is in `sandbox.e2e.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { cloneAt, offlineEnvironment } from "./sandbox.ts";

test("the offline environment drops credentials, git redirects and the board's variables, names a host file that does not exist, and keeps Claude's own", () => {
  const environment = offlineEnvironment({ PATH: "/usr/bin", HOME: "/home/x", GH_TOKEN: "a", GITHUB_TOKEN: "b", GH_HOST: "c", LINEAR_API_KEY: "d", NPM_TOKEN: "e", MY_SECRET: "f", GIT_DIR: "/real/.git",
    ATOMAUT_HOST: "/host.json", ATOMAUT_TICKET_KEY: "A11-1", CLAUDE_CODE_OAUTH_TOKEN: "g", ANTHROPIC_API_KEY: "h" }, { standIns: "/eval/bin", ghConfig: "/eval/gh", noHost: "/eval/no-host.json" });
  assert.deepEqual(environment, { PATH: "/eval/bin:/usr/bin", HOME: "/home/x", CLAUDE_CODE_OAUTH_TOKEN: "g", ANTHROPIC_API_KEY: "h", GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0",
    GH_CONFIG_DIR: "/eval/gh", GH_PROMPT_DISABLED: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false", ATOMAUT_HOST: "/eval/no-host.json" });
});

test("the clone's origin is made bare and given the base commit alone as `main`, and the clone is made of that origin and not of the source", () => {
  const origin = join(temporaryDirectory("run-eval-clone-"), "origin.git");
  const calls: [readonly string[], string][] = [];
  cloneAt((commandArguments, cwd) => { calls.push([commandArguments, cwd]); return String(calls.length); }, { source: "/source", sha: "abc", origin, clone: "/clone" });
  assert.deepEqual(calls, [
    [["init", "--quiet", "--bare", "--initial-branch=main", "."], origin],
    [["fetch", "--quiet", "--no-tags", "/source", "+abc:refs/heads/main"], origin],
    [["clone", "--quiet", "--branch", "main", origin, "/clone"], origin],
  ]);
});
