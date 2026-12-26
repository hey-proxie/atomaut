// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is a stand-in first on PATH; herdr and git are injected
/** HEY-443: the command in a reviewer's order runs as written in its checkout, with `GH_REPO` unset in the shell, through the real door. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { fileURLToPath } from "node:url";
import { REPO } from "../../../src/project/project-identity.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";
import { PR_URL, H1, claiming, ghFor, herdr, atomicReviewerPort } from "./port-fixture.ts";

const INSTALLER = fileURLToPath(new URL("../../github/reviewer/install-reviewer-bin.sh", import.meta.url));
const SHORT = H1.slice(0, 8);
const LINE = `**Review of #7 at \`${SHORT}\`, by reviewer-7: convinced.**`;

/** A `gh` in `directory` that logs each call to `log` and answers the door's reads of pull request 7. */
function standInGh(directory: string, log: string): void {
  writeFileSync(join(directory, "gh"), `#!/usr/bin/env bash
a="$*"; printf '%s\\n' "\${a//$'\\n'/ }" >> "${log}"
[[ "$*" == *"/pulls/7 "* ]] && printf '${H1}\\tmain\\n'
[[ "$*" == *"select("* ]] && exit 0
[[ "$*" == *"/reviews?"* ]] && printf 'https://example/review/1\\t${H1}\\t%s\\n' '${LINE}\\n\\nbody'
exit 0
`, { mode: 0o755 });
}

/** The door installed in `bin` by its own installer, named to the order as this host's. Answers the ordered command for `tree`. */
async function commandWithDoorIn(bin: string, tree: string): Promise<string> {
  const installed = spawnSync("bash", [INSTALLER, join(bin, "pr-review-verdict")], { encoding: "utf8" });
  assert.equal(installed.status, 0, installed.stderr);
  process.env.A11Y_REVIEWER_BIN = bin;
  return orderedCommand(tree);
}

/** The command for `convinced` in the order the port sends a reviewer whose checkout is `tree`. */
async function orderedCommand(tree: string): Promise<string> {
  const herd = herdr(new Map());
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: H1, base: "main" })),
    spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }),
    checkout: async () => ({ path: tree, head: H1 }), checkoutOf: () => tree, reviewDiff: answeredReviewDiff().reviewDiff });
  await port.start({ pr: PR_URL, head: H1 });
  const order = herd.calls.find((arguments_) => arguments_.includes("prompt"))!.at(-1)!;
  return order.split("\n").find((line) => line.includes(" 7 convinced "))!;
}

/** Puts `A11Y_REVIEWER_BIN` back as it was `before`. */
function restoreDoorBin(before: string | undefined): void {
  if (before === undefined) delete process.env.A11Y_REVIEWER_BIN;
  else process.env.A11Y_REVIEWER_BIN = before;
}

const BEFORE_DOOR_BIN = process.env.A11Y_REVIEWER_BIN;
after(() => restoreDoorBin(BEFORE_DOOR_BIN));

test("the ordered command posts in the right repository with GH_REPO and the session unset in the shell, and without its GH_REPO the door refuses", async () => {
  await loadReviewerGate();
  const bin = temporaryDirectory("posting-door-");
  const tree = temporaryDirectory("posting-checkout-");
  const log = join(bin, "gh.log");
  const command = await commandWithDoorIn(bin, tree);
  standInGh(bin, log);
  writeFileSync(join(tree, "review-verdict.md"), `${LINE}\n\nbody\n`);
  const environment: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}`, ATOMAUT_HOST: join(bin, "no-host.json") };
  delete environment.GH_REPO;
  delete environment.A11Y_REVIEWER_SESSION;
  const run = (line: string) => spawnSync("bash", ["-c", line], { cwd: tree, env: environment, encoding: "utf8" });
  const control = run(command.replace(`GH_REPO=${REPO} `, ""));
  assert.equal(control.status, 2, control.stderr);
  assert.match(control.stderr, /GH_REPO is unset and the project declaration cannot be read/);
  assert.equal(existsSync(log), false, "the refused run reaches no gh");
  const posted = run(command);
  assert.equal(posted.status, 0, posted.stderr);
  const calls = readFileSync(log, "utf8");
  assert.ok(calls.includes(`repos/${REPO}/`) || calls.includes(`--repo ${REPO}`), calls);
  assert.match(calls, /--approve|event=APPROVE/, calls);
});
