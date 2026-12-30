/** What a review reads: the pull request and the ticket it closes, live or as recorded, and the files they are written into. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { EvalDependencies } from "./evaluate.types.ts";
import type { ClosedRow, FixtureCommits, RecordedCase, ReviewInputs, Row, WrittenInputs, WrittenPaths } from "./review-inputs.types.ts";
import type { EvalPr } from "./sets.types.ts";

/** Where the recorded pull requests are: `pull-request.md` and `ticket.md`, each opening `# <title>`, `fixture.json` with the two commits, and, where a case is also replayed with one, the `decision.md` the board would write on the ticket. */
export const RECORDED_DIR = fileURLToPath(new URL("../../../evals/review/", import.meta.url));

/** The pull request and its ticket for `pr`, as recorded or as `dependencies` reads them now. */
export const inputsOf = (pr: EvalPr, dependencies: EvalDependencies): ReviewInputs | null => (pr.recorded === undefined ? liveInputs(pr, dependencies) : recordedInputs(pr.recorded, { isDecided: pr.decided }));

/**
 * The pull request `pr` and the row it closes as `dependencies` reads them now, or null when its body names no row.
 * @param pr the pull request to read
 * @param dependencies the reads the pull request and its row are taken with
 */
function liveInputs(pr: EvalPr, dependencies: EvalDependencies): ReviewInputs | null {
  const pull = dependencies.readPullRequest(pr.repo, pr.number);
  const closed = closedRowOf(pull.body, pr.repo);
  return closed === null ? null : { pull, row: dependencies.readRow(closed.repo, closed.number) };
}

/** The pull request and its ticket as the folder `recorded` holds them, with its `decision.md` added to the ticket when `isDecided`. Throws when a file of it cannot be read. */
export function recordedInputs(recorded: string, { isDecided = false }: RecordedCase = {}): ReviewInputs {
  const read = (name: string) => readFileSync(join(RECORDED_DIR, recorded, name), "utf8");
  const { baseRefOid, headRefOid } = JSON.parse(read("fixture.json")) as FixtureCommits;
  const row = titledOf(read("ticket.md"));
  return { pull: { ...titledOf(read("pull-request.md")), baseRefOid, headRefOid }, row: isDecided ? { ...row, body: `${row.body}\n\n${read("decision.md").trim()}` } : row };
}

/** The title and body of a recorded file's `text`: its `# <title>` line, then its body, as {@link writeInputs} writes them back. PURE. */
function titledOf(text: string): Row {
  const [first, ...rest] = text.split("\n");
  return { title: first.replace(/^# /, ""), body: rest.join("\n").trim() };
}

/**
 * The row a pull request closes, as `{repo, number}`: the first `Closes <owner>/<repo>#N` or bare `Closes #N` (the pull request's own repository) in its body, or `null`.
 * `Closes: none` and a body with no closing line are `null`, which the harness reports as `unread`, since a review with no row has no spec to hold the diff to.
 * @param body the pull request's body
 * @param repository the pull request's own repository, which a bare `Closes #N` names
 */
export function closedRowOf(body: string, repository: string): ClosedRow | null {
  const found = /\bcloses?:?\s+(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)/i.exec(body);
  return found === null ? null : { repo: found[1] ?? repository, number: Number(found[2]) };
}

/**
 * The files a review reads, written under `directory`: the pull request, the row and the diff. Returns their paths.
 * @param directory the folder the files are written in
 * @param inputs the pull request, the row it closes and the diff, as the files hold them
 */
export function writeInputs(directory: string, inputs: WrittenInputs): WrittenPaths {
  const { pr, row, diff } = inputs;
  const paths = { pullRequest: join(directory, "pull-request.md"), row: join(directory, "row.md"), diff: join(directory, "diff.patch") };
  writeFileSync(paths.pullRequest, `# ${pr.title}\n\n${pr.body}\n`);
  writeFileSync(paths.row, `# ${row.title}\n\n${row.body}\n`);
  writeFileSync(paths.diff, diff);
  return paths;
}
