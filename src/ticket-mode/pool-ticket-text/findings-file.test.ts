import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { saveFindings } from "./findings-file.ts";

const URL = "https://github.com/a11ign/announcement-emulator/pull/89";

/** The findings file's text for `found`. */
function saved(found: Partial<MergedFindings>): string {
  const { settings } = poolFixture({ keys: ["NBF-1"] });
  const whole = { title: "t", number: 89, body: "b", sections: [], ...found };
  return readFileSync(saveFindings({ ctx: { settings } as PoolContext, key: "NBF-1", blocker: "A-1", url: URL, found: whole }), "utf8");
}

test("HEY-409: the unread files are listed before the sections, and no section is not said to be none added", () => {
  const text = saved({ unread: ["results/rule.md"] });
  assert.match(text, /## Markdown files that could not be read\n\nGitHub left out the text of these files\. They may hold findings: read them in the repository\.\n\n- results\/rule\.md\n\n## The sections it added\n\n\(no section could be read\)\n$/);
  assert.doesNotMatch(text, /it added no markdown section/);
});

test("HEY-409: with every file read, the text says nothing of unread files", () => {
  const text = saved({});
  assert.match(text, /## The pull request's body\n\nb\n\n## The sections it added\n\n\(it added no markdown section\)\n$/);
});
