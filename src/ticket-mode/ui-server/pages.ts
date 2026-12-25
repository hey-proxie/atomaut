/**
 * The pages the board answers with when it has no page of its own to show: an ended run's page for a worker link, the page of a missing build and the page of an update in progress.
 */
import type { TerminalRun } from "../remote-access/terminal-pair.types.ts";

/** A run that has ended, as the instance answers a worker link's terminal (`terminal-pair.ts` `terminalRunOf`). */
export type EndedRun = Extract<TerminalRun, { state: "ended" }>;

/**
 * Where the board shows an ended run (A11-202): a ticket run has its own page, a writer run's card is on the Tickets page (a request card has no address of its own), and a run with
 * no card of its own is the board's front page. The connection the link is for is named in the query, as the board's `ShellProvider` reads it (A11-129).
 * @param ended The run that ended.
 */
const boardPathOf = (ended: EndedRun): string => (ended.kind === "ticket" ? `/runs/${encodeURIComponent(ended.run)}` : ended.kind === "writer" ? "/tickets" : "/");

/**
 * The text with each character that could open markup written as its numeric reference, so a value is shown and never read as HTML. PURE.
 * @param text The text to write out.
 */
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (ch) => `&#${ch.codePointAt(0)};`);

const ENDED_PAGE_TO_TITLE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>`;
const ENDED_PAGE_TO_HEADING = `</title>
<style>body { font-family: system-ui, sans-serif; margin: 16px; line-height: 1.5; } a { color: #0969da; }</style>
</head>
<body>
<h1>`;
const ENDED_PAGE_TO_REASON = `</h1>
`;
const ENDED_PAGE_TO_LINK = `
<p><a href="`;
const ENDED_PAGE_END = `">Open the run on the board</a></p>
</body>
</html>
`;

const MISSING_BUILD_PAGE_HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The UI build is missing</title>
<style>body { font-family: system-ui, sans-serif; margin: 16px; line-height: 1.5; max-width: 40rem; } code { font-family: ui-monospace, monospace; }</style>
</head>
<body>
<h1>The UI build is missing</h1>
<p>This atomaut has no built UI to show here.</p>
<p>A release carries the build, so updating atomaut (<code>install.sh</code>, or its auto-update) fetches it.</p>
<p>In a checkout, <code>pnpm ui:build</code> makes it.</p>
<p>It was looked for in:</p>
<ul>
`;
const MISSING_BUILD_PAGE_TAIL = `
</ul>
</body>
</html>
`;

const UPDATING_PAGE_HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="5">
<title>Updating Atomaut</title>
<style>body { font-family: system-ui, sans-serif; margin: 16px; line-height: 1.5; max-width: 40rem; }</style>
</head>
<body>
<h1>Updating Atomaut</h1>
<p>`;
const UPDATING_PAGE_TAIL = ` and is fetching its UI. This page reloads itself every few seconds.</p>
</body>
</html>
`;


/**
 * The page a worker link answers with when its run has ended: what ended, why if it says, and a link to the run on the board. The board opens with the
 * connection selected, on the run's own page for a ticket run (A11-129, A11-202). Every value is escaped.
 * @param connection The connection the run is on.
 * @param ended The run that ended.
 */
export function endedPage(connection: string, ended: EndedRun): string {
  const heading = escapeHtml(`This run ended: ${ended.outcome}`);
  const href = escapeHtml(`${boardPathOf(ended)}?connection=${encodeURIComponent(connection)}`);
  const reason = ended.reason === undefined || ended.reason === "" ? "" : `<p>${escapeHtml(ended.reason)}</p>`;
  return `${ENDED_PAGE_TO_TITLE}${heading}${ENDED_PAGE_TO_HEADING}${heading}${ENDED_PAGE_TO_REASON}${reason}${ENDED_PAGE_TO_LINK}${href}${ENDED_PAGE_END}`;
}

/**
 * What every page shows when no build is found: that it is missing, how to get it, and where it was looked for. Every value is escaped. PURE.
 * @param searched The directories the build was looked for in.
 */
export function missingBuildPage(searched: readonly string[]): string {
  const places = searched.map((dir) => `<li><code>${escapeHtml(dir)}</code></li>`).join("\n");
  return `${MISSING_BUILD_PAGE_HEAD}${places}${MISSING_BUILD_PAGE_TAIL}`;
}

/**
 * What a release install answers with while its build is not there (A11-284), in place of the missing-build page: it says the board is updating and reloads itself every few seconds, until a
 * build is found and the build's own page loads. The heading is the words A11-217's card uses. `version` is the version this service runs; unknown, the page does not name one. Every value is escaped. PURE.
 * @param version The version this service runs, or null when it is not known.
 */
export function updatingPage(version: string | null): string {
  const moving = version === null ? "The board is updating" : `The board is moving to ${escapeHtml(version)}`;
  return `${UPDATING_PAGE_HEAD}${moving}${UPDATING_PAGE_TAIL}`;
}
