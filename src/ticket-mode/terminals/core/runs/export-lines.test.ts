/** HEY-698: what of the board's environment reaches a run, and how it is written. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { exportLines } from "./export-lines.ts";

test("HEY-698: only the named variables of the board are passed, then the order's, then the terminal's", () => {
  const board = { PATH: "/bin", LC_ALL: "C", CLAUDE_CODE_OAUTH_TOKEN: "login", LINEAR_API_KEY: "the board's", TERM: "dumb", HOME: undefined };
  assert.equal(
    exportLines(board, { PATH: "/run/bin", KEY: "a b" }),
    "export PATH='/run/bin'\nexport LC_ALL='C'\nexport CLAUDE_CODE_OAUTH_TOKEN='login'\nexport KEY='a b'\nexport TERM='xterm-256color'\nexport COLORTERM='truecolor'\n",
  );
});

test("HEY-698: a name that is no shell name is refused", () => {
  for (const name of ["A B", "A;rm", "1A", ""]) assert.throws(() => exportLines({}, { [name]: "x" }), /no name of an environment variable/);
});
