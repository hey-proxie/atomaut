/**
 * The trace publisher's reads of GitHub: each one a conditional GET that sends the ETag it was last given, answered from the validators kept beside the pages.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import { isShaped } from "../../lib/shaped.ts";
import { rows as codeHostRows } from "../../plugins/rows.ts";
import type { BodyReducer, BranchReply, ConditionalReaderInput, HeadReader, KeptAnswer, ReadCounts, Reply, ReplyText, UnvalidatedRead, Validated, ValidatedRead, Validators, ValidatorSave } from "./conditional-github-reads.types.ts";

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
export const GH_MAX_BUFFER = 64 * 1024 * 1024;
export const VALIDATORS_FILE = ".validators.json";
/** A validator unused this long is dropped, so the `since` of every earlier day does not stay in the store for good. */
const VALIDATOR_KEEP_MS = 2 * MS_PER_DAY;
const HTTP_NOT_MODIFIED = 304;
const HTTP_ERROR_FROM = 400;

type Read = ReturnType<typeof conditionalReader>["read"];

/**
 * The head of `main` in `repo`, kept as its sha.
 *
 * @param read the conditional reader the branch is read with
 */
export const headReader = (read: Read): HeadReader => (repository) => String(read(`repos/${repository}/branches/main`, headShaOf));

const headShaOf = (branch: unknown) => present(isShaped<BranchReply>(branch) ? branch.commit : null, "the branch's head commit").sha;

/**
 * GETs that send the ETag they were last given and answer a 304 from the value kept with it. `read` takes the path and `reduce`, which turns a body into the small thing worth keeping (a head's sha, a list page's four fields), so the
 * store is not a copy of GitHub. `readFresh` sends no validator and keeps none, counted with the rest: the list, whose ETag does not hold.
 *
 * @param options the validators kept so far, the GET itself, and the time of the run
 * @param options.held the validators kept so far, by request path
 * @param options.ask the GET itself
 * @param options.now the time of the run, which a validator used by this run is stamped with
 */
export function conditionalReader({ held, ask, now }: ConditionalReaderInput) {
  const reads = { asked: 0, notModified: 0 };
  const tally = (field: keyof ReadCounts) => {
    reads[field] += 1;
  };
  const read = (path: string, reduce: BodyReducer) => readWithKeptValidator({ held, ask, now, tally, path, reduce });
  const readFresh = <Kept>(path: string, reduce: BodyReducer<Kept>) => readUnvalidated({ ask, tally, path, reduce });
  return { read, readFresh, reads };
}

function readWithKeptValidator({ held, ask, now, tally, path, reduce }: ValidatedRead) {
  const kept = held.get(path);
  const reply = ask(path, kept ? kept.etag : null);
  tally("asked");
  if (reply.status === HTTP_NOT_MODIFIED) return answerFromKept({ path, kept, now, tally });
  const value = reduce(reply.body);
  if (reply.etag === null) held.delete(path);
  else held.set(path, { etag: reply.etag, value, used: now });
  return value;
}

function answerFromKept({ path, kept, now, tally }: KeptAnswer) {
  if (!kept) throw new Error(`gh api ${path}: HTTP 304 to a request that carried no validator, so there is no kept answer to return`);
  tally("notModified");
  Object.assign(kept, { used: now });
  return kept.value;
}

function readUnvalidated<Kept>({ ask, tally, path, reduce }: UnvalidatedRead<Kept>): Kept {
  tally("asked");
  return reduce(ask(path, null).body);
}

/**
 * The kept validators. Absent, unreadable or ill-shaped is NONE, on purpose and said on stderr when it was there: a request that carries no validator is an ordinary request, so the worst a bad store does is cost the calls it would have saved.
 *
 * @param out the directory the validators are kept in, beside the pages
 */
export function readValidators(out: string): Validators {
  const path = join(out, VALIDATORS_FILE);
  if (!existsSync(path)) return new Map();
  return parseValidators(path);
}

function parseValidators(path: string): Validators {
  try {
    const held: unknown = JSON.parse(readFileSync(path, "utf8"));
    return new Map(Object.entries(present(held, "the kept validators")).filter((entry): entry is [string, Validated] => isValidated(entry[1])));
  } catch (error) {
    console.error(`publish: ${path} is unreadable (${(error as Error).message}); asking GitHub without validators`);
    return new Map();
  }
}

const isValidated = (one: unknown): one is Validated => isShaped<Validated>(one) && typeof one.etag === "string" && one.value !== undefined && Number.isFinite(one.used);

/**
 * Write the validators beside the pages: a temporary file and a rename, so a run killed mid-write leaves the old store and not half of one. Entries unused for two days are left out.
 *
 * @param options the directory, the validators to keep and the time of the run
 * @param options.out the directory the validators are kept in, beside the pages
 * @param options.held the validators to keep
 * @param options.now the time of the run
 */
export function saveValidators({ out, held, now }: ValidatorSave) {
  const kept = Object.fromEntries([...held].filter(([, one]) => now - one.used < VALIDATOR_KEEP_MS));
  const path = join(out, VALIDATORS_FILE);
  mkdirSync(out, { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(kept));
  renameSync(`${path}.tmp`, path);
}

/**
 * `gh api -i <path>`, with `If-None-Match` when `etag` is given. THE `-H` COMES FIRST on a conditional call because the `gh` ledger keeps the first two words of a command (`api -H`), which is what lets the trace store
 * count the conditional reads apart from the unconditional ones (`api -i`, and the ledger's `script` says `publish.ts`).
 *
 * @param path the request path
 */
export function ghAsk(path: string, etag: string | null): Reply {
  const ran = codeHostRows().conditionalGetOf({ path, etag, maxBuffer: GH_MAX_BUFFER });
  if (ran.error !== undefined) throw new Error(`gh api ${path}: ${ran.error}`);
  return parseReply({ stdout: ran.stdout, stderr: ran.stderr, path, sent: etag });
}

/**
 * What a `gh api -i` reply says: its status, its ETag, its parsed body. The status line is what is read and the exit code is not, because `gh` exits 1 on a 304 (`gh: HTTP 304`) and on a failure alike. A 304 returns the ETag
 * that was sent (`sent`), which is the one still true. A failure THROWS, naming `path` and the last line `gh` said.
 *
 * @param options the reply's text and the request it answers
 * @param options.stdout what `gh` printed: the status line, the headers and the body
 * @param options.stderr what `gh` said on its error stream
 * @param options.path the request path
 * @param options.sent the ETag that was sent, or `null` for a request without one
 */
export function parseReply({ stdout, stderr, path, sent }: ReplyText): Reply {
  const [head, ...rest] = stdout.split(/\r?\n\r?\n/);
  const status = Number(/^HTTP\/\S+\s+(\d{3})/.exec(head)?.[1] ?? NaN);
  if (Number.isNaN(status) || status >= HTTP_ERROR_FROM) throw new Error(`gh api ${path}: ${(stderr || head || "no reply").trim().split("\n").pop()}`);
  if (status === HTTP_NOT_MODIFIED) return { status, etag: sent, body: null };
  return { status, etag: /^etag:\s*(.+?)\s*$/im.exec(head)?.[1] ?? null, body: JSON.parse(rest.join("\n\n")) };
}
