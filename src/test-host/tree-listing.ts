/**
 * library + rstest globalSetup: THE RUN READS GIT'S LISTS OF THE TREE ONCE, so no unit test file starts `git` because the code it calls asks which files the repository has.
 *
 * Two repositories are read, once each, in the parent process: the run's project checkout (the fixture `test-host.ts` laid) and the directory the run was started in,
 * which is where `trackedFilesUnder` asks. `tree-listing-setup.ts` hands the record to each unit test file; an end-to-end file keeps the real git.
 * The record answers for those two directories only, by their exact path: a repository a test makes, or a `checkout` it names, is asked of git as before.
 * A run started inside a counted run records nothing: what it starts is counted to the test file that started it, and six more `git` for a record would be that file's.
 * It is what the trees held when the run began, so a unit test that changes one of them and asks again is not one: it is an end-to-end test.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { sandboxGitEnvironment } from "../lib/git-env.ts";
import type { ListingRecord } from "../region-paths/recorded-listings.types.ts";
import { RUN_ROOT_ENV } from "./private-tmp.ts";
import { SPAWN_LIMIT_ENV } from "./test-spawn-count-preload.ts";

/** The record's name in the run root, which the run's teardown removes. */
const RECORD_FILE = "tree-listings.json";

/** The listings the product asks for, each by its arguments. */
const LISTINGS = [["ls-files"], ["ls-tree", "origin/main", "--"], ["ls-tree", "HEAD", "--"]] as const;

/** A folder git reads as written: no magic of a pathspec, and no `.` or `..` segment. */
const PLAIN_FOLDER = /^(?:(?!\.{1,2}\/)[A-Za-z0-9_.@-]+\/)+$/;

/** What git did: what it printed, or what it said when it failed. */
type Reading = { out: string } | { failed: string };

/** Each recorded directory's readings, by the arguments joined with a space. */
export type Listings = Record<string, Record<string, Reading>>;

/** rstest's globalSetup entry, after `private-tmp.ts`, which names the run root, and `test-host.ts`, which lays the project checkout. */
export default async function setup(): Promise<void> {
  const runRoot = process.env[RUN_ROOT_ENV];
  if (!runRoot || countedByAnother(process.env[SPAWN_LIMIT_ENV], runRoot)) return;
  const { resolveHomeProject } = await import("../project/project-config.ts");
  writeRecord(runRoot, listingsOf([resolveHomeProject().checkout, process.cwd()]));
}

/** Whether `count`, the spawn limit's variable, names the run root of an outer counted run and not `runRoot`, this run's. */
const countedByAnother = (count: string | undefined, runRoot: string): boolean => count !== undefined && isAbsolute(count) && count !== runRoot;

/**
 * Reads every listing of each of `directories`.
 * @param directories the repositories to read
 */
export function listingsOf(directories: readonly string[]): Listings {
  return Object.fromEntries(directories.map((directory) => [directory, Object.fromEntries(LISTINGS.map((args) => [args.join(" "), readingOf(directory, args)]))]));
}

function readingOf(directory: string, args: readonly string[]): Reading {
  const result = spawnSync("git", args, { cwd: directory, env: sandboxGitEnvironment(), encoding: "utf8", maxBuffer: Number.MAX_SAFE_INTEGER });
  return result.status === 0 ? { out: result.stdout } : { failed: `git ${args.join(" ")} failed in ${directory}: ${result.stderr?.trim()}` };
}

/**
 * Leaves `listings` under `runRoot` for the workers.
 * @param runRoot the run's private directory
 * @param listings what was read
 */
export function writeRecord(runRoot: string, listings: Listings): void {
  writeFileSync(join(runRoot, RECORD_FILE), JSON.stringify(listings));
}

/**
 * The record left under `runRoot` as the product asks it; one that records nothing when there is none.
 * @param runRoot the run's private directory, when the run has one
 */
export function recordIn(runRoot: string | undefined): ListingRecord | undefined {
  return runRoot ? recordFrom(join(runRoot, RECORD_FILE)) : undefined;
}

function recordFrom(path: string): ListingRecord | undefined {
  try {
    return answerFrom(JSON.parse(readFileSync(path, "utf8")) as Listings);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Answers from `listings`. `ls-files -- <folder>/` is the lines of the recorded `ls-files` under that folder; any other pathspec is left to git.
 * @param listings what was read
 */
export function answerFrom(listings: Listings): ListingRecord {
  return (directory, args) => {
    const readings = Object.hasOwn(listings, directory) ? listings[directory] : undefined;
    if (readings === undefined) return undefined;
    return args[0] === "ls-files" && args[1] === "--" ? under(readings["ls-files"], args.slice(2)) : printed(readings[args.join(" ")]);
  };
}

/** The lines of `whole`, the recorded listing, under the one plain folder of `pathspecs`; git quotes a path it cannot print as it is, after a `"`. */
function under(whole: Reading | undefined, pathspecs: readonly string[]): string | undefined {
  const [folder = "", ...more] = pathspecs;
  if (more.length > 0 || !PLAIN_FOLDER.test(folder)) return undefined;
  return printed(whole)?.split("\n").filter((line) => line.replace(/^"/, "").startsWith(folder)).join("\n");
}

function printed(reading: Reading | undefined): string | undefined {
  if (reading === undefined) return undefined;
  if ("failed" in reading) throw new Error(reading.failed);
  return reading.out;
}
