// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code hosts here are in-memory stand-ins whose `gateRun` records the call; no gh is started
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { readRequiredContexts } from "../causes/pr-checks.ts";
import { ghWithin } from "./read-memo-and-exit.ts";

afterEach(() => forgetActivation());

function hostThatRuns(answer: string, asked: string[]) {
  const host = createFakeCodeHost();
  host.rows!.gateRun = (options) => (commandArguments, repository = "-") => {
    asked.push(`${answer}:${options.timeoutMs}:${options.capture}:${commandArguments.join(" ")}:${repository}`);
    return answer;
  };
  return host;
}

test("a call is made through the code host that is there when it is made, and the runner is made once per host with the bound and the capture it was built with", () => {
  const asked: string[] = [];
  const run = ghWithin(1_000, { stdio: "pipe", log: () => undefined });
  substituteCodeHost(hostThatRuns("one", asked));
  assert.equal(run(["pr", "list"], "o/r"), "one");
  assert.equal(run(["issue", "list"]), "one");
  substituteCodeHost(hostThatRuns("two", asked));
  assert.equal(run(["pr", "list"]), "two", "CONTROL: a runner kept from the first host would answer one");
  assert.deepEqual(asked, ["one:1000:true:pr list:o/r", "one:1000:true:issue list:-", "two:1000:true:pr list:-"]);
});

test("a code host that serves no row mode refuses the read by name, and the readers that fail open say so", () => {
  substituteCodeHost({ ...createFakeCodeHost(), rows: undefined });
  assert.throws(() => ghWithin(1_000)(["pr", "list"]), /row mode needs a code host that implements rows: .+ does not/);
  const required = readRequiredContexts(() => "");
  assert.equal(required.contexts, null);
  assert.match(required.diagnosis!, /^the code host could not be asked \(row mode needs a code host that implements rows: .+ does not\)\.$/, "the required checks are unknown, said with the reason, so the caller fails open and tells why");
});
