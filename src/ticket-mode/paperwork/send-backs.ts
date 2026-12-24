/**
 * The reviews that asked for changes, by kind, and the heads held back for paperwork (HEY-375): one line of JSON each under the state directory, so `check_in` can count them whether or not a run holds the pull request.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** `at` is when the review was posted, or the head held. `unnamed` is a review with no `Send-back:` line, counted as code. */
export type SendBack = Readonly<{ at: number; url: string; head: string; kind: "code" | "paperwork" | "held"; unnamed?: true }>;

/** The counts of one window. `unnamed` is part of `code`, and `held` is beside the send-backs, not one of them. */
export type SendBackCounts = Readonly<{ code: number; paperwork: number; unnamed: number; held: number }>;

const SEND_BACK_LINE = /^\s*(?:\*\*|__)?Send-back:(?:\*\*|__)?\s*`?(paperwork|code)\b/im;

/** The file the board keeps them in, under `stateDir`. */
export const sendBacksPath = (stateDir: string): string => join(stateDir, "tickets", "send-backs.jsonl");

/** The kind a review's `body` names, `code` when it names none. PURE. */
export function kindOfReview(body: string): Pick<SendBack, "kind" | "unnamed"> {
  const named = SEND_BACK_LINE.exec(body)?.[1].toLowerCase();
  return named === "paperwork" || named === "code" ? { kind: named } : { kind: "code", unnamed: true };
}

/** What makes two records the same event: a review by its `url` and when it was posted (`at`), a head held (the `kind`) by its `head`. PURE. */
export const sendBackKey = ({ kind, url, head, at }: SendBack): string => (kind === "held" ? `held ${url} ${head}` : `review ${url} ${at}`);

/** Every record kept under `stateDir`, a line that cannot be read left out; none when there is no file. Throws when the file is there and cannot be read. */
export function loadSendBacks(stateDir: string): SendBack[] {
  try {
    return readFileSync(sendBacksPath(stateDir), "utf8").split("\n").flatMap(recordOf);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function recordOf(line: string): SendBack[] {
  try {
    const record = JSON.parse(line) as SendBack;
    return typeof record.url === "string" && Number.isFinite(record.at) ? [record] : [];
  } catch {
    return [];
  }
}

/** Keep one `record` under `stateDir`. */
export function appendSendBack(stateDir: string, record: SendBack): void {
  const file = sendBacksPath(stateDir);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`);
}

/** The counts of the `records` after `since`. PURE. */
export function countSendBacks(records: readonly SendBack[], since: number): SendBackCounts {
  const within = records.filter(({ at }) => at > since);
  const of = (kind: SendBack["kind"]): number => within.filter((record) => record.kind === kind).length;
  return { code: of("code"), paperwork: of("paperwork"), unnamed: within.filter(({ unnamed }) => unnamed).length, held: of("held") };
}
