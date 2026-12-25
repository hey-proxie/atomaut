// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the shell runs only the text of install.sh's own heredoc; nothing is installed
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launcherText, shimTextFor } from "./launcher.ts";

const INSTALL_SH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "install.sh");

/**
 * What `write_launcher`'s heredoc writes for these two variables: the heredoc is cut out of install.sh and run by `sh`.
 * install.sh must write the same bytes as launcherText, so onboard, command:check --fix and install.sh never write two shims.
 * @param agentOrgHome the ATOMAUT_HOME the heredoc is run with
 * @param current the CURRENT path the heredoc is run with
 */
function heredocOutput(agentOrgHome: string, current: string): string {
  const script = readFileSync(INSTALL_SH, "utf8");
  const body = /cat >"\$TEMPORARY" <<EOF\n([\s\S]*?)\nEOF\n/.exec(script)?.[1];
  assert.ok(body !== undefined, "write_launcher's heredoc is found");
  const ran = spawnSync("/bin/sh", ["-c", `ATOMAUT_HOME='${agentOrgHome}'; CURRENT='${current}'; cat <<EOF\n${body}\nEOF`], { encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  return ran.stdout;
}

test("launcherText equals what install.sh's write_launcher writes, byte for byte", () => {
  const agentOrgHome = "/home/me/.atomaut";
  const written = heredocOutput(agentOrgHome, `${agentOrgHome}/tool/current`);
  assert.equal(launcherText({ agentOrgHome, current: `${agentOrgHome}/tool/current` }), written);
  assert.equal(shimTextFor(`${agentOrgHome}/tool`), written);
});
