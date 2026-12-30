/**
 * The one snapshot, of the transcripts, ledgers and logs, that both sides read.
 */

import { cpSync, existsSync, mkdirSync, readdirSync,statSync } from "node:fs";
import { dirname,join } from "node:path";

import type { Inputs } from "./child-ingest.types.ts";
import type { Live, Snapshot, SnapshotSettings, TranscriptFolder } from "./snapshot.types.ts";

/** One snapshot, into `taken`, of everything both sides read of `live`; `rest` is the part of the inputs that is no file. */
export function snapshot(taken: Snapshot, live: Live, rest: SnapshotSettings): Inputs {
  const cached = (name: string) => take(taken, join(live.cache, name), join(taken.into, "cache", name));
  return {
    root: takeTranscripts(taken, join(live.home, ".claude", "projects"), { name: "projects", since: rest.since }),
    codexRoot: takeTranscripts(taken, join(live.home, ".codex", "sessions"), { name: "sessions", since: rest.since }),
    ghLedgers: takeGhLedgers(taken, live.home), ledgerFile: cached("wake-ledger"), deferralLogs: [cached("wake-deferral-log")],
    promptLogs: ["prompt-session-direct", "prompt-session-handoffs"].map(cached), servedLogs: [cached("served-by-run")], ...rest,
  };
}

/** Copies `from` to `to`, when it is there, and remembers in `moved` where it went. */
function take({ moved }: Snapshot, from: string, to: string): string {
  mkdirSync(dirname(to), { recursive: true });
  moved.push([from, to]);
  if (existsSync(from)) cpSync(from, to, { preserveTimestamps: true });
  return to;
}

function takeTranscripts(taken: Snapshot, from: string, { name, since }: TranscriptFolder): string {
  const to = join(taken.into, name);
  mkdirSync(to, { recursive: true });
  for (const file of filesUnder(from)) if (file.endsWith(".jsonl") && statSync(file).mtimeMs >= since) take(taken, file, join(to, file.slice(from.length + 1)));
  return to;
}

function filesUnder(directory: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, encoding: "utf8" }).map((name) => join(directory, name)).filter((path) => statSync(path).isFile());
}

function takeGhLedgers(taken: Snapshot, home: string): string[] {
  return ["workers/gh", "leads/gh", ".config/gh"].map((directory, account) => {
    const [ledger, rollup] = ["gh-calls.tsv", "gh-calls.tsv.hourly"].map((name) => take(taken, join(home, directory, name), join(taken.into, "gh", String(account), name)));
    return rollup && ledger;
  });
}
