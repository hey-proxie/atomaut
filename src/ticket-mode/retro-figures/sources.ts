/** Every source of `retro`, read at once: a source that fails costs only its own part, which the answer names as not read. */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { outcomesPath, readOutcomes } from "../outcomes/outcome-record.ts";
import { loadSendBacks } from "../paperwork/send-backs.ts";
import { SPAN_CHECKS } from "../span-record/checks.ts";
import { loadSpanRecord, spanRecordPath } from "../span-record/file.ts";
import { loadWaitDays, waitDaysPath } from "../wait-days/file.ts";
import { loadRetroRecord } from "./record.ts";
import { readHost } from "./host-reads.ts";
import type { OwnSources, Sources, Window } from "./figures.types.ts";
import type { HostAsk, HostRead, Source } from "./host-reads.types.ts";

/** What stands for a code host that was not read. */
const NO_HOST: HostRead = { pulls: null, removals: [], pullsBeforeRead: false, notRead: [] };

/** The sources of the figures of `ask` for `period`. The repository names are those the board gave the ask. */
export async function readSources(ask: HostAsk, period: Window): Promise<Sources> {
  const notRead: string[] = [];
  const [record, outcomes, sendBacks, waitDays, stalls, host] = await Promise.all([
    part("the record of runs", notRead, () => loadRetroRecord(ask.stateDir)),
    part("the outcome log", notRead, () => readOutcomes(outcomesPath(ask.stateDir))),
    part("send-backs", notRead, () => loadSendBacks(ask.stateDir)),
    part("waits on files", notRead, () => loadWaitDays(waitDaysPath(ask.stateDir))),
    part("stalls", notRead, () => stallsIn(ask.stateDir)),
    part("the code host", notRead, () => readHost(ask, period)),
  ]);
  return withHost({ record, outcomes, sendBacks, waitDays, stalls, repositories: ask.repositories, notRead }, host);
}

/** `own`, the board's own sources, with what the code `host` gave, or nothing where it was not read. PURE. */
function withHost(own: OwnSources, host: HostRead | null): Sources {
  const read = host === null ? NO_HOST : host;
  return { ...own, ...read, notRead: [...own.notRead, ...read.notRead] };
}

/** What `read` gives, or null with a line in `notRead` that `name` was not read. */
async function part<T>(name: string, notRead: string[], read: Source<T>): Promise<T | null> {
  const done = await attemptAsync(async () => read());
  if (done.ok) return done.value;
  notRead.push(`${name}: not read (${messageOf(done.error).split("\n", 1)[0]})`);
  return null;
}

async function stallsIn(stateDirectory: string) {
  const records = await Promise.all(SPAN_CHECKS.map(({ file }) => loadSpanRecord(spanRecordPath(stateDirectory, file))));
  return records.filter((record) => record !== null).flat();
}
