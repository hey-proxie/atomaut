/** Test support: what `gate-snapshot-read.test.ts` and its end-to-end file both use. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { GATE_VALIDATORS_DIR } from "./gate-snapshot-read-program.ts";

export const REPO = "a11ign/agent-org";
export const NOW = Date.parse("2026-10-15T20:10:00Z");

/** A state directory the gate wrote: the open list (read whole 4 min 12 s before NOW) and the kept open rows (read 30 s before NOW). */
export const gateState = () => {
  const state = temporaryDirectory("gate-snapshot-read-state-");
  writeFileSync(join(state, "open-prs-memory.json"), JSON.stringify({ version: 1, repos: { [REPO]: { readAtMs: NOW - 252_000, prs: [{ number: 1520, title: "Manager reads", headRefOid: "abc" }, { number: 1514, title: "Guard the item-list" }] } } }));
  mkdirSync(join(state, GATE_VALIDATORS_DIR));
  writeFileSync(join(state, GATE_VALIDATORS_DIR, "kept-reads.json"), JSON.stringify({ [REPO]: { rows: { signature: "s", readAt: NOW - 30_000, rows: [{ number: 1517, title: "A manager re-reads" }] } } }));
  return state;
};
