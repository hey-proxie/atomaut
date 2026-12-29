/** A board in a process of its own, with no host declaration to read: the process is what this proves. The rest of the replies are in `pool-checks-workers-app.test.ts`. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const url = (path: string) => JSON.stringify(new URL(path, import.meta.url).href);

/** The source of a script that runs the scenario with a reply by the board's own login, and prints whether `review-trust.ts` threw as it loaded and how many reruns the host was asked for. It is run in a process of its own, because modules and the host declaration are cached per process. */
function boardReplyScript(): string {
  return `
    const threw = await import(${url("../../review/review-trust.ts")}).then(() => false, () => true);
    const { answerAfterReplyBy, BOARD } = await import(${url("./pool-checks-reply-fixture.ts")});
    const { reruns } = await answerAfterReplyBy(BOARD);
    process.stdout.write(JSON.stringify({ threw, reruns }));
  `;
}

test("HEY-256: with no readable host declaration the board's own login still counts, and answering the checks does not throw", () => {
  const environment = { ...process.env, ATOMAUT_HOST: join(temporaryDirectory("no-host-"), "absent.json") };
  const printed = execFileSync(process.execPath, ["--input-type=module", "-e", boardReplyScript()], { env: environment, encoding: "utf8" });
  const lastLinePrinted = present(printed.trim().split("\n").at(-1), "the last line printed by the reply script");
  assert.deepEqual(JSON.parse(lastLinePrinted), { threw: true, reruns: 1 });
});
