/**
 * The rows and pull requests a cause key names.
 */
import type { Subject, SubjectNumbers } from "./cause-key.types.ts";

/** Causes whose key ends in a bare number, and what that number is. A cause not listed is NOT guessed at: its subject is unknown, not absent. */
const BARE_NUMBER_IS = new Map([
  ["ready-row-unclaimed", "row"], ["row-call-count-signal", "row"], ["row-off-board", "row"], ["pr-green-unarmed", "pr"], ["pr-codeowner-review-missing", "pr"],
]);

/**
 * The rows or pull requests a cause key names when it names SEVERAL, as a comma list (`row-call-count-signal/3125,3404`): `subjectOf` keeps `row: null` for it,
 * because the first of the list is a guess, and an event the key names twice was about both. `{}` for a key that names one subject or none.
 * @param key the ledger key, `<group>/<cause>/<subject...>`
 */
export function subjectsOf(key: string): SubjectNumbers {
  const parts = key.split("/");
  const cause = parts[1] ?? "";
  const subject = parts.slice(2).join("/").split("@deferred:", 1)[0];
  const meaning = BARE_NUMBER_IS.get(cause);
  if (!meaning || !/^\d+(,\d+)+$/.test(subject)) return {};
  const numbers = subject.split(",").map(Number);
  return meaning === "row" ? { rows: numbers } : { prs: numbers };
}

/**
 * The row and pull request a cause key names. `worker-3490/pr-review-blocked/pr-agent-org#165/...` is atomaut pull request 165; `pr-3406` is pull request 3406 of
 * the primary repository; `row-3390` is a row. `repo` is the keyed repository's name, or `null` for the primary.
 * A comma list such as `7,9` is not read as one number, because attributing it to the first would be a guess.
 * @param key the ledger key, `<group>/<cause>/<subject...>`
 */
export function subjectOf(key: string): Subject {
  const parts = key.split("/");
  const cause = parts[1] ?? "";
  const subject = parts.slice(2).join("/").split("@deferred:", 1)[0];
  const row = /(?:^|\/)row-(\d+)/.exec(subject);
  if (row) return { row: Number(row[1]), pr: null, repo: null };
  const pr = /(?:^|\/)pr-(?:([\w.-]+)#)?(\d+)/.exec(subject);
  if (pr) return { row: null, pr: Number(pr[2]), repo: pr[1] ?? null };
  const awaiting = /^(\d+):[A-Z_]+/.exec(subject);
  if (awaiting) return { row: null, pr: Number(awaiting[1]), repo: null };
  return bareNumberSubjectOf(subject, cause);
}

function bareNumberSubjectOf(subject: string, cause: string): Subject {
  const bare = /^(\d+)$/.exec(subject);
  const meaning = BARE_NUMBER_IS.get(cause);
  if (bare && meaning === "row") return { row: Number(bare[1]), pr: null, repo: null };
  if (bare && meaning === "pr") return { row: null, pr: Number(bare[1]), repo: null };
  return { row: null, pr: null, repo: null };
}
