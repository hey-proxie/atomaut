/**
 * One pass: ask the sources, record their notes, hand their events to the messaging core.
 */

import { recordFailures } from "../../failures/failure-ledger.ts";
import type { FailureEvent } from "../../failures/failure-ledger.types.ts";
import { createMessenger } from "../core.ts";
import { describeError, redact } from "../ledger/ledger.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { Decision, Gathered, Note, RecordNotesInput, Source, SourceContext, TickNeeds, WatchNeeds, WatchResult } from "../watch.types.ts";
import { sourcesFor } from "./sources.ts";

/**
 * One pass: observe, then tell. Everything it touches comes in as an argument, so a test owns the clock, the ledger, the reader and the
 * provider.
 *
 * `readers` is what the incident sources read through (`sources/readers.ts`). Given, they are asked after the label sources; absent, they are
 * NOT asked, which is a caller that has no host to read (a test's), never a production run: `main` always hands them over.
 * @param need what the pass is run with
 * @param need.github the GitHub reader
 * @param need.provider the messaging provider
 * @param need.ledger where the notes and decisions are recorded
 * @param need.now the clock
 * @param need.repo the tracker repository
 * @param need.readers the host readers, if any
 * @param need.summary the declared summary, or null
 * @param need.releaseRepos the repositories whose releases are read
 * @param need.milestonesPath the milestones file, or null
 * @param need.watchReaders the watch readers, if any
 * @param need.log says a line
 * @param need.sources the sources to ask, in order
 * @param need.coreConfig the core's configuration, if any
 * @param need.refusesAskingAnnouncements whether announcements that ask are refused
 * @param need.failureLogPath where refused announcements are logged, or null
 */
export async function runWatch({
  github, provider, ledger, now, repo, readers, summary, releaseRepos = [], milestonesPath = null, watchReaders, log = () => {},
  sources = sourcesFor({ summary, readers, releaseRepos, milestonesPath, watchReaders }), coreConfig, refusesAskingAnnouncements = false, failureLogPath = null,
}: WatchNeeds): Promise<WatchResult> {
  const history = ledger.read();
  const { events, notes, failures, unanswered } = await gather({ github, repo, now: now(), summary, readers: readers ?? {}, history, releaseRepos, milestonesPath, watchReaders }, sources);
  recordNotes({ notes, ledger, history, log });
  const decisions = await tickMessenger({ provider, ledger, now, coreConfig, refusesAskingAnnouncements, failureLogPath, log, events });
  for (const failure of failures) log(failure);
  return { decisions, failures, unanswered };
}

async function tickMessenger({ provider, ledger, now, coreConfig, refusesAskingAnnouncements, failureLogPath, log, events }: TickNeeds): Promise<Decision[]> {
  const onMisuse = (event: FailureEvent) => { if (failureLogPath !== null) recordFailures({ logPath: failureLogPath, events: [event], now: now(), report: log }); };
  const messenger = createMessenger({
    provider, ledger, now, config: coreConfig as Parameters<typeof createMessenger>[0]["config"], refusesAskingAnnouncements, onMisuse,
  });
  const decisions = await messenger.tick(events);
  return decisions;
}

/**
 * A note about one KEY is written to the ledger once per distinct reason, so a malformed options block is named when it appears and not
 * every five minutes until somebody edits the comment. A note with no key is a reading of the moment (a read failed) and is logged each time.
 * @param need what the notes are recorded with
 * @param need.notes the notes of the pass
 * @param need.ledger the ledger the notes are appended to
 * @param need.history the ledger lines read at the start of the pass
 * @param need.log says a line
 */
function recordNotes({ notes, ledger, history, log }: RecordNotesInput) {
  for (const note of notes) {
    if (note.key === undefined) {
      log(note.reason);
    } else if (!isAlreadyNoted(history, note)) {
      ledger.append({ key: note.key, status: "invalid", kind: "source-note", error: note.reason });
      log(`${note.key}: ${note.reason}`);
    }
  }
}

/**
 * Whether this exact note about this key is already on the record, as the ledger writes it: a long path part is redacted there
 * @param history the ledger lines read at the start of the pass
 * @param note the note being checked
 */
function isAlreadyNoted(history: LedgerLine[], note: Note): boolean {
  return history.some((line) => line.status === "invalid" && line.kind === "source-note" && line.key === note.key && line.error === redact(note.reason));
}

/**
 * A source that fails is skipped for the tick and the others run. Its events are not partly emitted: a summary that could read nothing sends nothing.
 * @param context what each source reads from
 * @param sources the sources to ask, in order
 */
async function gather(context: SourceContext, sources: readonly Source[]): Promise<Gathered> {
  const gathered: Gathered = { events: [], notes: [], failures: [], unanswered: [] };
  for (const source of sources) {
    try {
      await observeInto(gathered, source, context);
    } catch (error) {
      gathered.failures.push(`${source.name}: ${describeError(error)}`);
    }
  }
  return gathered;
}

async function observeInto({ events, notes, unanswered }: Gathered, source: Source, context: SourceContext) {
  const observation = await source.observe(context);
  events.push(...observation.events);
  notes.push(...observation.notes);
  unanswered.push(...(observation.unanswered ?? []));
}
