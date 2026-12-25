import type { LabelName, OptionalLabelName, RepositoryRowArguments } from "../index.types.ts";
import type { ParsedJson, RawComment, RawRestRow, RowLabelsEdit, RowLabelsWrite, Unreadable } from "./claim-ops.types.ts";
import type { RestRowRead, RestCommentsRead } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";

/**
 * The arguments that create the label `label` in `repo`, or update it: `--force` makes a second create harmless. The claim hands them to its executor to wait together (`ensureLabelIn` runs the same one by one).
 * @param label the name of the label
 * @param repository the repository the label is made in, as `owner/name`
 */
export function ensureLabelArguments(label: string, repository: string): string[] {
  return ["label", "create", label, "--repo", repository, "--force"];
}

/**
 * A row as REST states it (agent-org#1302: REST, not `gh issue view`, because an exhausted GraphQL pool refused every claim it read): its number, title and the names of its labels, and `state` upper-cased, or absent
 * when REST gave neither `open` nor `closed`. THROWS when `gh` fails; answers `{ unreadable }` for an answer that is not JSON, lacks the number, title or labels, or names a label with no name.
 * A reply the claim cannot read is answered as unreadable, so the claim tells "could not ask" from "asked and got nonsense".
 * @param args the issue to read, and the runner that asks GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the issue's number
 * @param args.run the `gh` runner the claim hands over
 */
export function readRestRow({ repo, number, run }: RepositoryRowArguments): RestRowRead {
  const raw = run(["api", `repos/${repo}/issues/${number}`]);
  const read = jsonParsedFrom(raw);
  if (read === null) return { unreadable: `row-claim: gh's response for issue #${number} was not JSON -- refusing to guess. First 200 chars: ${raw.slice(0, 200)}` };
  const answer = read.parsed as RawRestRow;
  if (typeof answer?.number !== "number" || typeof answer?.title !== "string" || !Array.isArray(answer?.labels)) return { unreadable: `row-claim: gh's response for issue #${number} is missing number/title/labels -- refusing to guess. Got: ${JSON.stringify(read.parsed).slice(0, 300)}` };
  const names = labelNamesOf(answer.labels, number);
  if (!Array.isArray(names)) return names;
  return { row: { number: answer.number, title: answer.title, labels: names, state: answer.state === "open" ? "OPEN" : (answer.state === "closed" ? "CLOSED" : undefined) } };
}

function jsonParsedFrom(raw: string): ParsedJson | null {
  try {
    return { parsed: JSON.parse(raw) };
  } catch {
    return null;
  }
}

function labelNamesOf(labels: unknown[], number: number): string[] | Unreadable {
  const nameless = labels.findIndex((label) => typeof (label as OptionalLabelName)?.name !== "string");
  if (nameless !== -1) return { unreadable: `row-claim: a label on issue #${number} has no name -- refusing to guess. Got: ${JSON.stringify(labels[nameless])}` };
  return labels.map((label) => (label as LabelName).name);
}

/**
 * The bodies of a row's last 100 comments, oldest first (agent-org#1302: REST; `--paginate --slurp` joins the pages into one array of pages, which `--paginate` alone does not). A comment with no body reads as an empty one.
 * THROWS when `gh` fails; answers `{ unreadable }` for an answer that is not JSON or not a list of pages.
 * A reply the claim cannot read is answered as unreadable, so the claim tells "could not ask" from "asked and got nonsense".
 * @param args the row whose comments are read, and the runner that asks GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the issue's number
 * @param args.run the `gh` runner the claim hands over
 */
export function readRestComments({ repo, number, run }: RepositoryRowArguments): RestCommentsRead {
  const raw = run(["api", `repos/${repo}/issues/${number}/comments?per_page=100`, "--paginate", "--slurp"]);
  const read = jsonParsedFrom(raw);
  if (read === null) return { unreadable: `row-claim: gh's comment response for issue #${number} was not JSON -- refusing to guess. First 200 chars: ${raw.slice(0, 200)}` };
  const pages = Array.isArray(read.parsed) && read.parsed.every(Array.isArray) ? read.parsed : null;
  if (pages === null) return { unreadable: `row-claim: gh's response for issue #${number}'s comments was not a list of pages -- refusing to guess. Got: ${JSON.stringify(read.parsed).slice(0, 300)}` };
  return { comments: pages.flat().slice(-100).map((comment: unknown) => {
    const body = (comment as RawComment)?.body;
    return typeof body === "string" ? body : "";
  }) };
}

/**
 * Sets the labels of a row to EXACTLY `labels`, in one `PUT`: a set replacement has no window in which the row carries both `ready` and `in-progress` (#2151), and a failed request leaves the labels untouched. It
 * carries every label the row holds, so the caller computes `labels` from a read taken just before.
 * A refused request throws, since a write that failed is never a write that was done.
 * @param args the row whose labels are set, and the labels it is to carry
 * @param args.repo the repository as `owner/name`
 * @param args.number the issue's number
 * @param args.labels every label the row is to carry afterwards
 * @param args.run the `gh` runner the claim hands over
 */
export function setRowLabels({ repo, number, labels, run }: RowLabelsWrite): void {
  run(["api", "--method", "PUT", `repos/${repo}/issues/${number}/labels`, ...labels.flatMap((label) => ["-f", `labels[]=${label}`])]);
}

/**
 * Takes `remove` off a row of `repo` and puts `add` on, in one `gh issue edit` (which is NOT one write when a label to add does not exist: the caller creates them first). It THROWS when `gh` refuses, since a write that failed is never a write that was done.
 * @param args the row to edit, the labels to take off and put on, and the runner that asks GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the issue's number
 * @param args.remove the labels to take off
 * @param args.add the labels to put on
 * @param args.run the `gh` runner the claim hands over
 */
export function editRowLabels({ repo, number, remove, add, run }: RowLabelsEdit): void {

  run(["issue", "edit", String(number), "--repo", repo, ...remove.flatMap((label) => ["--remove-label", label]), ...add.flatMap((label) => ["--add-label", label])]);
}
