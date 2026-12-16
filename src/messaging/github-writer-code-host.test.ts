// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- no case calls herdr or GitHub
/**
 * HEY-129: a process that writes to the tracker finds its code host in the checkout's host file when `$AGENT_ORG_HOST` names none. `plugins/row-mode.ts`
 * registers that reader, and the listener and the watch loaded it only through the row-mode modules the early delivery no longer imports.
 *
 * This file imports nothing else, so that only `github-writer.ts` can have registered it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { coreRowsHelpers } from "../plugins/code-host-slot.ts";
import "./github-writer.ts";

test("loading the tracker writer registers what row mode reads of the checkout", () => {
  assert.doesNotThrow(() => coreRowsHelpers().labels);
});
