/**
 * The reviews that asked for changes, by kind, and the heads held back for paperwork (HEY-375): one line of JSON each under the state directory, so `check_in` can count them whether or not a run holds the pull request.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { SendBack, SendBackCounts, SendBackReason } from "./send-backs.types.ts";

const SEND_BACK_LINE = /^\s*(?:\*\*|__)?Send-back:(?:\*\*|__)?\s*`?(paperwork|code)\b/im;

const REASON_LINE = /^\s*(?:\*\*|__)?Reason:(?:\*\*|__)?\s*`?([a-z]+)/im;

/** The words a reviewer may give as its reason. */
export const SEND_BACK_REASONS: readonly SendBackReason[] = ["untested", "acceptance", "contract", "paperwork", "other"];

/** The reason a review's `body` gives on the line below its `Send-back:` line, absent when it gives none or a word not on the list. PURE. */
export function reasonOfReview(body: string): Pick<SendBack, "reason"> {
  const sendBack = SEND_BACK_LINE.exec(body);
  const below = sendBack === null ? "" : body.slice(sendBack.index + sendBack[0].length).split("\n").slice(1).find((line) => line.trim() !== "") ?? "";
  const word = REASON_LINE.exec(below)?.[1].toLowerCase();
  const reason = SEND_BACK_REASONS.find((each) => each === word);
  return reason === undefined ? {} : { reason };
}

/** The file the board keeps them in, under `stateDirectory`. */
export const sendBacksPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "send-backs.jsonl");

/** The kind a review's `body` names, `code` when it names none. PURE. */
export function kindOfReview(body: string): Pick<SendBack, "kind" | "unnamed"> {
  const named = SEND_BACK_LINE.exec(body)?.[1].toLowerCase();
  return named === "paperwork" || named === "code" ? { kind: named } : { kind: "code", unnamed: true };
}

/** What makes two records the same event: a review by its `url` and when it was posted (`at`), a head held (the `kind`) by its `head`. PURE. */
export const sendBackKey = ({ kind, url, head, at }: SendBack): string => (kind === "held" ? `held ${url} ${head}` : `review ${url} ${at}`);

/** Every record kept under `stateDirectory`, a line that cannot be read left out; none when there is no file. Throws when the file is there and cannot be read. */
export function loadSendBacks(stateDirectory: string): SendBack[] {
  try {
    return readFileSync(sendBacksPath(stateDirectory), "utf8").split("\n").flatMap(recordOf);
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

/** Keep one `record` under `stateDirectory`. */
export function appendSendBack(stateDirectory: string, record: SendBack): void {
  const file = sendBacksPath(stateDirectory);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(record)}\n`);
}

/** The counts of the `records` after `since`. PURE. */
export function countSendBacks(records: readonly SendBack[], since: number): SendBackCounts {
  const within = records.filter(({ at }) => at > since);
  const of = (kind: SendBack["kind"]): number => within.filter((record) => record.kind === kind).length;
  return { code: of("code"), paperwork: of("paperwork"), unnamed: within.filter(({ unnamed }) => unnamed).length, held: of("held") };
}
