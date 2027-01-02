// @ts-check
/**
 * The brief of a verifier run: the check as it quotes it, what to do, and the outcome file's shape.
 */
import { ROW_PREFIX } from "../../doctor-rows/row-line.ts";
import { GONE_LOGS_MAX, RUN_LOG_MAX } from "../../queue/run-log.ts";
import { FIGURES_PREFIX, HOST_PREFIX } from "../../scope-figures/lines.ts";
import { oneLine } from "../../wait-on/wait-types.ts";
import type { CheckRecord } from "../checks.ts";
import { MAX_READS_AGAIN } from "../due/read-again.ts";
import { WORK_TITLE_CHARS } from "../work.ts";
import { VERIFIER_LIMIT_MS } from "./check-runs.ts";

/**
 * The check a verifier run is for, as its brief quotes it: the ticket, the line, the plan's `Evidence:` and when the check was listed. PURE.
 * @param check the check the run is for
 * @param directory the folder the run writes its outcome file in
 * @param openWork the titles of the work other open checks wait on
 */
export function verifierBriefSections(check: CheckRecord, directory: string, openWork: readonly string[] = []): string {
  const spec = check.evidence ?? "one line saying what you saw, and where";
  return verifierIntroOf(check) + checkBlockOf(check, spec) + whatToDoOf(check) + lookAroundSection() + journalSection() + outcomeOptionsSection() + workSection(check, openWork) + outcomeFileHeadingOf(directory) + outcomeFileExampleSection();
}

function verifierIntroOf(check: CheckRecord): string {
  return `# Verify an After-merge check: ${check.id}

You are a verifier run, started by the board. A ticket's change is in a release installed on this machine, and one of its After-merge checks is yours. The org verifies its own work: nobody will answer a question, and nobody else will run this check. Decide it yourself.

You have ${VERIFIER_LIMIT_MS / 60_000} minutes from your start: the board ends a run that is over that, and whatever it saw is lost. A check that cannot finish in that time, with time left to write your outcome, ends \`cannot-run-here\` with \`needs: "longer-verifier-run"\`: end so without starting the wait.
`;
}

function checkBlockOf(check: CheckRecord, spec: string): string {
  return `
## The check

- **Ticket:** ${check.key}${check.url === null ? "" : ` (${check.url})`}
- **Check:** ${check.id}
- **The line, quoted from the ticket:**

> ${check.line.replaceAll('\n', '\n> ')}

- **What would close it (the plan's \`Evidence:\`):** ${spec}${check.needs?.routedTo === undefined ? "" : `\n- **Routed to you:** an earlier run found this host lacks \`${check.needs.capability}\`; the board sent the check to ${check.needs.routedTo}, which has a way to do what it lacked.`}
`;
}

function whatToDoOf(check: CheckRecord): string {
  return `
## What to do

Do what the line says, with the tools this machine gives you, and look at the real thing: run the command, read the log, open the page, read the file. You only look: change nothing, open no pull request, post nothing, and file no ticket (the board files the follow-up of a failure).
When the check closes, the board posts your evidence line on the ticket. So where the line or its \`Evidence:\` asks for figures or command output on the ticket, take them yourself, put them in that line and judge the check on them; do not fail it because no other comment holds them. Something you cannot take now, such as a "before" figure, is still looked for on the ticket. A line that checks whether the product or another run posted something is still judged on that post. You still post nothing yourself.
The one change you may make: for a line that asks for a planted failure of a unit, run \`atomaut ticket:plant-failure\` (it takes no argument). It makes a user unit fail once, waits up to a minute for \`atomaut errors\` to list it, and clears it. Exit 0: it was listed; judge the rest of the line. Exit 1: the check fails. Exit 3: it could not plant or read, so end \`cannot-run-here\` with \`needs: "plant-failing-unit"\`, never \`passed\` or \`failed\`. Errors of \`atomaut-planted-failure-\` units are the plant, not noise the line counts.
Read the ticket (${check.key}) and its pull requests if the line refers to what they changed. A prediction is not evidence: say what you saw.

To see what the board shows for a ticket's card, run \`atomaut ticket:card <KEY>\` (add \`--json\` for the fields). It is read-only: it prints the card's status and the line under it (what the run waits on, such as its review or a red check) and changes nothing, so it needs no board key. What only the running board knows is not in that line: a reviewer's live state on a pull request, an update under way, publishing switched off, CI cost. The key and the board's queue, answer and publish routes stay the person's: do not name them.

To read what happened to a ticket's runs, run \`atomaut ticket:run-log <KEY>\`; to find the events of one kind over every ticket, run \`atomaut ticket:run-log --kind=<kind>\` (\`--since=<ISO time>\` and \`--json\` work with both). The hook lets it through, and it only reads: it needs no board key and no \`sqlite3\`. The board keeps a ticket's last ${RUN_LOG_MAX} events, and, of the tickets off the queue, the logs of the ${GONE_LOGS_MAX} that ended most recently, so an event you do not find may only be too old. The answer is oldest first, so narrow a long one with \`--since\`. A line that needs another database, which this host cannot read (with no \`sqlite3\`, say), is \`cannot-run-here\` with \`needs\` naming that database (such as \`ci-cache-database\`), not \`sqlite3\`.
`;
}

function lookAroundSection(): string {
  return `
To see how the board's own After-merge checks stand, run \`atomaut ticket:checks <KEY>\` (add \`--json\` for the fields). It is read-only and needs no board key, so do not ask \`/api/health\` for what it holds. It prints each check of the ticket with its state and the evidence it was closed with, and, for a check about the event loop and the sidebar pages' reads that this board holds no record of, the verdict over the last hour with each reading.

To see which UI the board serves at \`/\`, run \`atomaut ticket:ui-served\` (add \`--json\` for the fields). It is read-only: it reads the files the board serves from, prints the build's folder, the release it came from and its root page's title and the title of the page the root sends the browser to (\`Atomaut\` in it says the build is Atomaut), says whether \`/next\` leads to \`/\`, and changes nothing, so it needs no board key. It answers for the tool folder it runs from, which a board that has not restarted since an update may not be serving yet: say in the evidence which folder it named. Without the key the board's own pages show a run only the pairing page, so do not look there.

To see what a page left open on the board showed through an update, run \`atomaut ticket:page-reports\` (add \`--json\` for the fields). It is read-only and needs no board key. It prints, for the update to the version this host runs, each page that reported: its name, the versions, and when it showed Updating, Slow and Back. A page reports only once it is Back, so a page closed while Updating is not in it, and a page that says \`Back only\` did not show Updating. If it says no page reported the update, the check is not verified: end on \`cannot-run-here\` with \`needs: "open-board-page"\`, never \`passed\`.
`;
}

function journalSection(): string {
  return `
To search another host's journal, run \`atomaut ticket:journal --host=<name> --match=<text> --since=<time>\` (\`--until=<time>\`, \`--unit=<name>\` and \`--json\` are optional). It searches the lines of every level that the host ships to the monitoring store, at most 30 days back, for the literal text, and prints the count, the newest matching lines and the host's first and last line in the window. It is read-only and needs no board key. Exit 0: it was read and the window is covered, so 0 matching lines means the store holds no such line. The store never gets a line that holds a secret or one logged after the collector stopped at a shutdown, and the newest minutes may not have arrived yet. Exit 1: an argument it does not take. Exit 3: it could not answer, or the window has a gap of more than 10 minutes. A matching line it printed still counts, but nothing found with exit 3 is cannot-run-here (\`needs: "<host>-journal"\`, the host's name in lower case with each run of other characters written as one hyphen, cut to 32 characters), never \`passed\`.
${otherDoctorWords()}${otherScopeWords()}`;
}

/** How another host's `atomaut doctor` is read (HEY-653): from the rows its board writes to its journal. */
function otherDoctorWords(): string {
  return `
To read another host's \`atomaut doctor\`, search its journal for its rows: \`atomaut ticket:journal --host=<name> --match="${ROW_PREFIX}<the row's name>" --since=<time>\`. Each board writes every row once a UTC day, as \`${ROW_PREFIX}<name>: <ok|WARN|FAIL>: <detail>\`. A row about a day, such as \`file waits <date>\`, counts only when logged after that day ended: give that midnight as \`--since\`. A row you did not find is \`cannot-run-here\` (\`needs: "<host>-doctor"\`, the host's name written as for its journal, cut to 33 characters) or \`read-again\`, never \`passed\`.
`;
}

/** How another host's run scopes are read (HEY-717): from the figures its board writes to its journal. */
function otherScopeWords(): string {
  return `
To read another host's run scopes' CPU figures, search its journal for the lines its board writes every 5 minutes: \`atomaut ticket:journal --host=<name> --match="${HOST_PREFIX}" --since=<time>\` gives the host lines (\`release=\`, \`runs=\`, how many run lines follow, and the host's CPU pressure), which also say when that many runs ran. Then \`--match="${FIGURES_PREFIX}run "\` with \`--since\` and \`--until\` gives the runs' lines (only the newest 20 are shown, so keep the window narrow, or name one run's unit after \`run \`). \`since=\` names the scope, \`run_\` is the run's own scope and \`bare_\` the scope of its bare commands, \`wait_us\` is the time it waited for a processor and \`throttled_us\` the time it was throttled. The counters only grow: two lines of one scope (one \`since=\`), 5 minutes apart, give the figures for that span as their difference. A figure a line does not hold was not read, and is not 0. A line you did not find is \`cannot-run-here\` (\`needs: "<host>-cgroup-files"\`, the host's name written as for its journal, cut to 27 characters) or \`read-again\`, never \`passed\`.
`;
}

function outcomeOptionsSection(): string {
  return `
Then end on one of six outcomes:

- \`passed\`: you saw what the line says is true. The evidence is one line of at most 300 characters saying what you saw and where.
- \`failed\`: you looked, and the line does not hold. The evidence is one line saying what you saw instead. Only a check you really ran can fail.
- \`cannot-run-here\`: the check needs something this machine does not have (the chairman's Mac, a publishing machine, the board key, ...). Name it in \`needs\`: one thing, in lower case words joined by hyphens. The board routes the check to a runner that has it, or files one ticket for that missing thing; this is not a failure and files no ticket for this check. It is not for data that is only too young: that is \`read-again\`. Nor for something someone has to make, switch, capture or deploy first: that is \`needs-work\`. A person who runs such a check by hand records it with the board MCP server's \`record_check\` (\`id\`, \`result\`, \`evidence\`, \`confirm: true\`), so your evidence never asks for a raw POST; you do not call it yourself.
- \`read-again\`: the line can only be answered over more data than there is yet (it asks for 7 days and the log covers 3), or only after a merge or a release that has not happened. Give \`readAgainAt\`, the ISO time by which there will be enough, and the evidence: what you saw and how much it covers. Never \`passed\` on part of the data. The board reads it again then, at least an hour and at most 7 days on, and after ${MAX_READS_AGAIN} reads again closes the check failed. When one event would settle the wait, name it too in \`waitsFor\`: \`{ "pullRequest": "<its address>", "until": "merged" }\` for a pull request to merge, or \`"until": "released"\` for a release that holds it (for this tool's own repository, this host running it). The board then reads the check as soon as that happens, once for each event, and at \`readAgainAt\` at the latest, so still give it. It sees only a pull request that a run on this board holds, and a release only of a repository that publishes them: any other is read at \`readAgainAt\`.
- \`superseded\`: the check no longer applies (a machine is retired or frozen, the thing it checks was replaced). The evidence is the reason, in one line.
- \`needs-work\`: someone has to make, switch, capture or deploy something before the line can be read, and you only read. Name the work in \`ticket\`, a title on one line of at most ${WORK_TITLE_CHARS} characters; the evidence is what has to be made or switched first. The board files one ticket for that work and gives the check to a verifier run again once it is done. For example, "the doctor on this host shows one version" only reads: run the doctor and judge it. "Two recordings of the start page on the new release show no blank frame", with no recording made yet, needs work.
`;
}

/** What a brief adds for `check` about the work already done for it, and about `openWork`, the titles of the work other checks wait on. */
function workSection(check: CheckRecord, openWork: readonly string[]): string {
  const done = check.work?.doneBy === undefined ? "" : `\nThe work this check needed (${check.work.title}) was done by ${check.work.doneBy}: read that ticket and the result it records first. A second \`needs-work\` closes the check failed.\n`;
  const none = check.work?.nothingToFile === undefined ? "" : `\nA ticket was asked for the work this check needed (${check.work.title}), and there was nothing to file: ${oneLine(check.work.nothingToFile)}\nRead the line again with that in mind. A second \`needs-work\` closes the check failed.\n`;
  const lacked = check.declinedNeed === undefined ? "" : `\nAn earlier run said this host lacks \`${check.declinedNeed.capability}\`, and there was nothing to file for it: ${oneLine(check.declinedNeed.reason)}\nTry the line with that in mind. A second \`cannot-run-here\` for it closes the check failed.\n`;
  if (openWork.length === 0) return `${done}${none}${lacked}`;
  return `${done}${none}${lacked}\nWork other checks already wait on. When one of these would also answer your line, give \`needs-work\` exactly that title, so they share its ticket:\n\n${openWork.map((title) => `- ${title}`).join("\n")}\n`;
}

function outcomeFileHeadingOf(directory: string): string {
  return `
## The outcome file

Write \`${directory}/outcome.json\` as the last thing you do, with exactly one of:
`;
}

/** The two examples of a `read-again`: one that waits for a time, and one that also names what it waits for. */
const READ_AGAIN_EXAMPLES = `{ "kind": "read-again", "readAgainAt": "2026-12-27T00:00:00Z", "evidence": "the run log covers 3 of the 7 days the line asks for (from 2026-12-17)" }
{ "kind": "read-again", "readAgainAt": "2026-12-27T07:00:00Z", "waitsFor": { "pullRequest": "https://github.com/a11ign/screenreader-worker/pull/232", "until": "released" }, "evidence": "no release holds the fix yet" }`;

function outcomeFileExampleSection(): string {
  return `
\`\`\`json
{ "kind": "passed", "evidence": "the status command shows one version on all machines (run at 14:02)" }
{ "kind": "failed", "evidence": "the doctor on the second host still reports 0.4.1, not the newest release" }
{ "kind": "superseded", "evidence": "that machine is no longer in use, so its onboarding is not run" }
{ "kind": "cannot-run-here", "needs": "chairman-mac", "evidence": "the check opens the app on the chairman's Mac, and this host has no Mac" }
${READ_AGAIN_EXAMPLES}
{ "kind": "needs-work", "ticket": "Record the start page twice on the new release", "evidence": "no recording of this release exists yet, and making one changes the host" }
\`\`\`

The evidence is one line, with no line break.`;
}
