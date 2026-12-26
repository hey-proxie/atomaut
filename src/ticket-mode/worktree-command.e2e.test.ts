// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- real git, in repositories this file builds in its own temporary directories; nothing reaches a network remote
/**
 * `ticket:worktree` with its own git: what it prints and its exit code, and its main refusal. `worktree-command.test.ts` holds every case.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { parseTicketSettings } from "./settings/settings.ts";
import { TICKET_ENV, main } from "./worktree-command.ts";

const scratch = realpathSync(temporaryDirectoryForFile("ticket-worktree-command-e2e-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("real git: the command makes the ticket's worktree, says where, and refuses a repository it does not have", async () => {
  const remote = join(scratch, "remote");
  fixtureGit(scratch, "init", "-q", "-b", "develop", remote);
  fixtureGit(remote, "commit", "-q", "--allow-empty", "-m", "on develop");
  fixtureGit(scratch, "clone", "-q", remote, join(scratch, "repo-a"));
  const settings = () => parseTicketSettings({ clones: { "repo-a": join(scratch, "repo-a") }, stateDir: join(scratch, "state"), tickets: { worktreeRoot: join(scratch, "tickets") } });
  const environment = { [TICKET_ENV.key]: "NBF-1", [TICKET_ENV.branch]: "nbf-1-fix" };
  const path = join(scratch, "tickets", "NBF-1", "repo-a");
  const made = await main(["repo-a"], environment, { settings });
  assert.deepEqual(made, { code: 0, out: `worktree for repo-a: ${path} (branch nbf-1-fix, from develop). Work and commit only there.` });
  const nope = await main(["nope"], environment, { settings });
  assert.equal(nope.code, 1);
});
