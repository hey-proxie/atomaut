// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- writes a file under a temporary ticket folder; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { MergedFindings } from "../../plugins/contracts/code-host.types.ts";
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
