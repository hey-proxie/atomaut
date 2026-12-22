import { join } from "node:path";
import { leadsWorkspacesText, renderTemplate } from "../host-config.ts";
import {
  escapedCharacter, logicalLines, textOf,
} from "./shipped-unit-texts-and-declarations-m1.ts";
import { IDENTITY_ENV, autoMemorySeatLabels, declaredAfter, shippedContext } from "./shipped-unit-texts-and-declarations-m2.ts";
import type { ShippedDeps } from "./shipped-unit-texts-and-declarations-m2.ts";
export { HOST_DATA_ENTRIES, HOST_ENV, HOST_OPTIONAL_UNITS, INSTALLED_DIR, PLUGIN_HOST_DIR, PROJECT_UNITS_DIR, RUNS_PACKAGE_SCRIPT, SEAT_KEEPING_AUTO_MEMORY, TOOL_UPDATE_EXEC, autoMemorySeatLabels, binDirectory, isLongRunning, isUnit, leadsDirectory, readProjectRepo, runningToolOf, shippedContext, shippedHostScripts, shippedScriptDir, shippedUnitNames, shippedUnitText, shippedUnits, startedByEnable, toolForm, unitPrefix, withoutWorkTickUpdate, workTickToolForm, workersDirectory } from "./shipped-unit-texts-and-declarations-m2.ts";
export type { BeforeTick, EventsDeclaration, ShippedDeps, UnitsDeclaration } from "./shipped-unit-texts-and-declarations-m2.ts";
export { OPTIONAL_UNITS, PLUGIN_HOST_SCRIPTS, REPO_ROOT, SHIPPED_DIR, TOOL_ENTRIES, declaredProjectKeys, entriesFromCommand, execCommands, namesIn, opaqueCommands, packageScripts, programCandidates, textOf, unitEntryPoints } from "./shipped-unit-texts-and-declarations-m1.ts";
export type { HostConfig } from "./shipped-unit-texts-and-declarations-m1.ts";

// --- #2620: THE PARTITION OF WHAT THE HOST DIRECTORY HELD, recorded once, WHERE THIS FILE READS IT
//
// SEVENTEEN entries were in `packages/agent-org/host/` before this row, and every one is now classified as exactly one of three
// things, so an eighteenth that is none of them is REFUSED (`unclassifiedEntries`) and not adopted by whichever glob it happens to
// match:
//   the TOOL's     eight files that stay in `host/`: the three unit templates (service + timer), the dispatcher, the `gh` wrapper -- TEN since #2867's shadow-window pair; THE `gh` WRAPPER IS THE GITHUB PLUGIN'S since A11-160 (`plugins/github/wrapper/gh`);
//   the PROJECT's  eight that moved to `.agent-org/units/` -- the project's declaration (`units.own`) names them, because the tool
//                  cannot name a11ign's units in its own source without being a11ign's tool;
//   HOST DATA      one, `gh-leads-workspaces.txt`, which is now `host.json`'s `gh.leadsWorkspaces` and is rendered, not shipped.

/**
 * A script the tool ships beside its units, as it would be installed. The routing wrapper `gh` is a template UNDER ITS OWN NAME -- the
 * row's Region names `plugins/github/wrapper/gh`, and it is installed as `gh` -- so every script is rendered, and one with no placeholder comes out as it
 * went in.
 * @param name @param {ShippedDeps} [deps] @returns {string | null}
 */
export function shippedScriptText(name: string, deps: ShippedDeps = {}): string | null {
  const { toolDir, read, values } = shippedContext(deps);
  const text = textOf(join(toolDir, name), read);
  if (text === null) return null;
  const seats = name === "claude" ? autoMemorySeatLabels(deps) : [];
  return seats === null ? null : renderTemplate(text, { ...values(), seatLabels: seats.join(" ") }, name);
}

// --- a11ign#4823: THE `claude` SEAT WRAPPER, AND WHICH SEATS IT SWITCHES
//
// herdr restores a standing seat as a bare `claude --resume <id>`, so `autoMemoryEnabled:false` typed into a pane at launch did not survive
// the restart of 2026-10-09 (a11ign#3663, which read the cost). `host/claude` adds it to a `claude` started in a standing seat's workspace,
// whoever started it. The wrapper is in `TOOL_ENTRIES` and is a template under its own name like `gh`; the one value it takes that
// `templateValues` does not carry is the seat list, which is the roster's and is read here, never typed in the script.

/**
 * The rendered text of the leads list `~/leads/workspaces.txt` -- from `host.json`, since the file it used to be shipped as is host data.
 * @param [deps]
 */
export function leadsListText(deps: ShippedDeps = {}) {
  return leadsWorkspacesText(shippedContext(deps).host());
}

// --- #1974: WHICH ACCOUNT A UNIT SPENDS, DECLARED RATHER THAN INHERITED
//
// MEASURED 2026-09-22. `a11ign-work-tick.service` ran with no `GH_CONFIG_DIR`, so the work gate
// authenticated as `DanBeckDev` -- a PERSON -- and spent that human account's 5,000-POINT-PER-HOUR GraphQL
// budget. A POINT IS NOT A REQUEST, and this line said "requests" until #2003: the gate's five reads cost
// TWELVE points between them (measured by differencing `X-Ratelimit-Used`: `pr list` 5, ready 2, backlog 2,
// chairman-blocked 1, all-open 2), so a reader counting calls against 5,000 concludes the tick could run
// for a year. At 30 ticks an hour the gate spends 360 of the 5,000 -- 7.2%, and never the whole pool.
// The gate then refused correctly and silently ("CANNOT ASK: neither the pull-request list nor the Ready
// rows could be read"), which from inside the org is indistinguishable from a quiet queue.
//
// IDENTITY HERE IS INHERITED FROM A DOTFILE AND NEVER DECLARED. `~/.local/bin/gh` routes by
// `HERDR_WORKSPACE_ID` -- present in every org session, absent from every systemd unit -- and falls back
// to `~/.config/gh`, the human account. So a unit that does not SAY which account it is cannot get the
// right one, and nothing in this repository could see the choice being made.
//
// ASSERTED OVER THE UNITS ON DISK, never a hand-typed list of three. A fourth unit that spawns `gh`
// inherits the check the day it is added, which is the only version of this that survives the next row.

/** The `gh` config, and so the account, a unit's `Environment=` lines leave in force. @param {string | null} unitText */
export const identityDeclarations = (unitText: string | null) => environmentDeclarations(unitText, IDENTITY_ENV);

/**
 * EVERY DECLARATION OF `variable` A UNIT'S `Environment=` LINES LEAVE IN FORCE, in order, each with the
 * logical line it came from. An `Environment=` with NO value empties the list (systemd's reset), so a
 * declaration before one is not a declaration. `EnvironmentFile=` is NOT read: the file lives on the host,
 * so a unit that takes its value from one shows here as declaring none -- which is reported as such.
 * @param unitText @param {string} variable @returns {{value: string, line: string}[]}
 */
export function environmentDeclarations(unitText: string | null, variable: string): { value: string; line: string; }[] {
  let declared: { value: string; line: string }[] = [];
  for (const line of logicalLines(unitText)) {
    const assignment = /^Environment\s*=(.*)$/.exec(line);
    if (assignment) declared = declaredAfter(declared, { words: systemdWords(assignment[1]), line }, variable);
  }
  return declared;
}

/**
 * `Environment=`'s WORDS, as systemd splits them (`systemd.exec(5)`, `extract_first_word` with UNQUOTE and
 * CUNESCAPE): whitespace separates, a quote may open ANYWHERE in a word and is dropped, a backslash escapes
 * the next character. So `"GH_CONFIG_DIR=/x"`, `GH_CONFIG_DIR="/x"` and `PATH=/bin GH_CONFIG_DIR=/x` all
 * declare the same thing, and a matcher anchored on `Environment=GH_CONFIG_DIR=` read none of them (#2336
 * review): the person's account could be declared in a spelling `host:check` never looked at.
 * @param text @returns {string[]}
 */
function systemdWords(text: string): string[] {
  let scan: UnitScan = { words: [], word: null, quote: null, next: 0 };
  while (scan.next < text.length) scan = readUnitChar(text, scan);
  return scan.word === null ? scan.words : [...scan.words, scan.word];
}

type UnitScan = { words: string[]; word: string | null; quote: string | null; next: number };

function readUnitChar(text: string, scan: UnitScan): UnitScan {
  const { words, word, quote, next } = scan;
  const char = text[next];
  if (char === "\\" && next + 1 < text.length) return { ...scan, word: (word ?? "") + escapedCharacter(text[next + 1]), next: next + 2 };
  const advanced = { ...scan, next: next + 1 };
  if (quote !== null) return char === quote ? { ...advanced, quote: null } : { ...advanced, word: (word ?? "") + char };
  if (char === '"' || char === "'") return { ...advanced, quote: char, word: word ?? "" };
  if (/\s/.test(char)) return { ...advanced, words: word === null ? words : [...words, word], word: null };
  return { ...advanced, word: (word ?? "") + char };
}

// THE SHELL READER moved to `lib/shell-command-words.ts` (A11-160), a leaf the gh-call ratchet reads too; it is re-exported here, so no caller changes.
export { shellCommandWords, shellSpawnsGh } from "../lib/shell-command-words.ts";

