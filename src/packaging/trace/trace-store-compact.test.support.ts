/** Test support: the events and the scratch store that `trace-store-compact.test.ts` and its end-to-end file share. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { TraceEvent } from "../../trace/store.ts";

export const event = (id: string, extra: Record<string, unknown> = {}, kind = "turn") => ({ id, kind, source: "transcript", at: 1, session: "s", row: null, pr: null, repo: null, ...extra }) as unknown as TraceEvent;
export const line = (storedEvent: TraceEvent) => `${JSON.stringify(storedEvent)}\n`;
export const write = (path: string, events: TraceEvent[]) => writeFileSync(path, events.map(line).join(""));

/** A scratch store path, its directory holding nothing else, so a leftover temp file or backup shows. */
export const scratch = () => {
  const directory = temporaryDirectory("trace-store-compact-");
  return { dir: directory, store: join(directory, "events.ndjson") };
};

export const DIRTY = [event("x", { n: 1 }), event("y", { n: 1 }, "wake"), event("x", { n: 2 }), event("z", { n: 1 }, "gh_call"), event("y", { n: 2 }, "wake"), event("x", { n: 3 })];
