/** A stand-in `fleet` script and the files that steer it (HEY-558). */
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { FileAt, StandInFleet, Stub } from "./sync.e2e.types.ts";

export const BOXES = ["a11y-worker-9", "a11y-worker-10"];

const scriptIn = (directory: string): string => `#!/bin/sh
cd "${directory}" || exit 1
echo "$*" >> calls
[ -f older ] && { echo "usage: fleet capture|job|lease|status ..." >&2; exit 2; }
while [ -f hang ]; do sleep 0.05; done
case "$*" in
  *--stop*) [ -f break-stop ] && { echo "control plane unreachable" >&2; exit 2; } ;;
  "trial told"*) [ -f break-told ] && { echo "control plane unreachable" >&2; exit 2; }; exit 0 ;;
esac
cat answer.json
`;

const leasesWhen = ({ isFree }: StandInFleet): string => JSON.stringify({
  at: "2026-12-28T14:00:00Z", queue: [],
  leases: isFree ? [] : BOXES.map((box) => ({ holder: `fleet-jobs:${box}`, kind: "capture", label: "NBF-8", boxes: [box] })),
  boxes: BOXES.map((box) => ({ box, out: null, trial: null })),
});

const answerWith = (asks: readonly object[], unread: string | null): string => `> banner\n${JSON.stringify({ ticket: "NBF-1", waiting: true, free: [], asks, unread })}\n`;

/** A `fleet` that records its arguments, and answers `trial wait` from a file unless a file says it is broken. It lives in a directory that is not on `PATH`. */
export function stubClient(): Stub {
  const directory = temporaryDirectory("fleet-trial-stub-");
  const at = (name: string) => join(directory, name);
  writeFileSync(at("fleet"), scriptIn(directory));
  chmodSync(at("fleet"), 0o755);
  writeFileSync(at("answer.json"), answerWith([], null));
  return { script: at("fleet"), ...steeringOf(at) };
}

function steeringOf(at: FileAt): Omit<Stub, "script"> {
  const fleet: StandInFleet = { isFree: false };
  return {
    calls: () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []),
    asks: (asks) => writeFileSync(at("answer.json"), answerWith(asks, null)),
    unread: (why) => writeFileSync(at("answer.json"), answerWith([], why)),
    set: (name) => writeFileSync(at(name), ""),
    clear: (name) => rmSync(at(name), { force: true }),
    freeBoxes: () => { fleet.isFree = true; },
    leases: () => leasesWhen(fleet),
  };
}
