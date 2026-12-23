/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import { HOUR, byName, deps } from "./fake-machine-fixture.ts";
import { diagnose } from "./diagnose.ts";
import assert from "node:assert/strict";
import { longWaits } from "../../ticket-mode/board-view/long-waits.ts";

// A11-298: a queued run that has waited more than two hours on the same ticket is listed, with what it waits on and whether that ticket can move.
const longWait = (key: string, on: string, { moves, kind = "files" }: { moves: boolean; kind?: "blocker" | "files" }) => ({ key, on, kind, since: Date.UTC(2026, 9, 25, 13, 0, 0), holder: { moves, words: `${on} is ${moves ? "In progress" : "Blocked"}, so it ${moves ? "can" : "cannot"} move by itself` } });

test("A11-298: doctor lists each wait of more than two hours as a warning, with what it waits on and whether that ticket can move", async () => {
  const at = Date.UTC(2026, 9, 25, 13, 0, 0) + 31 * HOUR;
  const checks = byName(await diagnose(deps({ now: () => at, longWaits: () => [longWait("A11-229", "A11-232", { moves: false }), longWait("A11-254", "A11-300", { moves: true, kind: "blocker" })] })));
  const [files, blocker] = [checks["long wait A11-229"], checks["long wait A11-254"]];
  assert.deepEqual([files.ok, files.warning, blocker.ok, blocker.warning], [true, true, true, true], "a wait is not a failure");
  assert.deepEqual([files.detail, blocker.detail], [
    "A11-229 has waited 31 h 0 min on A11-232's files: A11-232 is Blocked, so it cannot move by itself.",
    "A11-254 has waited 31 h 0 min on A11-300, which blocks it: A11-300 is In progress, so it can move by itself.",
  ]);
  assert.match(files.fix ?? "", /^A11-232 cannot move by itself: finish it, or remove the run holding the files$/);
  assert.match(blocker.fix ?? "", /^it ends when A11-300 is done; if it should not block, remove the blocker relation in the tracker$/);
});

test("A11-298: doctor says nothing of waits when none is long, or the queue cannot be read", async () => {
  const longWaitRows = async (over: Parameters<typeof deps>[0]) => Object.keys(byName(await diagnose(deps(over)))).filter((name) => name.startsWith("long wait"));
  assert.deepEqual([await longWaitRows(undefined), await longWaitRows({ longWaits: () => null })], [[], []]);
});

test("HEY-33: doctor lists the run that has waited 3 hours on an open pull request's files, and not the one that has waited 40 minutes on a blocker", async () => {
  const at = Date.UTC(2026, 11, 16, 15, 0, 0);
  const url = "https://github.com/a11ign/announcement-emulator/pull/18";
  const files = ["announcement-emulator:package.json"];
  const run = (key: string, over: Record<string, unknown>) => ({ ticket: { key }, phase: "queued", ...over });
  const holder = run("A11-232", { review: [{ url, repo: "announcement-emulator" }], pullFiles: { [url]: ["package.json"] }, paths: files });
  const onFiles = run("A11-229", { paths: files, waitSince: { on: "A11-232", since: at - 3 * HOUR } });
  const blocked = run("A11-254", { ticket: { key: "A11-254", blockedBy: [{ key: "A11-300" }] }, waitSince: { on: "A11-300", since: at - 40 * 60_000 } });
  const entries = [holder, onFiles, blocked];
  const checks = byName(await diagnose(deps({ now: () => at, longWaits: () => longWaits(entries, at) })));
  assert.deepEqual(Object.keys(checks).filter((name) => name.startsWith("long wait")), ["long wait A11-229"]);
  assert.match(checks["long wait A11-229"].detail, /^A11-229 has waited 3 h 0 min on A11-232's files: /);
});

test("HEY-33: doctor shows the board's day record of queued waits, and nothing of it when it is given none to read", async () => {
  const at = Date.UTC(2026, 11, 16, 15, 0, 0);
  const record = { since: "2026-12-16", days: { "2026-12-16": { waits: {} } } };
  const names = async (over: Parameters<typeof deps>[0]) => Object.keys(byName(await diagnose(deps({ now: () => at, ...over })))).filter((name) => name.startsWith("queued waits"));
  assert.deepEqual(await names({ waitDays: () => ({ kind: "read", record }) }), ["queued waits 2026-12-16", "queued waits week"]);
  assert.deepEqual(await names(undefined), []);
});
