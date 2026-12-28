/** What a run of host tests must not leave behind (HEY-474): a unit, a compose project's container or volume, or an error line in the journal. */
import { execFileSync } from "node:child_process";

import type { ListedUnit, Listings } from "./leftovers.types.ts";

const OWN_NAME = /heytest|hosttest/i;
const OWN_PROJECT = /^atomaut-monitoring-(replay|memory|idle)-/;
/** `SD_MESSAGE_UNIT_FAILED`. */
const UNIT_FAILED = "d9b373ed55a64feb8242e02dbe79a49c";
/** `err`: it and every priority below it is an error. */
const ERROR_PRIORITY = 3;

/**
 * Each thing left behind, none for a clean host.
 * @param listings what the host holds
 * @param listings.units the user manager's units
 * @param listings.dockerObjects each container and volume with its compose project
 * @param listings.journal the user journal's lines
 */
export function findLeftovers({ units, dockerObjects, journal }: Listings): string[] {
  return [
    ...units.filter(isLeftUnit).map(({ unit, active }) => `unit left ${active}: ${unit}`),
    ...dockerObjects.filter((line) => OWN_PROJECT.test(line)).map((line) => `docker object left: ${line}`),
    ...journal.split("\n").flatMap(errorLine),
  ];
}

const isLeftUnit = ({ unit, active }: ListedUnit): boolean => OWN_NAME.test(unit) && active !== "inactive";

/** The journal line `text` as a finding, when it is an error of one of the tests' services. A memory kill ends a scope, which the tests assert, so only services count. */
function errorLine(text: string): string[] {
  if (text.trim() === "") return [];
  const entry = JSON.parse(text) as Record<string, unknown>;
  const unit = String(entry.USER_UNIT ?? entry.UNIT ?? entry._SYSTEMD_USER_UNIT ?? "");
  if (!unit.endsWith(".service") || !OWN_NAME.test(unit)) return [];
  const isError = entry.MESSAGE_ID === UNIT_FAILED || Number(entry.PRIORITY ?? ERROR_PRIORITY + 1) <= ERROR_PRIORITY;
  return isError ? [`error line of ${unit}: ${String(entry.MESSAGE)}`] : [];
}

const printed = (command: string, arguments_: readonly string[]): string => execFileSync(command, [...arguments_], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const dockerObjects = (listing: readonly string[], name: string): string[] =>
  printed("docker", [...listing, "--format", `{{.Label "com.docker.compose.project"}} {{.${name}}}`]).split("\n").filter((line) => line !== "");

/**
 * The host's listings now.
 * @param sinceSeconds when the group began, in seconds of the clock
 */
export function readListings(sinceSeconds: number): Listings {
  return {
    units: JSON.parse(printed("systemctl", ["--user", "list-units", "--all", "--output=json"])) as ListedUnit[],
    dockerObjects: [...dockerObjects(["ps", "--all"], "Names"), ...dockerObjects(["volume", "ls"], "Name")],
    journal: printed("journalctl", ["--user", `--since=@${sinceSeconds}`, "--output=json", "--all", "--no-pager"]),
  };
}
