/**
 * HEY-678: which commands send only what the gate compares; one that sends anything else is judged by the log, as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { doesSendComparedContent, unreviewed } from "./review-record.ts";
import type { Content } from "./review-record.types.ts";

const CHECKOUT = "/trees/HEY-1/web";
const NOW: Content = { [CHECKOUT]: { branch: "work", commit: "c", tree: "t", head: {}, working: {} } };

test("HEY-678: a push of the checkout's own branch, from the checkout, sends what the gate compares", () => {
  const commands = ["git push", "git push origin work", "git push origin +work", "git push -u origin HEAD", "git push origin refs/heads/work 2>&1 | tail -3", "git fetch && git push", `git -C ${CHECKOUT} push`, "gh pr create --draft"];
  for (const command of commands) assert.equal(doesSendComparedContent(command, CHECKOUT, NOW), true, command);
});

test("HEY-678: a push of another branch, from elsewhere, or after a command that moves what is sent does not", () => {
  const elsewhere = ["git -C /elsewhere push", 'git -C "$OTHER" push', 'cd "$OTHER" && git push', "git -C vendor push", "git --git-dir=/elsewhere/.git push", "GIT_DIR=/elsewhere git push"];
  const moved = ["git switch other && git push", "git reset --hard HEAD~1 && git push", "git branch -f work other && git push origin work", "git -c push.default=matching push"];
  for (const command of ["git push origin other", "git push --all", "git push origin other:work", ...elsewhere, ...moved]) {
    assert.equal(doesSendComparedContent(command, CHECKOUT, NOW), false, command);
  }
});

test("HEY-678: every changed file of a checkout new since the review is unreviewed", () => {
  const added: Content = { [CHECKOUT]: { branch: "work", commit: "c", tree: "t", head: { "app.ts": "100644 a b p" }, working: {} } };
  assert.deepEqual(unreviewed({}, added), [{ folder: CHECKOUT, files: ["app.ts"] }]);
});
