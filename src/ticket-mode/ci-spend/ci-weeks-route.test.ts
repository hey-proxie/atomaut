// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the read route over a ledger file in a temporary directory
/** HEY-26: the weekly totals are read at `GET /api/ci-weeks`, on the request thread. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { passedOn } from "../remote-access/remote-proxy.ts";
import { localRoute } from "../request-thread.ts";
import type { ReadBoard } from "../read-routes.types.ts";
import { ciDaysPath, saveLedger, type DayCi } from "./ledger.ts";
import { totalsOf } from "./weigh.ts";

const NOW = Date.parse("2026-10-29T12:00:00Z");
/** A day holding `weighted` minutes. */
const day = (weighted: number): DayCi => ({ weighted, minutes: weighted, jobs: 1, heads: [`sha-${weighted}`], byOs: totalsOf([]).byOs });

/** The answer of `GET /api/ci-weeks` on the request thread, over the state directory `stateDir`. */
async function answerOf(stateDir: string): Promise<[number, unknown]> {
  const board = { settings: { stateDir }, now: () => NOW, store: { get: () => ({ entries: [] }) }, paths: {}, known: { tickets: new Map() } } as unknown as ReadBoard;
  return (await localRoute(board, "GET", "/api/ci-weeks", { body: {} }))!;
}

/** What `use` makes of a state directory of its own. */
async function inState(use: (stateDir: string) => Promise<void>): Promise<void> {
  const stateDir = mkdtempSync(join(tmpdir(), "ci-weeks-"));
  try {
    await use(stateDir);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
}

test("the weekly totals are shown: both weeks' weighted minutes are answered", () => inState(async (stateDir) => {
  saveLedger(ciDaysPath(stateDir), { since: "2026-10-01", runs: {}, days: { "2026-10-14": day(4000), "2026-10-21": day(3200) } });
  assert.deepEqual(await answerOf(stateDir), [200, {
    before: { from: "2026-10-12", weighted: 4000, pushes: 1, jobs: 1 },
    last: { from: "2026-10-19", weighted: 3200, pushes: 1, jobs: 1 },
    current: { from: "2026-10-26", weighted: 0, pushes: 0, jobs: 0 },
  }]);
}));

test("an unreadable ledger is answered with why", () => inState(async (stateDir) => {
  saveLedger(ciDaysPath(stateDir), { since: "2026-10-01", runs: {}, days: {} });
  writeFileSync(ciDaysPath(stateDir), "not json");
  const [status, view] = await answerOf(stateDir);
  assert.equal(status, 200);
  assert.match((view as { unreadable: string }).unreadable, /ci-days\.json cannot be read/);
}));

test("a board reached over SSH passes the read on to its instance", () => {
  assert.equal(passedOn("GET", "/api/ci-weeks"), true);
});
