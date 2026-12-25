import type { MergedDescription, MergedFindings, FindingsSection } from "../../../src/plugins/contracts/code-host.ts";
import { parseReply } from "../calls/conditional-reads.ts";
import { type AsyncGh, GhFailure } from "../gh.ts";
import { pullOf } from "../reviews/reviews.ts";
import type { PullSnapshots } from "./pull-snapshot.ts";

/** The most characters one section's text keeps: a write-up's section is a few paragraphs, and a section past this is cut, with the cut said. */
export const SECTION_CHARS = 20_000;

/** The files a pull request adds to that are not write-ups: its acceptance file, its changesets and the changelog the release writes. */
const NOT_WRITE_UP = /(^|\/)(\.acceptance|\.changeset)\/|(^|\/)CHANGELOG\.md$/;

/** Whether `path` is a markdown file a pull request's findings are read from. PURE. */
const isWriteUp = (path: string): boolean => path.endsWith(".md") && !NOT_WRITE_UP.test(path);

/** The most files of a pull request GitHub lists on one page. */
const FILES_PER_PAGE = 100;

/** The status GitHub refuses a diff with when it is too large to make. */
const NOT_ACCEPTABLE = 406;

/** The most pages of them it lists: it names no more than 3,000 files of a pull request. */
const FILE_PAGES = 30;

/** What `unread` says of the files past GitHub's cap, which it does not list and so cannot be named. */
const PAST_THE_CAP = `any markdown file after the first ${FILES_PER_PAGE * FILE_PAGES} files of the pull request`;

const HEADING = /^(#{1,6})\s+(\S.*)$/;

/**
 * The file a `diff --git a/<path> b/<path>` header names, or null. PURE.
 * @param line one line of a diff, which may be a `diff --git` header
 */
const fileOfHeader = (line: string): string | null => /^diff --git a\/(.+) b\/(.+)$/.exec(line)?.[2] ?? null;

const cut = (text: string): string => (text.length > SECTION_CHARS ? `${text.slice(0, SECTION_CHARS)}\n(cut at ${SECTION_CHARS} characters)` : text);

/** Whether `pull` is a merged pull request with a title and a number. */
const isMerged = (pull: { number: number; title: string; state: string } | undefined): pull is { number: number; title: string; body: string | null; state: string } =>
  pull?.state === "MERGED" && typeof pull.title === "string" && Number.isInteger(pull.number);

/** The number of a pull request and the `owner/name` of its repository. */
type Address = Readonly<{ repository: string; number: number }>;

/** What the reads of one merged pull request are made over: its snapshots, the runner, and the pull requests whose diff GitHub has refused as too large. */
type MergedReads = Readonly<{ snapshots: PullSnapshots; gh: AsyncGh; tooLarge: Set<string> }>;

/** What the pull request's added write-ups hold, and the ones GitHub left out. */
type Sections = Pick<MergedFindings, "sections" | "unread">;

/**
 * The reads of a merged pull request. Make ONE for a code host: it remembers which diffs GitHub refused as too large, a refusal that never changes, so that such a diff is asked for once while the process lives.
 *
 * `readMergedDescription` answers the title, number and body from the snapshot alone, or `null` as `readMergedFindings` does, so a caller that needs only what the pull request declared is never held up by its diff.
 *
 * `readMergedFindings` answers WHAT THE MERGED PULL REQUEST AT `url` FOUND, or `null` for "could not ask": a pull request that cannot be read, and one that has not merged, whose findings are not final. A merged pull request whose diff read is refused
 * REJECTS with `gh`'s error (HEY-408), so a caller can tell a refusal from "not merged yet" and say why. The one exception is a diff GitHub refuses as too large (HEY-409): its sections are read from the list of the pull request's files.
 * `null` is never "it found nothing": a caller that passes findings on must not read a failed read as an empty one.
 * A dependent ticket's planner is given this: the pull request's title and body, which say what it found when there is no write-up, and the markdown sections its diff added. A null or a refusal is a "cannot say" that the caller asks again on.
 * The diff is read conditionally: a merged pull request's diff never changes, so after the first read it costs nothing.
 * @param snapshots the snapshots the pull request is read from
 * @param gh the async reader that asks GitHub for the pull request's diff and files
 */
export function mergedPullReads(snapshots: PullSnapshots, gh: AsyncGh) {
  const reads: MergedReads = { snapshots, gh, tooLarge: new Set() };
  return {
    readMergedDescription: async (url: string): Promise<MergedDescription | null> => (await mergedPullAt(url, snapshots))?.description ?? null,
    readMergedFindings: (url: string): Promise<MergedFindings | null> => findingsAt(url, reads),
  };
}

async function findingsAt(url: string, reads: MergedReads): Promise<MergedFindings | null> {
  const merged = await mergedPullAt(url, reads.snapshots);
  return merged === null ? null : { ...merged.description, ...(await sectionsOf(merged.address, reads)) };
}

/** The address and description of the merged pull request at `url`, read from `snapshots`, or null when it is none, cannot be read or has not merged. */
async function mergedPullAt(url: string, snapshots: PullSnapshots): Promise<{ address: Address; description: MergedDescription } | null> {
  const address = pullOf(url);
  if (address === null) return null;
  const pull = await mergedPull(address, snapshots);
  return pull === null ? null : { address, description: { title: pull.title, number: pull.number, body: pull.body ?? "" } };
}

/** The sections of the pull request at `address`: from its diff, or from its list of files when `reads` find, or remember, that GitHub refuses the diff as too large. */
async function sectionsOf(address: Address, reads: MergedReads): Promise<Sections> {
  const pull = `repos/${address.repository}/pulls/${address.number}`;
  const fromDiff = reads.tooLarge.has(pull) ? null : await sectionsOfDiff(pull, reads);
  return fromDiff ?? sectionsOfFiles(pull, reads.gh);
}

/** The sections of the diff of `pull`, or null when GitHub refuses it as too large, which `reads` then remember. Any other refusal rejects. */
async function sectionsOfDiff(pull: string, reads: MergedReads): Promise<Sections | null> {
  try {
    return { sections: addedSections(await reads.gh(["api", "-H", "Accept: application/vnd.github.v3.diff", pull])) };
  } catch (error) {
    return rememberTooLarge(error, pull, reads.tooLarge);
  }
}

/** Adds `pull` to `tooLarge` and answers null when `error` is GitHub's refusal of a diff as too large, else throws it. */
function rememberTooLarge(error: unknown, pull: string, tooLarge: Set<string>): null {
  if (!isTooLarge(error)) throw error;
  tooLarge.add(pull);
  return null;
}

/** Whether `error` is GitHub's refusal of a diff past its limits of files or lines: a 406 whose errors hold the code `too_large`. Its words are not read, as they differ between the two limits. */
function isTooLarge(error: unknown): boolean {
  const reply = error instanceof GhFailure ? parseReply(error.stdout) : null;
  return reply?.status === NOT_ACCEPTABLE && errorCodesOf(reply.body).includes("too_large");
}

/** The codes of the errors in `body`, the body of GitHub's refusal, none when it is not that JSON. PURE. */
function errorCodesOf(body: string): (string | undefined)[] {
  try {
    return (JSON.parse(body) as { errors?: { code?: string }[] }).errors?.map(({ code }) => code) ?? [];
  } catch (unreadable) {
    void unreadable;
    return [];
  }
}

/** One file of GitHub's list of a pull request's files. GitHub leaves `patch` out of one too large to show, and then counts its changes as 0, the same as an empty file's. */
type PullFile = Readonly<{ filename: string; status: string; patch?: string }>;

/** The sections of the write-ups in the list of files of `pull`, which `gh` reads, as the diff would be from their patches, and the write-ups whose patch GitHub left out. */
async function sectionsOfFiles(pull: string, gh: AsyncGh): Promise<Sections> {
  const { files, complete } = await listedFiles(pull, gh);
  const writeUps = files.filter(({ filename, status }) => status !== "removed" && isWriteUp(filename));
  const diff = writeUps.flatMap(({ filename, patch }) => (patch === undefined ? [] : [`diff --git a/${filename} b/${filename}`, patch])).join("\n");
  const unread = [...writeUps.filter(({ patch }) => patch === undefined).map(({ filename }) => filename), ...(complete ? [] : [PAST_THE_CAP])];
  return { sections: addedSections(diff), ...(unread.length === 0 ? {} : { unread }) };
}

/** Every file GitHub lists of `pull`, read with `gh`, and whether that is all of them. A plain GET a page, which is conditional. A refused page rejects the whole read: part of the list is never answered. */
async function listedFiles(pull: string, gh: AsyncGh): Promise<{ files: PullFile[]; complete: boolean }> {
  const files: PullFile[] = [];
  for (let page = 1; page <= FILE_PAGES; page += 1) {
    if ((await readFilePage({ pull, page, gh }, files)) < FILES_PER_PAGE) return { files, complete: true };
  }
  return { files, complete: false };
}

/** Adds page `page` of the files of `pull` to `files`, read with `gh`, and answers how many it held. */
async function readFilePage({ pull, page, gh }: { pull: string; page: number; gh: AsyncGh }, files: PullFile[]): Promise<number> {
  const listed = JSON.parse(await gh(["api", `${pull}/files?per_page=${FILES_PER_PAGE}&page=${page}`])) as PullFile[];
  files.push(...listed);
  return listed.length;
}

/** The merged pull request `number` of `repository` as `snapshots` hold it, or null when they cannot be read or it has not merged. */
async function mergedPull({ repository, number }: Address, snapshots: PullSnapshots): Promise<{ number: number; title: string; body: string | null } | null> {
  try {
    const pull = (await snapshots.pull(repository, number))?.node as { number: number; title: string; body: string | null; state: string } | undefined;
    return isMerged(pull) ? pull : null;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The sections a diff adds to the markdown files that are write-ups: for each added heading, its text and the added lines under it until the next added heading. Lines the diff only shows
 * as context, and removed lines, are left out, and so is a heading inside a fenced code block. Added text with no added heading above it in its file is not a section, and the pull request's body
 * covers it. PURE.
 * No heading is named in the code, since a write-up's heading is whatever its author chose.
 * @param diff the text of a pull request's diff
 */
export function addedSections(diff: string): FindingsSection[] {
  const reader = new SectionReader();
  for (const line of diff.split("\n")) reader.read(line);
  return reader.finish();
}

/** The read of a diff: the sections it has closed, the file it is in (null when that is no write-up), the section it has open and whether it is inside a fenced code block. */
class SectionReader {
  private readonly sections: FindingsSection[] = [];
  private file: string | null = null;
  private open: { file: string; heading: string; lines: string[] } | null = null;
  private fenced = false;

  /** Reads one `line` of the diff. */
  read(line: string): void {
    const header = fileOfHeader(line);
    if (header !== null) {
      this.startFile(header);
      return;
    }
    if (this.file === null) return;
    this.trackFence(line);
    if (!line.startsWith("+") || line.startsWith("+++")) return;
    this.readAdded(this.file, line.slice(1));
  }

  /** Closes the last section and returns every one the diff added. */
  finish(): FindingsSection[] {
    this.close();
    return this.sections;
  }

  private startFile(header: string): void {
    this.close();
    this.fenced = false;
    this.file = isWriteUp(header) ? header : null;
  }

  /**
   * Moves the fence state for a diff line. A context line is in the new file as well as the old, so it moves the fence state like an added one; a removed line is in neither. A hunk starts with the fence state taken as closed.
   * @param line one line of the diff
   */
  private trackFence(line: string): void {
    if (line.startsWith("@@")) this.fenced = false;
    if (line.startsWith(" ") && line.slice(1).trimStart().startsWith("```")) this.fenced = !this.fenced;
  }

  private readAdded(file: string, added: string): void {
    if (added.trimStart().startsWith("```")) this.fenced = !this.fenced;
    const heading = this.fenced ? null : HEADING.exec(added);
    if (heading === null) {
      this.open?.lines.push(added);
      return;
    }
    this.close();
    this.open = { file, heading: added.trim(), lines: [] };
  }

  private close(): void {
    if (this.open !== null) this.sections.push({ file: this.open.file, heading: this.open.heading, text: cut(this.open.lines.join("\n").trim()) });
    this.open = null;
  }
}
