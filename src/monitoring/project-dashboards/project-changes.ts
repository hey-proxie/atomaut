/**
 * What the projects' folder is to hold, and what that changes. A uid or title goes to the first file that has it: atomaut's own, then one a person copied in, then the repositories in the setting's order and their files by name.
 * @module
 */
import { join } from "node:path";
import { withMarks } from "./annotations.ts";
import { claimName, clashOf, judged, judgedInstalled, titleOf } from "./dashboard-rules.ts";
import type { Changes, Claims, DashboardName, Holdings, Plan, RepositorySlots, Sides, Slot, Taken } from "./project-dashboards.types.ts";

const GONE = "it is gone from the repository";
const UNNAMED = "its repository is not in tickets.monitoring.dashboards";

/**
 * The changes that bring `installed` (the projects' folder `root`, by `owner/name/file`) to what `fetched` holds.
 * @param root the projects' folder
 * @param installed the files in it now
 * @param from what each named repository holds, in the setting's order, and the claims made before them
 * @param from.fetched what each named repository holds
 * @param from.claims the uids and titles already held, which this adds to
 */
export function projectChanges(root: string, installed: ReadonlyMap<string, string>, from: Holdings): Changes {
  const plan: Plan = { claims: from.claims, changes: { writes: [], removals: [], warnings: [], refusals: [] } };
  for (const [repository, held] of from.fetched) takeRepository(plan, { repository, held, slots: slotsOf(root, repository, { held, installed }) });
  const unnamed = [...installed].filter(([path]) => !from.fetched.has(repositoryOf(path)));
  for (const [path, text] of unnamed) plan.changes.removals.push({ path: join(root, path), line: removedLine(repositoryOf(path), text, UNNAMED) });
  return plan.changes;
}

/** The `owner/name` of the installed file at `path`, which is `owner/name/file`. */
function repositoryOf(path: string): string {
  return path.split("/").slice(0, 2).join("/");
}

/** A place under `root` for each file `repository` has, as `held` says, or has `installed`, by name. A repository that cannot be read holds what is installed. */
function slotsOf(root: string, repository: string, { held, installed }: Sides): Slot[] {
  const here = new Map([...installed].filter(([path]) => repositoryOf(path) === repository).map(([path, text]) => [path.slice(repository.length + 1), text]));
  const files = "files" in held ? held.files : new Map([...here].map(([name, text]) => [name, { text }]));
  const names = [...new Set([...files.keys(), ...here.keys()])].toSorted((a, b) => a.localeCompare(b, "en"));
  return names.map((name) => ({ repository, name, path: join(root, repository, name), fetched: files.get(name), installed: here.get(name) }));
}

function takeRepository(plan: Plan, { repository, held, slots }: RepositorySlots): void {
  if ("unreadable" in held) plan.changes.warnings.push(`cannot read grafana/ of ${repository}: ${held.unreadable}; its dashboards are left as they are level=warn`);
  for (const slot of slots) takeSlot(plan, slot);
}

/** Takes into `plan` the fetched file of `slot`, or else keeps the installed one, or else removes it. */
function takeSlot(plan: Plan, slot: Slot): void {
  const { fetched } = slot;
  if (fetched === undefined) return removeSlot(plan, slot, GONE);
  if ("unreadable" in fetched) return keepUnread(plan, slot, fetched.unreadable);
  takeText(plan, slot, fetched.text);
}

/** Warns in `plan` that the file of `slot` could not be read, for `why`, and keeps the installed one. */
function keepUnread(plan: Plan, slot: Slot, why: string): void {
  plan.changes.warnings.push(`cannot read grafana/${slot.name} of ${slot.repository}: ${why}; it is left as it is level=warn`);
  keepInstalled(plan, slot);
}

/** Takes `text`, fetched for `slot`, into `plan`, or refuses it and keeps the installed one. */
function takeText(plan: Plan, slot: Slot, text: string): void {
  const taken = standing(plan.claims, slot, text);
  if (typeof taken === "string") {
    plan.changes.refusals.push(`${slot.repository} grafana/${slot.name} is refused: ${taken}`);
    return keepInstalled(plan, slot);
  }
  claim(plan.claims, slot, taken);
  writeMarked(plan, slot, { text, dashboard: taken });
}

/** Puts into `plan` the write of the text of `taken` into `slot` with the deploy and restart marks, unless that is what is installed.
 * Its arguments are the plan, the slot, and the `text` with the `dashboard` it is known by. */
function writeMarked(plan: Plan, slot: Slot, { text, dashboard }: Taken): void {
  const marked = withMarks(text);
  if (marked !== slot.installed) plan.changes.writes.push({ path: slot.path, text: marked, line: writtenLine(slot, dashboard) });
}

/** What `text`, the file `name` of a slot, is known by when it can be taken beside what `claims` holds, else why it cannot. The `installed` text of the slot is not judged by its size again. */
function standing(claims: Claims, { name, installed }: Slot, text: string): DashboardName | string {
  const judgement = text === installed ? judgedInstalled(text) : judged(name, text);
  if ("refused" in judgement) return judgement.refused;
  return clashOf(claims, judgement) ?? judgement;
}

/** Keeps in `plan` the installed version of `slot`, unless a file that comes before it now has its uid or title. */
function keepInstalled(plan: Plan, slot: Slot): void {
  if (slot.installed === undefined) return;
  const kept = standing(plan.claims, slot, slot.installed);
  if (typeof kept === "string") return removeSlot(plan, slot, kept);
  claim(plan.claims, slot, kept);
  writeMarked(plan, slot, { text: slot.installed, dashboard: kept });
}

function removeSlot(plan: Plan, slot: Slot, why: string): void {
  if (slot.installed !== undefined) plan.changes.removals.push({ path: slot.path, line: removedLine(slot.repository, slot.installed, why) });
}

function claim(claims: Claims, slot: Slot, dashboard: DashboardName): void {
  claimName(claims, dashboard, `${slot.repository}'s grafana/${slot.name}`);
}

function writtenLine(slot: Slot, { title }: DashboardName): string {
  return `${slot.installed === undefined ? "installed" : "replaced"} the dashboard "${title}" of ${slot.repository}`;
}

function removedLine(repository: string, text: string, why: string): string {
  return `removed the dashboard "${titleOf(text)}" of ${repository}: ${why}`;
}
