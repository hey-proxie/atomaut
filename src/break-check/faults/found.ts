/** What there is to try in a checkout, and what each copy of it needs, read before any copy, share or test is asked for. A string is why it cannot be done. */
import { access, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { packageDirectoriesOf } from "../copies/copies.ts";
import { gitIn } from "../git.ts";
import type { Fault } from "../index.types.ts";
import type { BreakCheckDependencies, Changed, Found } from "../index/command.types.ts";
import type { Refused } from "../index/copies.types.ts";
import type { Listed, Listing } from "../index/fault-making.types.ts";
import { isOwnForm } from "../options.ts";
import { sourceHashOf } from "../source-hash.ts";
import { chosenOf } from "./chosen-faults.ts";
import type { Chosen } from "./chosen-faults.types.ts";
import { changedPathsOf, listFaults, mergeBaseOf, otherSourcesOf } from "./listing.ts";
import { mostFaultsOf } from "./most-faults.ts";
import { checkoutFacts, ownFaultsOf } from "./own-faults.ts";

const SELECTOR = "scripts/tests-reaching.ts";
const ROOT_PACKAGES = "node_modules";

/** The faults of `checkout`, the worker's own or the change's, and what tries them; `dependencies` says where break-check was started. */
export async function foundOf(dependencies: BreakCheckDependencies, checkout: Changed): Promise<Found | string> {
  const { root, options } = checkout;
  const chosen = await chosenFaults(dependencies.cwd, checkout);
  if (typeof chosen === "string") return chosen;
  const { faults, choice } = chosen;
  const links = await linkedPaths(dependencies, root, options.links);
  if (typeof links === "string") return links;
  const found = { ...(await unselected(dependencies.cwd, checkout, { faults: await stamped(root, faults), links })), choice };
  if (faults.length === 0 || options.command !== null) return { ...found, selector: null, changed: [] };
  const selected = await withSelector(dependencies.cwd, found);
  return typeof selected === "string" ? selected : { ...selected, changed: await changedBy(checkout) };
}

/** The faults that a run tries of the checkout at `root`, changed since `since`, as its `options` ask: chosen before a selector is asked for them, or why there are none to choose from. `cwd` is where break-check was started. */
async function chosenFaults(cwd: string, { root, since, options }: Changed): Promise<Chosen | string> {
  const most = await mostFaultsOf(root);
  if (typeof most === "string") return most;
  const listed = options.faultsFile === null ? await listFaults(root, since) : await ownFaults(cwd, root, options.faultsFile);
  return typeof listed === "string" ? listed : chosenOf(listed.faults, { most, changedLines: listed.changedLines });
}

/** The files the change in the checkout at `root` adds or changes since `since`, which its selector's tests are ordered by. With the worker's own faults, which `options` name and which ask for no merge base, it is looked for here, and where there is none no file counts as changed. */
async function changedBy({ root, since, options }: Changed): Promise<string[]> {
  if (options.faultsFile === null) return changedPathsOf(root, since);
  const base = await attemptAsync(() => mergeBaseOf(root, options.base));
  return base.ok ? changedPathsOf(root, base.value) : [];
}

/** What `checkout` has to try, before a selector is asked for: its `faults`, and the `links` each copy gets, as started in `cwd`. */
async function unselected(cwd: string, checkout: Changed, { faults, links }: Listed): Promise<Omit<Found, "selector" | "changed">> {
  const { root, options } = checkout;
  return {
    root, options, faults,
    folder: await folderOf(cwd, options.command),
    linked: { packages: isOwnForm(options) ? await packageDirectoriesOf(root) : [ROOT_PACKAGES], paths: links },
    leftOut: options.faultsFile === null ? null : insideOf(root, resolve(cwd, options.faultsFile)),
    notes: await otherSourceNotes(checkout),
  };
}

/** `faults` of the checkout at `root`, each with the hash of the text it was placed in. */
async function stamped(root: string, faults: readonly Fault[]): Promise<Fault[]> {
  const files = [...new Set(faults.map(({ file }) => file))];
  const hashes = new Map(await Promise.all(files.map(async (file) => [file, sourceHashOf(await readFile(join(root, file), "utf8"))] as const)));
  return faults.map((fault) => ({ ...fault, sourceHash: hashes.get(fault.file) }));
}

async function ownFaults(cwd: string, root: string, file: string): Promise<Listing | string> {
  const read = await attemptAsync(() => readFile(resolve(cwd, file), "utf8"));
  if (!read.ok) return `the faults file ${file} cannot be read`;
  const faults = await ownFaultsOf(read.value, checkoutFacts(root));
  return typeof faults === "string" ? faults : { faults, changedLines: null };
}

/** `path` from `root`, or null when it is not inside it. */
function insideOf(root: string, path: string): string | null {
  const from = relative(root, path);
  return from === "" || from === ".." || from.startsWith(`..${sep}`) ? null : from;
}

/** The folder a given `command` runs in: the one of the checkout that `cwd`, where break-check was started, is. */
async function folderOf(cwd: string, command: readonly string[] | null): Promise<string> {
  if (command === null) return "";
  const prefix = await gitIn(cwd, ["rev-parse", "--show-prefix"]);
  return prefix.trim().replace(/\/$/, "");
}

/** The paths `--link` named in `links`, from `root`: each inside the checkout and ignored by git, and only where `canSandbox` says a sandbox keeps a fault from writing through the link. `cwd` is what they are relative to. */
async function linkedPaths({ cwd, canSandbox }: BreakCheckDependencies, root: string, links: readonly string[]): Promise<string[] | string> {
  if (links.length === 0) return [];
  if (!(await canSandbox())) return "--link needs a bubblewrap sandbox: without one, a fault could write through the link into the checkout";
  const checked = await Promise.all(links.map((link) => linkedPath(root, cwd, link)));
  const wrong = checked.filter((each) => typeof each !== "string");
  return wrong.length > 0 ? wrong.map(({ why }) => why).join("\n") : (checked as string[]);
}

/** The path of `link`, relative to `cwd`, from `root`, or why it cannot be linked. */
async function linkedPath(root: string, cwd: string, link: string): Promise<string | Refused> {
  const path = insideOf(root, resolve(cwd, link));
  if (path === null) return { why: `--link ${link} is not inside the checkout` };
  const ignored = await attemptAsync(() => gitIn(root, ["check-ignore", "--quiet", "--", path]));
  return ignored.ok ? path : { why: `--link ${link} is not a path git ignores` };
}

/** With a command and no faults file, the changed sources of the checkout at `root` no fault is made from; `since` and `options` say which changed and what was asked. */
async function otherSourceNotes({ root, since, options }: Changed): Promise<string[]> {
  if (options.command === null || options.faultsFile !== null) return [];
  const other = await otherSourcesOf(root, since);
  return other.length === 0 ? [] : [`No fault is made from these changed sources, only from TypeScript: ${other.join(", ")}. Give faults for them with --faults.`];
}

/** `found` with the selector of the checkout or the one that was named, from `cwd`. */
async function withSelector(cwd: string, found: Omit<Found, "selector" | "changed">): Promise<Omit<Found, "changed"> | string> {
  const { root, options } = found;
  const selector = options.selector === null ? resolve(root, SELECTOR) : resolve(cwd, options.selector);
  const isThere = await attemptAsync(() => access(selector));
  return isThere.ok ? { ...found, selector } : `${selector} is missing: this repository does not say which tests reach a file. Give the test command: atomaut break-check -- <test command>`;
}
