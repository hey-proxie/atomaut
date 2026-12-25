// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRow, FakeRowsWorld } from "./code-host-rows.ts";

/** What the claim reads of the world beyond its rows. */
export type FakeClaim = {
  /** A row's REST answer when it is not a row (the words the claim refuses in), and a row's comments' when they are not a list of pages. */
  unreadable: Map<number, string>;
  commentsUnreadable: Map<number, string>;
  /** An edit of a row's labels that exits well and changes nothing. The decline's read-back exists to catch such an edit. */
  dropEdits: boolean;
  /** An edit of a row's labels whose removals land and whose additions do not (#677: the edit is not atomic). */
  dropAdds: boolean;
};

export const emptyClaim = (): FakeClaim => ({ unreadable: new Map(), commentsUnreadable: new Map(), dropEdits: false, dropAdds: false });

/**
 * Whether `repo` names the world's own repository: by name, by `gh`'s own placeholder, or by naming none.
 * @param world the fake world, whose own repository is checked against
 * @param repo the repository a call names, if any
 */
const isHome = (world: FakeRowsWorld, repo: string | undefined): boolean => [undefined, "", "{owner}/{repo}", world.repo].includes(repo);

/**
 * Whether a label exists in the world: created by an operation, or carried by a row.
 * @param world the fake world to look in
 * @param label the label's name
 */
export const labelExists = (world: FakeRowsWorld, label: string): boolean => world.labelsCreated.includes(label) || [...world.rows.values()].some((row) => row.labels.includes(label));

/**
 * The claim's operations on the fake world. `gh` refuses an `issue edit --add-label` of a label that was never created, after the removals in the same edit have landed, which is why a claim creates the labels it is about to add.
 * @param world the fake world the operations act on
 */
export function claimOperations(world: FakeRowsWorld): Pick<CodeHostRows, "ensureLabelArgs" | "readRestRow" | "readRestComments" | "setRowLabels" | "editRowLabels"> {
  return {
    ensureLabelArgs: (label, repository) => ["fake-ensure-label", repository, label],
    readRestRow: ({ repo, number }) => restRead({ world, name: "readRestRow", target: { repo, number }, unreadable: world.claim.unreadable, read: (row) => ({ row: { number, title: row.title, labels: [...row.labels], state: row.state } }) }),
    readRestComments: ({ repo, number }) => restRead({ world, name: "readRestComments", target: { repo, number }, unreadable: world.claim.commentsUnreadable, read: (row) => ({ comments: row.comments.map((comment) => comment.body).slice(-100) }) }),
    setRowLabels: ({ repo, number, labels }) => setRowLabelsIn(world, { repo, number, labels }),
    editRowLabels: ({ repo, number, remove, add }) => editRowLabelsIn(world, { repo, number, remove, add }),
  };
}

function setRowLabelsIn(world: FakeRowsWorld, { repo, number, labels }: Readonly<{ repo: string; number: number; labels: readonly string[] }>): void {
  world.calls.push(`setRowLabels ${repo}#${number}`);
  rowIn(world, repo, number).labels = [...labels];
}

function editRowLabelsIn(world: FakeRowsWorld, { repo, number, remove, add }: Readonly<{ repo: string; number: number; remove: readonly string[]; add: readonly string[] }>): void {
  world.calls.push(`editRowLabels ${repo}#${number}`);
  const row = rowIn(world, repo, number);
  if (world.claim.dropEdits) return;
  row.labels = row.labels.filter((label) => !remove.includes(label));
  if (world.claim.dropAdds) return;
  const missing = add.filter((label) => !labelExists(world, label));
  if (missing.length > 0) throw refusal(`issue edit ${number} --repo ${repo}`, `could not add label: '${missing[0]}' not found`);
  for (const label of add) if (!row.labels.includes(label)) row.labels.push(label);
}

/**
 * `gh`'s refusal, in the shape `execFileSync` threw it: the message, then stderr, which the claim quotes.
 * @param args the arguments of the `gh` call that refused
 * @param stderr what `gh` wrote to stderr
 */
export function refusal(args: string, stderr: string): Error {
  return Object.assign(new Error(`Command failed: gh ${args}\n${stderr}`), { status: 1, stderr, stdout: "" });
}

/**
 * The row `repo#number`, in this repository's world or among the foreign rows; a row that is not there is the 404 `gh` answers.
 * @param world the fake world to look in
 * @param repo the repository the row is in
 * @param number the row's number
 */
function rowIn(world: FakeRowsWorld, repo: string, number: number): FakeRow {
  const row = isHome(world, repo) ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw refusal(`api repos/${repo}/issues/${number}`, "gh: Not Found (HTTP 404)");
  return row;
}

/**
 * One REST read of a row: the call is recorded, a row `unreadable` says why, and any other is read into the answer.
 * @param options the read's parts
 * @param options.world the fake world to read from
 * @param options.name the operation's name, as the call is recorded
 * @param options.target the row's repository and number
 * @param options.target.repo the repository the row is in
 * @param options.target.number the row's number
 * @param options.unreadable the reasons the rows the claim cannot read are given, by number
 * @param options.read turns the row into the operation's answer
 */
function restRead<Answer>({ world, name, target: { repo, number }, unreadable, read }: Readonly<{ world: FakeRowsWorld; name: string; target: { repo: string; number: number }; unreadable: Map<number, string>; read: (row: FakeRow) => Answer }>): Answer | { unreadable: string } {
  world.calls.push(`${name} ${repo}#${number}`);
  const row = rowIn(world, repo, number);
  const why = unreadable.get(number);
  return why === undefined ? read(row) : { unreadable: why };
}
