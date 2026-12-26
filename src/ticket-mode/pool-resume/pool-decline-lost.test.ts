// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git, the tracker and the clock are injected fakes; nothing is spawned
/** HEY-426: a decline's explanation that is refused and sent again is info; one that is never delivered is one error. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { paneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { runPlace } from "../pool/pool-state.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { herdrName } from "../pool/pool.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { TELL_WINDOW_MS } from "./pool-decline.ts";

const KEY = "NBF-1";
const BLOCKED = `{"error":{"code":"agent_blocked","message":"agent w1:p1 is blocked"},"id":"cli:agent:prompt"}`;

/** NBF-1 running on a safety prompt, with a herdr that refuses every prompt while `refusing.on`. */
async function declinedRun() {
  const clock = { now: 100 };
  const refusing = { on: true };
  const made = poolFixture({ keys: [KEY], now: () => clock.now });
  await made.pool.tick();
  made.status.set(herdrName(KEY), "blocked");
  made.herdr.screens.set("w1:p1", paneFixture("safety-rm-2-1-348"));
  const herdr = async (arguments_: string[]): Promise<string> => {
    if (refusing.on && arguments_.includes("prompt")) throw Object.assign(new Error("herdr exited 1"), { stderr: `${BLOCKED}\n` });
    return made.herdr.run(arguments_);
  };
  const pool = made.restart({ herdrAsync: herdr });
  const pass = async (): Promise<string[]> => {
    const said = await boardLogOf(() => pool.tick());
    return said.join("").split("\n").filter((line) => /safety prompt/.test(line));
  };
  const idle = () => {
    made.status.set(herdrName(KEY), "working");
    made.herdr.screens.set("w1:p1", "");
  };
  return { ...made, clock, refusing, pass, idle };
}

const errorsIn = (lines: string[]) => lines.filter((line) => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line).level === "error");

test("HEY-426: a decline refused as blocked and then delivered logs no error", async () => {
  const made = await declinedRun();
  const first = await made.pass();
  assert.match(first.join("\n"), /not yet told its safety prompt was declined .*level=info/);
  made.idle();
  made.refusing.on = false;
  const second = await made.pass();
  made.clock.now += TELL_WINDOW_MS;
  const third = await made.pass();
  assert.deepEqual(errorsIn([...first, ...second, ...third]), []);
  assert.equal(made.entry(KEY).declined?.told, true);
});

for (const [name, status] of [["at work", "working"], ["at a dialog", "blocked"]] as const) {
  test(`HEY-426: a decline never delivered to a run ${name} is one error, said once`, async () => {
    const made = await declinedRun();
    await made.pass();
    if (status === "working") made.idle();
    else made.herdr.screens.set("w1:p1", "Something nobody can classify");
    assert.deepEqual(errorsIn(await made.pass()), []);
    made.clock.now += TELL_WINDOW_MS;
    const errors = errorsIn(await made.pass());
    assert.equal(errors.length, 1, errors.join("\n"));
    assert.match(errors[0]!, /NBF-1: its agent was never told .*level=error/);
    assert.deepEqual(errorsIn(await made.pass()), []);
  });
}

test("HEY-426: a run that ended with its outcome logs no lost decline", async () => {
  const made = await declinedRun();
  await made.pass();
  const context = newPoolContext(made.store, made.deps({}));
  const { dir: directory } = runPlace(context, made.entry(KEY));
  writeFileSync(join(directory, OUTCOME_FILE), JSON.stringify({ kind: "checked", reason: "read it" }));
  made.status.set(herdrName(KEY), "done");
  made.clock.now += TELL_WINDOW_MS;
  const settling = await made.pass();
  const after = await made.pass();
  assert.deepEqual(errorsIn([...settling, ...after]), []);
  assert.notEqual(made.entry(KEY).phase, "running");
});

test("HEY-426: an untold decline that a decline of another command replaces is one error", async () => {
  const made = await declinedRun();
  await made.pass();
  const first = made.entry(KEY).declined?.command;
  made.herdr.screens.set("w1:p1", paneFixture("safety-rm-2-1-348").replaceAll("rm ", "rm -f "));
  const errors = errorsIn(await made.pass());
  assert.notEqual(made.entry(KEY).declined?.command, first);
  assert.equal(errors.length, 1, errors.join("\n"));
});
