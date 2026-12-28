/**
 * What the projects' folder is to hold, and what that changes. A uid or title goes to the first file that has it: atomaut's own, then one a person copied in, then the repositories in the setting's order and their files by name, then the files named on their own, in their order.
 * @module
 */
import { join } from "node:path";

import { withMarks } from "./annotations.ts";
import { claimName, clashOf, judged, judgedInstalled, titleOf } from "./dashboard-rules.ts";
import type { Changes, Claims, DashboardName, Holdings, ListedFile, Plan, RepositorySlots, Sides, Slot, Taken } from "./project-dashboards.types.ts";

const GONE = "it is gone from the repository";
const UNNAMED = "neither tickets.monitoring.dashboards nor tickets.monitoring.dashboardFiles names it now";

/**
 * The changes that bring `installed` (the projects' folder `root`, by `owner/name/file`) to what `from` holds.
 * @param root the projects' folder
 * @param installed the files in it now
 * @param from what each named repository and file holds, and the claims made before them
 * @param from.fetched what each named repository holds
 * @param from.listed each file named on its own
 * @param from.claims the uids and titles already held, which this adds to
 */
export function projectChanges(root: string, installed: ReadonlyMap<string, string>, from: Holdings): Changes {
  const plan: Plan = { claims: from.claims, changes: { writes: [], removals: [], warnings: [], refusals: [], troubles: [] } };
  for (const [repository, held] of from.fetched) takeRepository(plan, { repository, held, slots: slotsOf(root, repository, { held, installed }) });
  const listed = from.listed.map((file) => listedSlot(root, installed, file));
  for (const slot of listed) takeSlot(plan, slot);
  const taken = new Set(listed.map((slot) => slot.path));
  const unnamed = [...installed].filter(([path]) => !from.fetched.has(repositoryOf(path)) && !taken.has(join(root, path)));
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
  return names.map((name) => ({ repository, name, file: `grafana/${name}`, path: join(root, repository, name), fetched: files.get(name), installed: here.get(name) }));
}

/** The place under `root` of the file of `repository` at `path`, named on its own, with what was `fetched` of it and what is `installed` there. */
function listedSlot(root: string, installed: ReadonlyMap<string, string>, { repository, path, fetched }: ListedFile): Slot {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return { repository, name, file: path, path: join(root, repository, name), fetched, installed: installed.get(`${repository}/${name}`) };
}

function takeRepository(plan: Plan, { repository, held, slots }: RepositorySlots): void {
  if ("unreadable" in held) plan.changes.warnings.push(`cannot read grafana/ of ${repository}: ${held.unreadable}; its dashboards are left as they are level=warn`);
  for (const slot of slots) takeSlot(plan, slot);
  if ("unreadable" in held) noteUnlisted(plan, { repository, slots }, held.unreadable);
}

/** Notes in `plan` that the folder of `repository` could not be listed, for `why`: a copy stays when one of its `slots` is not removed. */
function noteUnlisted(plan: Plan, { repository, slots }: Pick<RepositorySlots, "repository" | "slots">, why: string): void {
  const removed = new Set(plan.changes.removals.map(({ path }) => path));
  plan.changes.troubles.push({ repository, file: "grafana/", reason: `it cannot be read: ${why}`, installed: slots.some(({ path }) => !removed.has(path)) });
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
  plan.changes.warnings.push(`cannot read ${slot.file} of ${slot.repository}: ${why}; it is left as it is level=warn`);
  keepTroubled(plan, slot, `it cannot be read: ${why}`);
}

/** Takes `text`, fetched for `slot`, into `plan`, or refuses it and keeps the installed one. */
function takeText(plan: Plan, slot: Slot, text: string): void {
  const taken = standing(plan.claims, slot, text);
  if (typeof taken === "string") {
    plan.changes.refusals.push(`${slot.repository} ${slot.file} is refused: ${taken}`);
    return keepTroubled(plan, slot, taken);
  }
  claim(plan.claims, slot, taken);
  writeMarked(plan, slot, { text, dashboard: taken });
}

/** Keeps the installed version of `slot`, when it can stand, and notes in `plan` the `reason` the file's own could not be taken. */
function keepTroubled(plan: Plan, slot: Slot, reason: string): void {
  const isKept = keepInstalled(plan, slot);
  plan.changes.troubles.push({ repository: slot.repository, file: slot.file, reason, installed: isKept });
}

/** Puts into `plan` the write of `text` into `slot` with the deploy and restart marks, unless that is what is installed; its line names `dashboard`. */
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

/** Keeps in `plan` the installed version of `slot`, giving it the marks it lacks, unless a file that comes before it now has its uid or title. It answers whether one is kept. */
function keepInstalled(plan: Plan, slot: Slot): boolean {
  if (slot.installed === undefined) return false;
  const kept = standing(plan.claims, slot, slot.installed);
  if (typeof kept === "string") {
    removeSlot(plan, slot, kept);
    return false;
  }
  claim(plan.claims, slot, kept);
  writeMarked(plan, slot, { text: slot.installed, dashboard: kept });
  return true;
}

function removeSlot(plan: Plan, slot: Slot, why: string): void {
  if (slot.installed !== undefined) plan.changes.removals.push({ path: slot.path, line: removedLine(slot.repository, slot.installed, why) });
}

function claim(claims: Claims, slot: Slot, dashboard: DashboardName): void {
  claimName(claims, dashboard, `${slot.repository}'s ${slot.file}`);
}

function writtenLine(slot: Slot, { title }: DashboardName): string {
  return `${slot.installed === undefined ? "installed" : "replaced"} the dashboard "${title}" of ${slot.repository}`;
}

function removedLine(repository: string, text: string, why: string): string {
  return `removed the dashboard "${titleOf(text)}" of ${repository}: ${why}`;
}
