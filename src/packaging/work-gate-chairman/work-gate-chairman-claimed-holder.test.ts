import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readChairmanPriorityOfOffer } from "../../work-gate/tick.ts";
import { CHAIRMAN_PRIORITY_LABEL as LABEL } from "../../work-gate/vocabulary.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { SilencedBody } from "./work-gate-chairman-claimed-holder.types.ts";

const REGION = ["packages/guards/src/shared.ts"];
const row = (number: number, labels: string[]) => ({
  number, title: `row ${number}`, labels: labels.map((name) => ({ name })),
  body: `## Region\n\n\`\`\`\n${REGION.join("\n")}\n\`\`\`\n\n## Acceptance\n\nA command.\n\n## Open-check\n\nA check.\n`,
});
const candidate = row(20, ["ready", LABEL]);
const holder = (labels: string[] = []) => row(40, ["in-progress", "session:worker-40", ...labels]);
afterEach(() => forgetActivation());
const CHAIRMAN = "DanBeckDev";

function withStderrSilenced(body: SilencedBody) {
  const restore = silenceStderr();
  try {
    body();
  } finally { restore(); }
}

function silenceStderr() {
  const quiet = process.stderr.write; process.stderr.write = (() => true) as typeof quiet;
  return () => { process.stderr.write = quiet; };
}

test("an unreadable history of the claimed holder fails closed, and a Ready row also carrying in-progress is read once", () => {
  withStderrSilenced(() => {
    const read = readChairmanPriorityOfOffer([candidate], [holder([LABEL])], (arguments_) => { if (arguments_[1].includes("/40/")) throw new Error("rate limited"); return `${CHAIRMAN}\n`; });
    assert.deepEqual(read.unread, [40]);
    assert.deepEqual([...read.chairmanRows], [20]);
    let calls = 0;
    readChairmanPriorityOfOffer([candidate], [{ ...candidate, labels: [...candidate.labels, { name: "in-progress" }] }], () => { calls += 1; return `${CHAIRMAN}\n`; });
    assert.equal(calls, 1);
  });
});
