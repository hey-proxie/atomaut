// @ts-check
/**
 * The whole text of held filings (HEY-674), read from the runs' files when asked and never copied: `held-filings.json` keeps a title, and an entry is matched to what its run wrote by the hash in its id.
 */
import { join } from "node:path";

import { loadSignals } from "../../board-signals/store.ts";
import { reposOfEntry } from "../../repo-holds/holds.ts";
import { readAllLeftovers } from "../../sibling-results/file.ts";
import { SAME_REASON_PREFIX } from "../../sibling-results/proposal.ts";
import { questionsOf } from "../../sibling-results/questions.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { findingHash, FOUND_FILE } from "../agent-filing/found.ts";
import { WRITER_REQUEST_FILE, writerRequestId } from "../agent-filing/writer-requests.ts";
import { candidatesOf, descriptionOf } from "../detectors.ts";
import type { RunFiles } from "../gather.types.ts";
import { filesOf } from "../gather/runs.ts";
import { loadMarks } from "../held/marks.ts";
import { FOUND_PREFIX, WRITER_REQUEST_PREFIX } from "../ledger.ts";
import type { AskedText, FindingsBoard, RunAsk, Sources, WholeText } from "./into-ticket.types.ts";

/**
 * What the board's files say of each of `entries`, by its id.
 * @param board the board's state and queue
 * @param entries the held filings asked for
 */
export async function wholeTexts(board: FindingsBoard, entries: readonly AskedText[]): Promise<Map<string, WholeText>> {
  const sources = await sourcesOf(board, entries);
  return new Map(entries.map((entry) => [entry.id, textOf(board, sources, entry)]));
}

/**
 * The files of the runs of `entries`, and the detector items the board's signals have.
 * @param board the board's state
 * @param entries the filings asked for
 */
async function sourcesOf(board: FindingsBoard, entries: readonly AskedText[]): Promise<Sources> {
  const keys = [...new Set(entries.flatMap(({ runKey }) => runKey ?? []))];
  const files = await filesOf(keys.map((key) => ({ key, entry: undefined, dir: ticketDirectory(board, key) })));
  const detected = candidatesOf(loadSignals(board.stateDir));
  const shared = await sharedReasonsOf(board, entries);
  return { runs: new Map(files.map((file) => [file.run.key, file])), detected: new Map(detected.map((each) => [each.id, each])), shared };
}

/** What each shared reason of the board in `stateDir` says, by its id, read only when one of `entries` is one. */
async function sharedReasonsOf({ stateDir }: FindingsBoard, entries: readonly AskedText[]): Promise<ReadonlyMap<string, string>> {
  if (entries.every(({ id }) => !id.startsWith(SAME_REASON_PREFIX))) return new Map();
  const { files } = await readAllLeftovers(stateDir);
  return new Map(questionsOf(files, loadMarks(stateDir)).map(({ id, description }) => [id, description]));
}

function textOf(board: FindingsBoard, { runs, detected, shared }: Sources, { id, runKey, severity = undefined }: AskedText): WholeText {
  const recorded = severity ?? null;
  const reason = shared.get(id);
  if (reason !== undefined) return { text: reason, severity: recorded, repository: null };
  if (id.startsWith(SAME_REASON_PREFIX)) return missing("its places are no longer asked about", recorded, null);
  if (runKey !== null) return ofRun({ id, runKey, file: runs.get(runKey) as RunFiles, severity: recorded, queued: queuedRepository(board, runKey) });
  const candidate = detected.get(id);
  if (candidate === undefined) return missing("the board's signals no longer have this item", recorded, null);
  return { text: descriptionOf(candidate), severity: recorded, repository: candidate.repository };
}

/** The repositories of the queue's entry of `runKey` on `board`, or null. */
function queuedRepository(board: FindingsBoard, runKey: string): string | null {
  const entry = board.queue?.().entries.find(({ ticket }) => ticket.key === runKey);
  return entry === undefined ? null : reposOfEntry(entry).join(", ") || null;
}

const ofRun = (ask: RunAsk): WholeText => (ask.id.startsWith(WRITER_REQUEST_PREFIX) ? ofRequest(ask) : ofFinding(ask));

function ofRequest({ id, runKey, file, severity, queued }: RunAsk): WholeText {
  const request = file.requested.requests.find((each) => writerRequestId(runKey, each) === id);
  if (request === undefined) return missing(whyNot(file, WRITER_REQUEST_FILE, file.requested.skipped), severity, queued);
  return { text: request, severity, repository: queued };
}

function ofFinding({ id, runKey, file, severity, queued }: RunAsk): WholeText {
  const found = file.found.findings.findLast(({ title }) => `${FOUND_PREFIX}${runKey}:${findingHash(title)}` === id);
  if (found === undefined) return missing(whyNot(file, FOUND_FILE, file.found.skipped), severity, queued);
  return { text: found.description, severity: found.severity ?? severity, repository: found.repository ?? queued };
}

const missing = (textMissing: string, severity: WholeText["severity"], repository: string | null): WholeText => ({ text: null, textMissing, severity, repository });

/**
 * Why a run's file does not give a text: what reading it said, or that it no longer holds it.
 * @param file the run's files
 * @param file.run the run, for its folder
 * @param name the file's name
 * @param skipped what reading it said
 */
function whyNot({ run }: RunFiles, name: string, skipped: readonly string[]): string {
  const said = skipped.length === 0 ? "" : ` (${skipped.join("; ")})`;
  return `${join(run.dir, name)} is gone or no longer holds it${said}`;
}
