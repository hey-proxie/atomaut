// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: read and edit a tracker comment safely -- the one place, so no edit is improvised again
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { leakRefusalReason } from "./lib/leak-patterns.ts";
import { REPO } from "./project/project-identity.ts";
import type { CommentBodyRead } from "./plugins/contracts/code-host-rows-classes.types.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";

/**
 * The code host's own runner, with the buffer a long comment needs. It is what the code host's operations below are run on.
 * @param args the arguments of one gh call
 */
const defaultRun: RowsRun = (args) => rows().runnerWith({ maxBuffer: 32 * 1024 * 1024 })(args);

/**
 * A body's identity, for compare-and-swap. Short because it is read by people in a refusal message.
 * @param text the comment body to fingerprint
 */
export const digest = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex").slice(0, 12);

function main() {
  refuseUnknownFlags(["--body-file=", "--expect="],
    { entry: import.meta.url, command: "pnpm run tracker:comment" });
  const argv = process.argv.slice(2);
  const [mode, idText] = argv;
  const id = Number(idText);
  if (!mode || !Number.isInteger(id) || id <= 0) return refuse(usage());
  if (mode === "read") return printRead(id);
  if (mode === "edit") return runEdit(id, argv);
  return refuse(usage());
}

function refuse(message: string, exitCode = 2) {
  process.stderr.write(message);
  process.exitCode = exitCode;
}

function printRead(id: number) {
  const body = readComment(id);
  process.stdout.write(body.endsWith("\n") ? body : `${body}\n`);
  process.stderr.write(`\ndigest ${digest(body)}  (pass this back as --expect=)\n`);
}

function runEdit(id: number, argv: string[]) {
  const file = flagValue(argv, "--body-file");
  if (!file) return refuse(`tracker-comment: edit needs --body-file=<f>\n${usage()}`);
  const result = editComment(id, { next: readFileSync(file, "utf8"), expect: flagValue(argv, "--expect") });
  if (!result.written) return refuse(`${result.reason}\n`, 5);
  process.stdout.write(`tracker-comment: comment ${id} updated, ${result.from} -> ${result.to}\n`);
}

function flagValue(argv: string[], name: string) {
  return argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
}

function usage() {
  return "Usage:\n"
    + "  pnpm run tracker:comment read <comment-id>\n"
    + "  pnpm run tracker:comment edit <comment-id> --body-file=<f> --expect=<digest>\n"
    + "\n`read` prints the body and, on stderr, the digest to pass back as --expect. The edit refuses "
    + "unless the comment still matches that digest, so a correction somebody else made in between is "
    + "never silently overwritten.\n";
}

/**
 * Reads a comment. THROWS on a non-zero exit AND on a response that is not a comment -- both, because the
 * status is the reliable signal and the shape is the one that survives a caller who dropped it.
 * The code host writes its error document to stdout and exits non-zero, so a read that keeps only stdout would take the error for a body.
 * @param id the comment's id
 * @param deps the options
 * @param deps.run the runner the code host's reads go through
 */
export function readComment(id: number, { run = defaultRun }: { run?: RowsRun; } = {}): string {
  return bodyOfCommentRead(fetchCommentRead(id, run), id);
}

function fetchCommentRead(id: number, run: RowsRun): CommentBodyRead {
  try {
    return rows().commentBodyOf({ repo: REPO, id, run });
  } catch (cause) {
    throw unreadableCommentError(id, cause);
  }
}

function unreadableCommentError(id: number, cause: unknown) {
  const stdout = (cause as any)?.stdout;
  const detail = typeof stdout === "string" && stdout.length > 0
    ? stdout.slice(0, 300) : (cause as Error).message;
  return new Error(`tracker-comment: could not read comment ${id} -- refusing to treat the failure as a `
    + `body. ${detail}`, { cause });
}

/**
 * Pure: is this answer a COMMENT, or something else that happens to be JSON? THE CODE HOST TELLS WHICH (`commentBodyOf`): GitHub's error documents carry `message` and no `body`, a comment carries `body`
 * -- possibly empty, which is a real state and must not be confused with absent. Returns the body, or throws naming what it found instead.
 * @param read the code host's answer to the read
 * @param id the comment's id, for the message
 */
export function bodyOfCommentRead(read: CommentBodyRead, id: number): string {
  if (read.kind === "body") return read.body;
  if (read.kind === "not-json") {
    throw new Error(`tracker-comment: the response for comment ${id} was not JSON -- refusing to treat it `
      + `as a body. First 200 chars: ${read.head}`);
  }
  throw new Error(`tracker-comment: the response for comment ${id} is not a comment -- it has no \`body\`.`
    + (read.said === null ? ` Got: ${read.got}` : ` GitHub said: ${read.said}`)
    + "\nThis is the shape that became a comment's entire text on #546. Nothing was written.");
}

/**
 * Reads, checks, then writes -- IN THAT ORDER, which is the acceptance. A refusal at any step writes
 * nothing.
 * @param id the comment being edited
 * @param given the edit
 * @param given.next the body to write
 * @param given.expect the digest the caller read, or undefined
 * @param given.run the runner the code host's calls go through
 */
export function editComment(id: number, { next, expect, run = defaultRun }: { next: string; expect: string | undefined; run?: RowsRun; }): { written: true; from: string; to: string; } | { written: false; reason: string; } {
  const current = readComment(id, { run });
  const refusal = editRefusal({ current, expect, next });
  if (refusal) return { written: false, reason: refusal };
  rows().editComment({ repo: REPO, id, body: next, run });
  return { written: true, from: digest(current), to: digest(next) };
}

/**
 * Pure: may this edit proceed? `null` to proceed; a refusal STRING otherwise.
 * Two sessions edit this tracker, so an edit names the digest of the body it replaces and is refused once the comment has moved. A leak is refused on its own, whether or not a digest was passed.
 * @param given the proposed edit
 * @param given.current the comment's body as it is now
 * @param given.expect the digest the caller read, or undefined
 * @param given.next the body proposed to replace it
 */
export function editRefusal({ current, expect, next }: { current: string; expect: string | undefined; next: string; }): string | null {
  const leak = leakRefusalReason(next);
  if (leak) return `tracker-comment: ${leak}`;
  if (expect === undefined) return missingDigestRefusal();
  if (digest(current) !== expect) return staleDigestRefusal(current, expect);
  if (next === current) return unchangedBodyRefusal();
  if (next.trim() === "") return emptyBodyRefusal();
  return null;
}

function missingDigestRefusal() {
  return "tracker-comment: --expect=<digest> is required.\n"
    + "Run `read` first; it prints the digest of what it read. An edit that names no prior state is a "
    + "read-modify-write with the read left out, which is how a concurrent correction gets overwritten.";
}

function staleDigestRefusal(current: string, expect: string) {
  return `tracker-comment: the comment has changed since you read it -- expected ${expect}, found `
    + `${digest(current)}.\nNothing was written. Read it again, re-apply your change to the CURRENT `
    + "text, and re-run. Do not pass the new digest without re-reading: the digest is the check.";
}

function unchangedBodyRefusal() {
  return "tracker-comment: the new body is identical to the current one -- nothing to do.\n"
    + "Refusing rather than writing, so a no-op edit does not appear in the timeline as a change.";
}

function emptyBodyRefusal() {
  return "tracker-comment: the new body is empty.\nRefusing: an empty replacement is what a failed "
    + "transformation looks like, and a comment is not deleted by being emptied.";
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
