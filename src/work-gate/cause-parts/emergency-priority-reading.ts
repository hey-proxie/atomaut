/**
 * The emergency half of the offer hierarchy (#5032): the option read from the host declaration, which rows' `priority:emergency` the gate honours this tick, and the
 * expiry of a label whose incident closed. `rows-offer.ts` composes it with the chairman's reading and the orders.
 */
import { readFileSync } from "node:fs";
import { SIGNALS as ORG_HEALTH_SIGNALS } from "../../org-health/thresholds.ts";
import { hostConfigPath } from "../../host/host-config.ts";
import { rows as codeHostRows } from "../../plugins/rows.ts";
import { defaultRun, repoNow } from "../reads/read-memo-and-exit.ts";
import { CHAIRMAN_PRIORITY_LABEL, labelsOf } from "../vocabulary.ts";

/**
 * Only the chairman sets priority, except in an emergency where everything is blocked, so this separate label is never confused with `priority:chairman` in the history. `row-claim.ts` does not know it yet, so B4 still holds an emergency row behind a holder of its files.
 */
export const EMERGENCY_PRIORITY_LABEL = "priority:emergency";

/** The label an incident item carries, as `messaging/sources/readers.ts` lists them (`readFixRow`). */
const INCIDENT_ITEM_LABEL = "incident";

/**
 * The identities `ceo` writes as: the managers App (a GraphQL node, a REST event and a CLI listing each name it differently) and the leads login. The test is by identity, so `product-manager` and `orchestrator`, which share the managers identity with `ceo`, pass it.
 */
export const EMERGENCY_SETTER_LOGINS = Object.freeze(["a11ign-managers[bot]", "a11ign-managers", "app/a11ign-managers", "a11ign-ai-leads"]);

/**
 * The `Incident: <key>` keys that block the org, as the tracker carries them (measured 2026-10-11 against the open and closed `incident` items): `incident:trunk-red` (a red `main`, the shared CI
 * failure), `incident:gate-crash` (the gate blind) and `incident:ci-permission` (CI cannot run), which `messaging/sources/incidents.ts` emits; and the two org-health signals the chairman named,
 * a claim-refusal storm and a failed release, which are not `incident:` keys of their own and so are named `incident:<signal>` for the fix row that links them. Not here: `incident:fleet-down`
 * (the lab, not the org's work), `incident:fleet-build-mixed`. `emergencyPriority.incidentKeys` in the host declaration replaces the list.
 */
export const ORG_BLOCKING_INCIDENT_KEYS = Object.freeze(["incident:trunk-red", "incident:gate-crash", "incident:ci-permission", `incident:${ORG_HEALTH_SIGNALS.CLAIM_REFUSAL_STORM}`, `incident:${ORG_HEALTH_SIGNALS.RELEASE_FAILED}`]);

export type EmergencyPriorityOption = { enabled: boolean; setters: readonly string[]; incidentKeys: readonly string[]; };

export const EMERGENCY_PRIORITY_OFF: Readonly<EmergencyPriorityOption> = Object.freeze({ enabled: false, setters: EMERGENCY_SETTER_LOGINS, incidentKeys: ORG_BLOCKING_INCIDENT_KEYS });

const sayEmergency = (line: string) => process.stderr.write(`emergency-priority: ${line}\n`);

/**
 * The option from the host declaration file. An absent file is OFF quietly; one that cannot be read is OFF and said.
 * @param path the host declaration file, by default the one `hostConfigPath` names
 */
export function readEmergencyPriorityOption(path: string = hostConfigPath()): EmergencyPriorityOption {
  try {
    return parseEmergencyPriorityOption(readFileSync(path, "utf8"));
  } catch (err: any) {
    if (err?.code !== "ENOENT") sayEmergency(`the host declaration could not be read (${String(err?.message ?? err).split("\n")[0]}); the option is OFF`);
    return EMERGENCY_PRIORITY_OFF;
  }
}

/**
 * The option from the host declaration's text. OFF unless `emergencyPriority.enabled` is exactly `true`: an absent block, a block that is not an object, and text that is not JSON all read
 * as off (the last two are said, once a tick, because a typo that silently disables an emergency path is the wrong polarity to hide). `setters` and `incidentKeys` replace the defaults
 * only as a non-empty list of strings; anything else is said and the defaults stand, which is the narrower of the two readings.
 * @param text the host declaration's text, read as JSON
 */
export function parseEmergencyPriorityOption(text: string): EmergencyPriorityOption {
  const { block, error } = emergencyBlockOf(text);
  if (error !== null) return offOption(`the host declaration is not JSON (${error})`);
  if (block === undefined) return EMERGENCY_PRIORITY_OFF;
  if (!isEmergencyObject(block)) return offOption("`emergencyPriority` is not an object");
  if (block.enabled !== true) return EMERGENCY_PRIORITY_OFF;
  return { enabled: true, setters: listOf(block, "setters", EMERGENCY_SETTER_LOGINS), incidentKeys: listOf(block, "incidentKeys", ORG_BLOCKING_INCIDENT_KEYS) };
}

function emergencyBlockOf(text: string): { block: unknown; error: string | null; } {
  try {
    return { block: JSON.parse(text)?.emergencyPriority, error: null };
  } catch (err: any) {
    return { block: undefined, error: String(err?.message ?? err).split("\n")[0] };
  }
}

function isEmergencyObject(block: unknown): block is Record<string, unknown> {
  return typeof block === "object" && block !== null && !Array.isArray(block);
}

function offOption(why: string): EmergencyPriorityOption {
  sayEmergency(`${why}; the option is OFF`);
  return EMERGENCY_PRIORITY_OFF;
}

function listOf(block: Record<string, unknown>, key: "setters" | "incidentKeys", fallback: readonly string[]): readonly string[] {
  const value = block[key];
  if (value === undefined) return fallback;
  const isStringList = Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string" && item !== "");
  if (isStringList) return Object.freeze([...value]);
  sayEmergency(`\`emergencyPriority.${key}\` is not a non-empty list of strings; the default stands`);
  return fallback;
}

export type EmergencyIgnored = { number: number; actor: string | null; why: "actor" | "no-incident-link" | "no-open-org-blocking-incident"; detail: string; recorded?: boolean; };

export type EmergencyHonoured = { number: number; actor: string; incident: string; reason: string | null; fresh?: boolean; };

type EmergencyVerdict = ({ kind: "honoured" } & EmergencyHonoured) | ({ kind: "ignored" } & EmergencyIgnored) | { kind: "expired"; number: number; incident: string; };

export type EmergencyReading = { emergencyRows: Set<number>; honoured: EmergencyHonoured[]; ignored: EmergencyIgnored[]; expired: { number: number; incident: string; }[]; unread: number[]; };

/**
 * THE EXPIRY: an incident that closed takes the label off the row it was on. A refused write is said and retried next tick, the incident still being closed.
 * @param expired the rows whose incident closed, with the incident's key
 * @param run runs a tracker command and returns its text
 */
export function removeExpiredEmergencyLabels(expired: EmergencyReading["expired"], run: (args: string[]) => string): void {
  for (const { number, incident } of expired) {
    try {
      codeHostRows().removeLabelFromRow({ number, label: EMERGENCY_PRIORITY_LABEL, run });
      sayEmergency(`${incident} is closed: removed \`${EMERGENCY_PRIORITY_LABEL}\` from #${number}`);
    } catch (err: any) {
      sayEmergency(`${incident} is closed but the label could not be removed from #${number} (${String(err?.message ?? err).split("\n")[0]}); it is not honoured meanwhile`);
    }
  }
}

/**
 * WHICH ROWS' `priority:emergency` IS HONOURED THIS TICK. Reads only the rows that carry the label, and nothing at all when the option is off. Each is judged on its own and an
 * unreadable one is `unread` (not honoured, not expired) and said, so one refused read costs that row one tick and no other row anything.
 * @param rows the Ready rows and the claimed ones
 * @param option the emergency option read from the host declaration
 * @param run runs a tracker command and returns its text
 */
export function readEmergencyPriority(rows: any[], option: EmergencyPriorityOption, run: (args: string[]) => string = defaultRun): EmergencyReading {
  const reading: EmergencyReading = { emergencyRows: new Set(), honoured: [], ignored: [], expired: [], unread: [] };
  if (!option.enabled) return reading;
  rows.filter((candidate) => labelsOf(candidate).includes(EMERGENCY_PRIORITY_LABEL)).forEach((row) => {
    const verdict = verdictOrUnread(row, option, run);
    if (verdict === null) reading.unread.push(Number(row.number));
    else recordVerdict(reading, verdict);
  });
  for (const { number, detail } of reading.ignored) sayEmergency(`IGNORED the \`${EMERGENCY_PRIORITY_LABEL}\` on #${number}: ${detail}`);
  return reading;
}

/**
 * A labelled row's verdict, or `null` when the row could not be read: that is said here, and the caller counts it as unread.
 * @param row the labelled row
 * @param option the emergency option
 * @param run runs a tracker command and returns its text
 */
function verdictOrUnread(row: any, option: EmergencyPriorityOption, run: (args: string[]) => string): EmergencyVerdict | null {
  try {
    return emergencyVerdict(row, option, run);
  } catch (err: any) {
    sayEmergency(`could not read #${row.number} or its incident (${String(err?.message ?? err).split("\n")[0]}); its \`${EMERGENCY_PRIORITY_LABEL}\` is NOT honoured this tick, and NOT removed`);
    return null;
  }
}

function recordVerdict(reading: EmergencyReading, verdict: EmergencyVerdict): void {
  if (verdict.kind === "honoured") { reading.emergencyRows.add(verdict.number); reading.honoured.push(verdict); }
  else if (verdict.kind === "ignored") reading.ignored.push(verdict);
  else reading.expired.push({ number: verdict.number, incident: verdict.incident });
}

/**
 * One labelled row's verdict, in the order the cheapest and most telling refusal comes first. THROWS when the history or the incident cannot be read.
 * A row's emergency counts only when the option is on, its newest label event names a setter, and its `Incident:` line names an open org-blocking incident; a closed incident expires the label.
 * An unreadable history or incident fails closed, so an outage neither grants nor removes an emergency.
 * @param row the labelled row
 * @param option the emergency option
 * @param run runs a tracker command and returns its text
 */
function emergencyVerdict(row: any, option: EmergencyPriorityOption, run: (args: string[]) => string): EmergencyVerdict {
  const number = Number(row.number);
  const actor = newestLabeller(number, run, EMERGENCY_PRIORITY_LABEL);
  if (actor === null || !option.setters.includes(actor)) {
    return { kind: "ignored", number, actor, why: "actor", detail: actor === null ? "no event shows who added it" : `${actor} added it, and only ${option.setters.join(", ")} counts` };
  }
  const body = typeof row.body === "string" ? row.body : codeHostRows().rowBodyOf({ number, run });
  return verdictOfBody({ number, actor, body, option, run });
}

function verdictOfBody({ number, actor, body, option, run }: { number: number; actor: string; body: string; option: EmergencyPriorityOption; run: (args: string[]) => string; }): EmergencyVerdict {
  const link = incidentRefOf(body);
  if (link === null) return { kind: "ignored", number, actor, why: "no-incident-link", detail: "its body has no `Incident: <ref>` line naming the incident it fixes" };
  const incident = link.startsWith("#") ? `${repoNow()}${link}` : link;
  const item = readIncidentItem(link, run);
  if (!item.open) return { kind: "expired", number, incident };
  if (!isOrgBlockingIncident(item, option.incidentKeys)) {
    return { kind: "ignored", number, actor, why: "no-open-org-blocking-incident", detail: `${incident} is open but is not an \`${INCIDENT_ITEM_LABEL}\` item whose \`Incident:\` key is one of ${option.incidentKeys.join(", ")}` };
  }
  return { kind: "honoured", number, actor, incident, reason: emergencyReasonOf(body) };
}

/**
 * Whether the item is an open `incident` whose `Incident: <key>` line names an org-blocking key.
 * @param item the tracker item, its labels and its body
 * @param item.labels the item's labels
 * @param item.body the item's body text
 * @param incidentKeys the keys that block the org
 */
function isOrgBlockingIncident(item: { labels: string[]; body: string; }, incidentKeys: readonly string[]): boolean {
  if (!item.labels.includes(INCIDENT_ITEM_LABEL)) return false;
  return [...item.body.matchAll(/^Incident:[ \t]*(incident:[\w-]+)[ \t]*$/gm)].some((match) => incidentKeys.includes(match[1]));
}

/**
 * The item `ref` names, read from the tracker. THROWS when it cannot be read: closed and unreadable are different answers.
 * @param ref the item's reference, `#<n>` or `<owner>/<repo>#<n>`
 * @param run runs a tracker command and returns its text
 */
function readIncidentItem(ref: string, run: (args: string[]) => string): { open: boolean; labels: string[]; body: string; } {
  return codeHostRows().incidentItemOf({ ref, run });
}

/**
 * The one-line reason `ceo` gives, `Emergency-reason: <line>` in the row's body. `null` when none (the label is still honoured: the reason is for the chairman's reading).
 * @param body the row's body text
 */
function emergencyReasonOf(body: string): string | null {
  return /^Emergency-reason:[ \t]*(\S.*?)[ \t]*$/m.exec(body)?.[1] ?? null;
}

/**
 * The `Incident: <ref>` a row's body names: `#<n>` of this tracker or `<owner>/<repo>#<n>`, on a line of its own. `null` when none.
 * @param body the row's body text
 */
function incidentRefOf(body: string): string | null {
  return /^Incident:[ \t]*((?:[\w.-]+\/[\w.-]+)?#\d+)[ \t]*$/m.exec(body)?.[1] ?? null;
}

/**
 * The login that added `label` (`priority:chairman`, or #5032's `priority:emergency`) to the row LAST, or `null` when the history shows no such event.
 * @param number the row whose history is read
 * @param run runs a tracker command and returns its text
 * @param label the label whose newest event is read, `priority:chairman` by default
 */
export function newestLabeller(number: number, run: (args: string[]) => string, label: string = CHAIRMAN_PRIORITY_LABEL): string | null {
  return codeHostRows().newestLabellerOf({ number, label, run });
}
