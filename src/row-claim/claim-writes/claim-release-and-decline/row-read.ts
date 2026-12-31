/**
 * Reads a row's labels and state from its tracker, and refuses to guess when it cannot.
 */

import { PluginActivationRefusalError } from "../../../plugins/activation/code-host-slot.ts";
import type { CodeHostRows } from "../../../plugins/contracts/code-host-rows.types.ts";
import { rows } from "../../../plugins/rows.ts";
import { homeProjectDeclaration } from "../../../project/project-config.ts";
import { REPO } from "../../../project/project-identity.ts";
import { ghSaid } from "../../claim-record-reading.ts";
import type { GhFailure } from "../../claim-record-reading.types.ts";
import { claimGh } from "../../claim-runners-and-vocabulary.ts";
import type { IssueClaim, Tracker } from "../../claim-runners-and-vocabulary.types.ts";
import type { TrackerDeclaration } from "../../index.types.ts";
import type { LabelsWhere, MissingRowCause, RowWhere } from "./row-read.types.ts";

/**
 * Reads an issue's current labels from the real board, through the code host, so it is testable without a network call or a real repo.
 * It refuses to guess: a failed read, or an answer of a shape it does not recognise, throws, because an empty label list would read every failure as unclaimed. It reads REST rather than GraphQL, since an exhausted GraphQL pool refused every claim it read and REST is another pool.
 * A code host that serves no rows is refused by name, rather than reported as a failed read. The `state` field is optional: an absent or unrecognised value is read as not verified closed, so every mock without it behaves as before.
 * @param issueNumber the row's number
 * @param deps the tracker and the project declaration to read it with
 * @param deps.repo the tracker the row lives in, the first one by default
 * @param deps.declaration the project's declaration
 *
 * The `in-progress` label is the record: applied to the issue itself and timestamped by GitHub's timeline. The Project Status field is only a view, so it is not read here.
 */
export function fetchLabels(issueNumber: number, { repo: repository = REPO, declaration }: LabelsWhere = {}): IssueClaim {
  const read = readRow(issueNumber, { repo: repository, declaration });
  if ("unreadable" in read) throw new Error(read.unreadable);
  return read.row;
}

function readRow(issueNumber: number, { repo, declaration }: RowWhere): ReturnType<CodeHostRows["readRestRow"]> {
  try {
    return rows().readRestRow({ repo, number: issueNumber, run: claimGh });
  } catch (error) {
    if (error instanceof PluginActivationRefusalError) throw error;
    throw new Error(`row-claim: could not read issue #${issueNumber} from ${repo} -- refusing to guess `
      + `whether it is claimed${ghSaid(error)}. ${(error as Error).message}${missingRowHint(issueNumber, { repo, cause: error }, declaration)}`, { cause: error });
  }
}

/**
 * A 404 on the row read usually means the row is in another tracker, which is what a row of another tracker reads as when its number is given to the first. GitHub also answers 404 for a repository this token cannot see, so the refusal stays `claim-refused` and names both readings.
 * The hint is named on a second line, so the ledger's first line is unchanged; an unreadable declaration names no tracker rather than guessing one.
 * @param issueNumber the row's number, the one the read answered 404 for
 * @param asked the read that failed
 * @param asked.repo the tracker the row was asked for
 * @param asked.cause the error a failed `gh` call threw
 * @param declaration the trackers the project declares, read from the checkout when absent
 * @param declaration.tracker the trackers the project declares
 * @returns "\n…", or "" when the read was not a 404 or no other tracker is declared
 */
export function missingRowHint(issueNumber: number, { repo, cause }: MissingRowCause, declaration?: TrackerDeclaration): string {
  const stderr = String((cause as GhFailure)?.stderr ?? "");
  if (!/\bHTTP 404\b/.test(`${stderr}\n${(cause as Error)?.message ?? ""}`)) return "";
  const known = declaration ?? readableHomeDeclaration();
  if (known === undefined) return "";
  const others = known.tracker.filter((tracker) => tracker.repo !== repo).map((tracker) => trackerSpelling(tracker));
  const elsewhere = others.length === 0 ? "no other tracker is declared" : `the other declared trackers are ${others.join(", ")}`;
  return `\n#${issueNumber} does not exist in ${repo}, or this token cannot see it; ${elsewhere}. If the row is in one of them, claim it with that tracker's \`--tracker=\` key.`;
}

/**
 * A declared tracker as a caller spells it: its repository, and the `--tracker=` key that names it.
 * @param tracker the declared tracker
 */
export function trackerSpelling(tracker: Tracker): string {
  return tracker.key === "" ? `\`${tracker.repo}\` (the empty key, \`--tracker=\`)` : `\`${tracker.repo}\` (\`--tracker=${tracker.key}\`)`;
}

/** The declaration of this checkout, or `undefined` when it cannot be read: the refusal then names nothing, which is the honest answer. */
export function readableHomeDeclaration(): TrackerDeclaration | undefined {
  try {
    return homeProjectDeclaration();
  } catch {
    return undefined;
  }
}
