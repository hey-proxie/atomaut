#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: herdr-upkeep:rows -- write doctor's herdr plugin row for the Mac's recorded plugin state, before and after upkeep, into a directory, on any host, from a stand-in
/**
 * `atomaut herdr-upkeep:rows <dir>`: write doctor's herdr plugin row for the Mac's recorded plugin state, before and after upkeep, into `<dir>`, from a stand-in, on any host and without changing it (HEY-29).
 *
 * A11-287's After-merge check asked for the laptop's doctor row, and no run is on the laptop. This starts a stand-in herdr (`herdr-upkeep-fixture.ts`) from what was recorded of the Mac (one `devswha/herdr-web-ui`
 * entry installed with no `--ref`, at commit 57d1f327, with v0.4.18 the newest release), reads doctor's REAL row (`herdrPluginRows`), runs the REAL `herdrUpkeep` once, and reads the row again. It writes:
 *
 *   herdr-plugin-row-before.txt    the row as `atomaut doctor` prints it, with the plugin behind
 *   herdr-plugin-row-after.txt     the same after upkeep
 *   herdr-upkeep-run.txt           what upkeep said and failed at, the calls it made of the stand-in, and the plugin ids `plugins.json` then lists
 *
 * It prints the three paths, one per line, in that order. Exit 0 when the before row warns, the after row is plainly ok and upkeep reported no failure; exit 1 otherwise, with all three written and the
 * reason on stderr; exit 2 for a refused argument or a directory that cannot be written.
 *
 * NOTHING ON THE HOST IS READ OR CHANGED: the stand-in is all in memory, no program is run and no request is sent, and the only writes are the three files in `<dir>`. A stubbed run shows wording and order only:
 * not real herdr, not a real macOS `plugins.json`, and not a real release lookup.
 */
import { mkdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { directoryOf, replaceFile, sayCannotWrite } from "../shell-command/directory-command.ts";
import { herdrPluginRows } from "../doctor/rows/herdr-rows.ts";
import { report } from "../doctor/report.ts";
import type { Check } from "../doctor/rows/check-row.types.ts";
import { afterRun, OLD_ID, REPO, webUi, world } from "./herdr-upkeep-fixture.ts";
import type { Start } from "./herdr-upkeep-fixture.types.ts";
import type { ListedPlugin, MainOptions, Reading, World } from "./herdr-upkeep-rows.types.ts";
import type { HerdrStatusFile } from "../herdr/herdr-status.types.ts";

const OK = 0;
const NOT_AS_EXPECTED = 1;
const REFUSED = 2;
const COMMAND = "herdr-upkeep:rows";
const USAGE = `usage: atomaut ${COMMAND} <dir>`;
/** The commit the Mac's plugin was at. Only these 8 characters were recorded, and doctor prints no more. */
const MAC_COMMIT = "57d1f327".padEnd(40, "0");
/** The web UI's releases up to the newest one when the Mac was recorded. */
const RELEASES = Array.from({ length: 10 }, (_, index) => `v0.4.${9 + index}`);
const NEWEST = RELEASES.at(-1)!;
/** When the stand-in's last update ran. No row prints it. */
const LAST_CHECKED = "2026-10-24T09:50:00.000Z";

/** The Mac as it was recorded: the web UI installed with no `--ref`, and the newest release its last update saw. An install adds the renamed entry, as herdr has since v0.4.16. */
const macStart = (): Start => ({
  plugins: [webUi(OLD_ID, null, { commit: MAC_COMMIT })],
  rename: true,
  remote: RELEASES.map((tag) => `${"a".repeat(40)}\trefs/tags/${tag}`).join("\n"),
  last: { kind: "status", status: { checkedAt: LAST_CHECKED, herdr: { newest: "0.9.5" }, plugins: [{ repo: REPO, newest: NEWEST }] } },
});

/**
 * Writes the three files into the directory `argv` names, and prints their paths.
 * @param argv the one directory to write into
 * @param options the places the output goes and the state a test lays over the Mac's recorded state
 * @param options.out where the paths, the usage line and what did not hold are said (the console by default)
 * @param options.start what a test lays over the Mac's recorded state
 * @returns the exit code
 */
export function main(argv: string[], { out = console, start = {} }: MainOptions = {}): number {
  const directory = directoryOf(argv);
  return directory === null ? refuse(out) : writeAndJudge(directory, runStandIn({ ...macStart(), ...start }), out);
}

/** Says the usage line through `out`. @returns the exit code of a refusal */
function refuse(out: Pick<Console, "error">): number {
  out.error(USAGE);
  return REFUSED;
}

/**
 * Writes what `reading` holds into `dir` and says the paths through `out`.
 * @param directory where the files go
 * @param reading what the run read
 * @param out where the paths and what did not hold are said
 * @returns the exit code
 */
function writeAndJudge(directory: string, reading: Reading, out: Pick<Console, "log" | "error">): number {
  const paths = writtenOrRefused(directory, reading, out);
  if (paths === null) return REFUSED;
  for (const path of paths) out.log(path);
  const wrong = shortfall(reading);
  if (wrong === null) return OK;
  out.error(`${COMMAND}: ${wrong}`);
  return NOT_AS_EXPECTED;
}

/**
 * The absolute paths of the files written into `dir` (made when absent), or null after saying through `out` why a file system error stopped it.
 * @param directory where the files go
 * @param reading what the run read
 * @param out where the reason is said
 */
function writtenOrRefused(directory: string, reading: Reading, out: Pick<Console, "error">): string[] | null {
  try {
    return writeInto(resolve(directory), reading);
  } catch (error) {
    return sayCannotWrite(error, { command: COMMAND, dir: directory }, out);
  }
}

/** Makes `target` when absent and writes the files of `reading` into it. @returns their paths, in order */
function writeInto(target: string, reading: Reading): string[] {
  mkdirSync(target, { recursive: true });
  return filesOf(reading).map(([file, text]) => {
    const path = join(target, file);
    replaceFile(path, `${text}\n`);
    return path;
  });
}

/** Each file's name and text for `reading`, in the order the paths are printed. */
const filesOf = (reading: Reading) => [
  ["herdr-plugin-row-before.txt", report(reading.before)],
  ["herdr-plugin-row-after.txt", report(reading.after)],
  ["herdr-upkeep-run.txt", runText(reading)],
] as const;

/** What the `upkeep` of this reading said and failed at, the calls it made of the stand-in `stand`, and what `plugins.json` lists afterwards. */
const runText = ({ upkeep, stand }: Reading): string =>
  [...upkeep.said, ...upkeep.failed.map((line) => `failed: ${line}`), "", ...stand.calls, `plugins.json lists: ${listedIds(stand).join(", ")}`].join("\n");

/** The ids `plugins.json` lists on the stand-in, read through its `deps`. */
const listedIds = ({ deps }: World): string[] => (JSON.parse(deps.pluginsJson() ?? "[]") as ListedPlugin[]).map((plugin) => plugin.plugin_id);

/** What did not hold of the run, or null: the row `before` warns, `upkeep` reports no failure, and the row `after` is at the newest release with one copy. */
function shortfall({ before, after, upkeep }: Reading): string | null {
  if (onlyOk(before)?.warning !== true) return "the row before upkeep is not a warning";
  if (upkeep.failed.length > 0) return "upkeep reported a failure";
  const ended = onlyOk(after);
  return ended === undefined || ended.warning === true ? "the row after upkeep is not ok" : null;
}

/** The one row of `rows` when it is ok, or undefined. */
const onlyOk = (rows: readonly Check[]): Check | undefined => (rows.length === 1 && rows[0].ok ? rows[0] : undefined);

/** Reads the row, runs upkeep once and reads the row again, on a stand-in herdr that starts from `start`. */
function runStandIn(start: Start): Reading {
  const stand = world(start);
  const before = rowsOf(stand, stand.deps.lastStatus());
  const upkeep = stand.run();
  return { before, upkeep, after: rowsOf(stand, afterRun(stand)), stand };
}

/** Doctor's herdr plugin rows over what the stand-in's `deps` read now, with `status` as the last update's record. */
const rowsOf = ({ deps }: World, status: HerdrStatusFile): Check[] => herdrPluginRows({ herdrPlugins: deps.pluginsJson, exists: deps.exists, realpath: deps.realpath }, status);

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = main(process.argv.slice(2));
}
