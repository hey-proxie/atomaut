// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- only files in a scratch folder are read and written
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { sayCloningStopped, STOPPED_WORDS } from "./clone-organisation.ts";
import type { BoardHistory, CloningSetting } from "./clone-organisation.types.ts";

test("a board that ran before and has no tickets.cloneOrganisation says once, at its start, that it no longer clones by itself, and the setting", () => {
  const made = board({ ran: true });
  made.starts();
  made.starts();
  assert.deepEqual(made.said, [STOPPED_WORDS]);
  assert.match(STOPPED_WORDS, /no longer clones .* by itself.*`tickets\.cloneOrganisation` to true/);
});

test("a new board says nothing, at its first start or once it has a queue", () => {
  const made = board({ ran: false });
  made.starts();
  writeFileSync(made.queuePath, "{}");
  made.starts();
  assert.deepEqual(made.said, []);
});

/** Starts a board that ran before with `setting`, and asserts that it says nothing. */
function assertSilentWith(setting: CloningSetting): void {
  const made = board({ ran: true });
  made.starts(setting);
  assert.deepEqual(made.said, [], JSON.stringify(setting));
}

/** A board's state folder, with `queue.json` when it `ran` before, and the lines its starts say. */
function board({ ran }: BoardHistory) {
  const queuePath = join(temporaryDirectory("clone-notice-"), "queue.json");
  if (ran) writeFileSync(queuePath, "{}");
  const said: string[] = [];
  const starts = (setting: CloningSetting = {}) => { sayCloningStopped({ queuePath, cloneOrganisation: setting.cloneOrganisation, say: (line) => { said.push(line); } }); };
  return { queuePath, said, starts };
}

test("a board that has the setting, true or false, says nothing", () => {
  assertSilentWith({ cloneOrganisation: true });
  assertSilentWith({ cloneOrganisation: false });
});
