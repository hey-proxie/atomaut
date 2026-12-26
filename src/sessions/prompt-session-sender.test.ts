// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- this file calls only the pure `senderName` and `resolveSender` (herdr is an injected stub); `clearBeforeOrder` is imported with the module and never run
/**
 * This file runs only with the preload `--import ./src/test-host/test-host-setup.ts`, which gives `prompt-session.ts` the fixture project's host, since it reads the project's declaration at import.
 * A workspace label is chosen by whoever creates the workspace, so `senderName` must refuse any label no session name looks like: the chairman's queued messages use the sender `chairman via Telegram`, which holds only if no session can derive that label.
 * A label returned verbatim would let any session that can run `herdr workspace rename` claim it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";

const PROJECT = process.env.A11IGN_CHECKOUT ?? "/home/agent/repos/a11y-witness";
/**
 * The project is found through the host file, never by counting directories up from `src`, which is the HOME directory in this repository. It is defaulted only when the file is there: a CI runner has no primary checkout, and a host path that does not exist throws at import.
 */
const PROJECT_HOST = join(PROJECT, ".agent-org/host.json");
if (!process.env.ATOMAUT_HOST && existsSync(PROJECT_HOST)) {
  process.env.ATOMAUT_HOST = PROJECT_HOST;
}
const { senderName, resolveSender } = await import("./prompt-session-program.ts");

const list = (...labels: string[]) => labels.map((label, i) => ({ workspace_id: `w${i + 1}`, label }));
const chairmanWorkspaces = () => JSON.stringify({ result: { workspaces: list("chairman via Telegram") } });
const REAL = ["ceo", "worker-2909", "reviewer-3", "product-manager"];

test("every real session label still resolves to itself (the positive control: a function returning null for all fails here)", () => {
  const workspaces = list(...REAL);
  for (const [i, label] of REAL.entries()) assert.equal(senderName(workspaces, `w${i + 1}`), label);
});

test("a workspace labelled `chairman via Telegram` is an unknown sender, not the chairman", () => {
  assert.equal(senderName(list("chairman via Telegram"), "w1"), null);
});

test("the same through resolveSender, the path `prompt:session` takes (the open-check's own reading)", () => {
  assert.equal(resolveSender(chairmanWorkspaces, "w1"), null);
});

test("labels no session name looks like are refused: spaces, capitals, a leading digit or hyphen, punctuation, newlines", () => {
  for (const label of ["chairman via Telegram", "Chairman", "CEO", "9lives", "-ceo", "worker 5", "ceo.", "ceo\nceo", "ceo\n", "worker_5"]) {
    assert.equal(senderName(list(label), "w1"), null, JSON.stringify(label));
  }
});
