/**
 * HEY-69: a live seat takes chat while busy. The one exception to "typing into a live turn interleaves with it" is a seat of `LIVE_SEATS` prompted with
 * `live: true`, so each case beside the positive one is a neighbour of it that must still be queued. The real `promptOrQueue` is driven over a recording
 * herdr and a temp queue file.
 *
 * `prompt-session.ts` reads the project's declaration when it is imported: CI names a fixture project in `AGENT_ORG_HOST`, else the primary checkout's is
 * used where this host keeps it.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const HOST_FILE = join(homedir(), "repos", "a11y-witness", ".agent-org", "host.json");
if (!process.env.AGENT_ORG_HOST && existsSync(HOST_FILE)) process.env.AGENT_ORG_HOST = HOST_FILE;
const { EXIT, LIVE_SEATS, STANCE, directRecordPath, promptOrQueue } = await import("./prompt-session.ts");
const { readHandoffs } = await import("./wake/seat-reset.ts");

const scratch = mkdtempSync(join(tmpdir(), "prompt-session-live-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let nextDir = 0;

/** `result` typed nothing and left one order queued for `label`. */
function assertQueued(result: ReturnType<typeof order>, label: string): void {
  assert.equal(result.code, EXIT.QUEUED, label);
  assert.deepEqual(result.prompts, [], `${label}: nothing typed`);
  assert.deepEqual(result.queued.map((entry) => entry.session), [label]);
}

/** One order for `label`, whose seat is `status`, sent with `live`, over a herdr that records each call and refuses `agent prompt` with `refusing`. */
function order(label: string, status: string, { live, refusing }: { live?: boolean; refusing?: string; } = {}) {
  nextDir += 1;
  const path = join(scratch, `run-${nextDir}`, "queue");
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    if (refusing !== undefined && args[3] === "prompt") throw new Error(refusing);
    return "";
  };
  const code = promptOrQueue({ run, label, text: "use the other branch", agents: [{ label, status }], path, stance: STANCE.ORDER, sender: "chairman via Telegram", sleep: () => {}, contextRoot: scratch, live });
  const prompts = calls.filter((args) => args[2] === "agent" && args[3] === "prompt").map((args) => args[5]);
  const direct = existsSync(directRecordPath(path)) ? readFileSync(directRecordPath(path), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  return { code, calls, prompts, queued: existsSync(path) ? readHandoffs(path) : [], direct };
}

test("only the liaison takes chat while busy", () => {
  assert.deepEqual(LIVE_SEATS, ["liaison"]);
  assert.ok(Object.isFrozen(LIVE_SEATS));
});

test("a working liaison with `live` is typed into at once: one `agent prompt`, no /clear, no /compact, nothing queued", () => {
  const result = order("liaison", "working", { live: true });
  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(result.calls.map((args) => args.slice(0, 5)), [["--session", "org", "agent", "prompt", "liaison"]]);
  assert.match(result.prompts[0], /use the other branch/);
  assert.doesNotMatch(result.prompts[0], /\/clear|\/compact/);
  assert.deepEqual(result.queued, []);
  assert.deepEqual(result.direct.map((line) => [line.session, line.cleared, line.live]), [["liaison", false, true]]);
});

test("a working seat that is not a live seat is queued as before, `live` or not; so is a working liaison without `live`", () => {
  for (const [label, live] of [["reviewer", true], ["ceo", true], ["liaison", undefined], ["liaison", false]] as const) assertQueued(order(label, "working", { live }), label);
});

test("a blocked or unknown liaison is queued, `live` or not", () => {
  for (const status of ["blocked", "unknown"]) assertQueued(order("liaison", status, { live: true }), "liaison");
});

test("a live prompt herdr refuses is queued, and no direct delivery is recorded", () => {
  const result = order("liaison", "working", { live: true, refusing: "agent_blocked" });
  assert.equal(result.code, EXIT.QUEUED);
  assert.deepEqual(result.queued.map((entry) => entry.session), ["liaison"]);
  assert.deepEqual(result.direct, []);
});

test("an idle liaison with `live` takes the ordinary idle path, which records no `live` delivery", () => {
  const result = order("liaison", "idle", { live: true });
  assert.equal(result.code, EXIT.OK);
  assert.deepEqual(result.direct.map((line) => [line.session, line.live]), [["liaison", undefined]]);
});
