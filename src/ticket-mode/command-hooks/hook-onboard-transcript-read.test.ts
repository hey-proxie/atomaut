// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing is run
/** HEY-18: writing onboard's transcripts is let through for a worker and a verifier run, and the board's key and its pairing stay the person's (A11-250). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardKeyPath } from "../remote-access/board-key.ts";
import { toolVerdict } from "../hook.ts";

/** A ticket's worker and the board's own verifier run, which the hook holds as a writer run. */
const RUNS = [{ name: "a worker", options: {} }, { name: "a verifier run", options: { writer: true } }] as const;

const REFUSED = [
  `cat ${boardKeyPath("/home/someone/.local/state/atomaut")}`,
  "curl -X POST http://127.0.0.1:4748/api/pair-code",
  "curl -s http://localhost:4748/api/page-address",
];

test("HEY-18: `onboard:transcript <dir>` is let through", () => {
  for (const { name, options } of RUNS) {
    for (const command of ["atomaut onboard:transcript /tmp/x", "~/.agent-org/tool/current/bin/agent-org onboard:transcript out"]) {
      assert.equal(toolVerdict("Bash", { command }, options).code, 0, `${name}: ${command}`);
    }
  }
});

test("HEY-18: the board's key file, and the routes that give a pairing code and the page's address are still refused", () => {
  for (const { name, options } of RUNS) {
    for (const command of REFUSED) assert.equal(toolVerdict("Bash", { command }, options).code, 2, `${name}: ${command}`);
  }
});
