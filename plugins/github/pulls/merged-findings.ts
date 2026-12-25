import type { MergedFindings, FindingsSection } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh } from "../gh.ts";
import { pullOf } from "../reviews/reviews.ts";
import type { PullSnapshots } from "./pull-snapshot.ts";

/** The most characters one section's text keeps: a write-up's section is a few paragraphs, and a section past this is cut, with the cut said. */
export const SECTION_CHARS = 20_000;

/** The files a pull request adds to that are not write-ups: its acceptance file, its changesets and the changelog the release writes. */
const NOT_WRITE_UP = /(^|\/)(\.acceptance|\.changeset)\/|(^|\/)CHANGELOG\.md$/;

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

/**
 * WHAT THE MERGED PULL REQUEST AT `url` FOUND, or `null` for "could not ask": a pull request that cannot be read, and one that has not merged, whose findings are not final. A merged pull request whose diff read is refused
 * REJECTS with `gh`'s error (HEY-408), so a caller can tell a refusal from "not merged yet" and say why.
 * `null` is never "it found nothing": a caller that passes findings on must not read a failed read as an empty one.
 * A dependent ticket's planner is given this: the pull request's title and body, which say what it found when there is no write-up, and the markdown sections its diff added. A null or a refusal is a "cannot say" that the caller asks again on.
 * The diff is read conditionally: a merged pull request's diff never changes, so after the first read it costs nothing.
 * @param url the address of the pull request
 * @param snapshots the snapshots the pull request is read from
 * @param gh the async reader that asks GitHub for the pull request's diff
 */
export async function readMergedFindings(url: string, snapshots: PullSnapshots, gh: AsyncGh): Promise<MergedFindings | null> {
  const address = pullOf(url);
  if (address === null) return null;
  const pull = await mergedPull(address, snapshots);
  if (pull === null) return null;
  return { title: pull.title, number: pull.number, body: pull.body ?? "", sections: addedSections(await gh(["api", "-H", "Accept: application/vnd.github.v3.diff", `repos/${address.repository}/pulls/${address.number}`])) };
}

/** The merged pull request `number` of `repository` as `snapshots` hold it, or null when they cannot be read or it has not merged. */
async function mergedPull({ repository, number }: { repository: string; number: number }, snapshots: PullSnapshots): Promise<{ number: number; title: string; body: string | null } | null> {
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
    this.file = header.endsWith(".md") && !NOT_WRITE_UP.test(header) ? header : null;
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
