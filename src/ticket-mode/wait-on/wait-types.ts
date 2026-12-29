/**
 * It imports a type or two and nothing else, so the outcome file's check, the board's watcher and the card all share one vocabulary.
 */
import type { CiRunWait, FleetFreeWait, HeldLease, Wait } from "./index.types.ts";

/**
 * The job or artifact a CI run wait narrows to, as words (`job build`), or null for the whole run.
 * @param wait a run, job or artifact item
 * @returns the words
 */
const narrowedTo = (wait: CiRunWait): string | null => {
  if (wait.job !== undefined) return `job ${oneLine(wait.job)}`;
  return wait.artifact === undefined ? null : `artifact ${oneLine(wait.artifact)}`;
};

/**
 * An item's identity, the same for the same event however it was spelt: what a reading is remembered by, and what a repeated declaration is compared on. PURE.
 * @param wait the item
 */
export function waitKey(wait: Wait): string {
  switch (wait.kind) {
    case "fleetJob": { return `fleetJob:${wait.id}`; }
    case "ciRun": { return `ciRun:${wait.repository}#${wait.runId}${wait.job === undefined ? "" : `:job:${wait.job}`}${wait.artifact === undefined ? "" : `:artifact:${wait.artifact}`}`; }
    case "pullRequest": { return `pullRequest:${wait.url}:${wait.until}`; }
    case "ticket": { return `ticket:${wait.key}:${wait.until}`; }
    case "session": { return `${wait.kind}:${wait.ask}`; }
    case "file": { return `${wait.kind}:${wait.path}`; }
    case "fleetLease": { return `fleetLease:${wait.name}`; }
    case "fleetFree": { return wait.boxes === undefined ? "fleet:free" : `fleet:boxes:${JSON.stringify(wait.boxes)}`; }
  }
}

/** The longest ask a card or a prompt quotes. */
const ASK_CHARS = 80;

/**
 * How a failed ticket wait names what the tracker did to the ticket: "marked a duplicate" for a duplicate, else "canceled". PURE.
 * @param stateType the tracker's state for the ticket
 */
export const failedWord = (stateType: string): string => (stateType === "duplicate" ? "marked a duplicate" : "canceled");

/**
 * Text on one line: every run of white space, a new line among it, becomes one space. The wake prompt is typed into a pane, where a new line submits it early. PURE.
 * @param text the text to put on one line
 */
export const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/**
 * An ask as the card and the wake prompt quote it: on one line, cut to {@link ASK_CHARS} characters. PURE.
 * @param ask the ask as it was written
 */
export const askCut = (ask: string): string => {
  const line = oneLine(ask);
  return line.length > ASK_CHARS ? `${line.slice(0, ASK_CHARS)}...` : line;
};

/**
 * What an item is, in the words the card and the wake prompt use for it: `fleet job fj-1`, `CI run owner/repo#9`, `pull request <address>`, `ticket A11-1`, `the person's session: <ask>`. PURE.
 * @param wait the item
 */
export function subjectOf(wait: Wait): string {
  switch (wait.kind) {
    case "fleetJob": { return `fleet job ${wait.id}`; }
    case "ciRun": { return ciSubject(wait); }
    case "pullRequest": { return `pull request ${wait.url}`; }
    case "ticket": { return `ticket ${wait.key}`; }
    case "session": { return `the person's session: ${askCut(wait.ask)}`; }
    case "file": { return `the file ${oneLine(wait.path)}`; }
    case "fleetLease": { return `the fleet lease of ${wait.name}`; }
    case "fleetFree": { return freeSubject(wait); }
  }
}

/**
 * What a free-fleet or box item is, in words: `the fleet to be free`, `2 free boxes`, `a11y-worker-7 to be free`.
 * @param wait the item
 * @param wait.boxes how many boxes it asks for, or which; absent for the whole fleet
 */
function freeSubject({ boxes }: FleetFreeWait): string {
  if (boxes === undefined) return "the fleet to be free";
  return typeof boxes === "number" ? `${boxes} free ${boxes === 1 ? "box" : "boxes"}` : `${boxes.join(", ")} to be free`;
}

/**
 * What a CI run item is, in words: `job build of CI run owner/repo#9`.
 * @param wait the CI run item
 * @returns the words
 */
function ciSubject(wait: CiRunWait): string {
  const part = narrowedTo(wait);
  return `${part === null ? "" : `${part} of `}CI run ${wait.repository}#${wait.runId}`;
}

/** What separates the items of a `wake` event's `wait`: its writer joins on it, and its readers split on it. */
export const WAIT_ITEM_SEPARATOR = "; ";

/**
 * The item `wait` as the run's log names it, which a reader of the log matches on: `fleetJob fj-1`, `ciRun owner/repo#9`, `pullRequest <address>`, `ticket A11-1`, `session <ask>`, `fleetLease A11-794`, `fleetFree`. PURE.
 * @param wait the item
 */
export function waitLabel(wait: Wait): string {
  switch (wait.kind) {
    case "fleetJob": { return `${wait.kind} ${wait.id}`; }
    case "ciRun": { return ciLabel(wait); }
    case "pullRequest": { return `${wait.kind} ${wait.url}`; }
    case "ticket": { return `${wait.kind} ${wait.key}`; }
    case "session": { return `${wait.kind} ${askCut(wait.ask)}`; }
    case "file": { return `${wait.kind} ${oneLine(wait.path)}`; }
    case "fleetLease": { return `${wait.kind} ${wait.name}`; }
    case "fleetFree": { return wait.boxes === undefined ? wait.kind : `fleetBoxes ${[wait.boxes].flat().join(", ")}`; }
  }
}

/**
 * A CI run item as the run's log names it: `ciRun owner/repo#9 job build`.
 * @param wait the CI run item
 * @returns the label
 */
function ciLabel(wait: CiRunWait): string {
  const part = narrowedTo(wait);
  return `${wait.kind} ${wait.repository}#${wait.runId}${part === null ? "" : ` ${part}`}`;
}

/** The kind of what stands in a lease reading for the run the fleet is kept for (HEY-572): no lease of the fleet's has it. */
export const KEPT_KIND = "board-kept";

/**
 * The leases a lease reading holds, in words: `2 boxes held by A11-794`, `held by A11-794` when the listing gives no box count, or `held` when it names no label; `kept for HEY-12` when the board itself holds the fleet back for that run ({@link KEPT_KIND}). PURE.
 * @param held the leases held
 */
export function heldWords(held: readonly HeldLease[]): string {
  const boxes = held.every((lease) => lease.boxes !== null) ? held.reduce((sum, lease) => sum + (lease.boxes ?? 0), 0) : null;
  const who = [...new Set(held.map((lease) => (lease.label === "" ? lease.holder : lease.label)))].join(", ");
  if (held.length > 0 && held.every((lease) => lease.kind === KEPT_KIND)) return `kept for ${who}`;
  return `${boxes === null ? "" : `${boxes} ${boxes === 1 ? "box" : "boxes"} `}held${who === "" ? "" : ` by ${who}`}`;
}

/**
 * Whether an item is read through the job service's client (`tickets.fleetCommand`): a job, a lease or the free fleet. Only a setting mends a client that cannot start. PURE.
 * @param wait the item
 * @returns whether the client reads it
 */
const FLEET_CLIENT_KINDS: ReadonlySet<string> = new Set(["fleetJob", "fleetLease", "fleetFree"]);

export const isReadingFleetClient = (wait: Wait): boolean => FLEET_CLIENT_KINDS.has(wait.kind);
