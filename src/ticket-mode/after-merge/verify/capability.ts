// @ts-check
/**
 * Its functions are PURE: they do no I/O, so a later edit must not add any.
 * A check this host cannot run is a routing problem, not a failure.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { NothingToFile } from "../../run-filing/nothing-to-file.types.ts";
import { oneLine } from "../../wait-on/wait-types.ts";
import type { CheckRecord, ChecksFile } from "../checks.ts";
import { closeCheck, EVIDENCE_CHARS } from "../checks.ts";
import type { CheckRunner, Declined, ParkRequest } from "./capability.types.ts";


/** The name of the runner that is this host's own verifier run. */
export const VERIFIER_RUNNER = "this host's verifier run";

/**
 * Who can run what a verifier run said it lacked: a machine (the one with the chairman's Mac, say), or this host's own verifier once the tool gives it a way (HEY-412: `ticket:plant-failure`). A capability no runner has is
 * missing, and is filed as a ticket. A runner that is added here takes the checks parked on what it has from the next sweep: they are marked routed and given to a verifier run (`queueVerifiers`), once for each try the check
 * has left, or once when it has none. A routed check whose tries end with no answer is closed failed with no result (`spent-tries.ts`). A test registers one and removes it.
 */
export const CHECK_RUNNERS: CheckRunner[] = hostRunners(process.platform);

/**
 * The runners a board on `platform` starts with. `sqlite3` is what a verifier run said it lacked to read a run log, which `ticket:run-log` reads on every platform (HEY-613). `ticket:plant-failure` plants a systemd user unit, so only a Linux host's verifier runs have
 * that one: elsewhere the capability stays missing, and its ticket is filed.
 * @param platform the operating system the board runs on
 */
export function hostRunners(platform: NodeJS.Platform): CheckRunner[] {
  return [{ name: VERIFIER_RUNNER, has: ["sqlite3", ...(platform === "linux" ? ["plant-failing-unit"] : [])] }];
}

/** The longest a capability's name may be. */
export const CAPABILITY_CHARS = 40;

/** A capability as the verifier names it: lower case words joined by hyphens, such as `chairman-mac` or `board-key`. */
const CAPABILITY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A capability as a verifier run wrote it ("Chairman Mac", "board key"), kept as a name, or why it is not one.
 * @param text what the verifier run wrote for the capability
 */
export function capabilityOf(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const name = text.trim().toLowerCase().replaceAll(/[\s_]+/g, "-");
  return name.length <= CAPABILITY_CHARS && CAPABILITY.test(name) ? name : null;
}

/**
 * The name of a runner that has `capability`, or null when none does.
 * @param capability the capability a check needs
 * @param runners the runners to search, the first one that has it wins
 */
export const runnerWith = (capability: string, runners: readonly CheckRunner[] = CHECK_RUNNERS): string | null => runners.find(({ has }) => has.includes(capability))?.name ?? null;

/**
 * The request a capability's ticket was filed with, as another check parked on it records, or undefined when none is filed.
 * @param file the checks file to read
 * @param capability the capability whose ticket is looked for
 */
const requestFor = (file: ChecksFile, capability: string): string | undefined => Object.values(file.checks).find((check) => check.needs?.capability === capability && check.needs.request !== undefined)?.needs?.request;

/**
 * The file with open check `id` parked on `capability`: it stays open and is given to no verifier run, it carries what the run said it lacked, and it takes the request an earlier check parked on the same capability filed. A check that is
 * not open is left as it was. One whose request for that capability already found nothing to file closes failed, unless a runner has it now, so it is not asked for again and again (HEY-555).
 * @param file the checks file to change
 * @param id the key of the check to park
 * @param park the capability to park it on, and why
 * @param park.capability the capability the check needs
 * @param park.why what the verifier run said it lacked
 * @param park.runners the runners to search for the capability
 * @param park.now the time of the run's verdict
 */
export function parkCheck(file: ChecksFile, id: string, park: ParkRequest): ChecksFile {
  const { capability, why, runners = CHECK_RUNNERS } = park;
  const check = file.checks[id];
  if (check === undefined || check.state !== "open") return file;
  const request = requestFor(file, capability);
  const routedTo = runnerWith(capability, runners);
  if (routedTo === null && check.declinedNeed?.capability === capability) return failedForWant(file, { id, ...check.declinedNeed }, park.now);
  const parked: CheckRecord = { ...check, verifier: { run: null, tries: check.verifier?.tries ?? 0 }, needs: { capability, why, ...(request !== undefined && { request }), ...(routedTo !== null && { routedTo }) } };
  return { checks: { ...file.checks, [id]: parked } };
}

/**
 * The file with a check closed failed, for want of the capability no ticket was written for.
 * @param file the checks file to change
 * @param declined the check and what was declined for it
 * @param declined.id the check's id
 * @param declined.capability the capability no ticket was written for
 * @param declined.reason why there was nothing to file
 * @param now the time it closes
 */
function failedForWant(file: ChecksFile, { id, capability, reason }: Declined, now: number): ChecksFile {
  const evidence = `cannot run here for want of ${capability}, and the request for it found nothing to file: ${oneLine(reason)}`;
  const closed = closeCheck(file, id, { request: { result: "failed", evidence: evidence.slice(0, EVIDENCE_CHARS), by: "board" }, now });
  return closed.ok ? closed.file : file;
}

/**
 * The file with each check parked on a capability whose request, one of `ended`, found nothing to file and named no ticket (HEY-555), given back to a verifier run with the reason. A request that named one stands as a filed one does.
 * @param file the checks file to change
 * @param ended what each request found, by request
 */
export function endNeedWithNothingToFile(file: ChecksFile, ended: ReadonlyMap<string, NothingToFile>): ChecksFile {
  const returned = Object.values(file.checks).flatMap((check): CheckRecord[] => {
    const { needs } = check;
    const found = needs?.request === undefined ? undefined : ended.get(needs.request);
    const isLeftParked = found === undefined || found.tickets.length > 0;
    if (needs === undefined || isLeftParked || check.state !== "open") return [];
    return [{ ...withoutKeys(check, "needs"), verifier: { run: null, tries: 0 }, declinedNeed: { capability: needs.capability, reason: found.reason } }];
  });
  return returned.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(returned.map((check) => [check.id, check])) } };
}

/**
 * The open checks parked on a capability no runner has, and no ticket is filed for, by capability, oldest first: the board files one ticket for each.
 * @param file the checks file to read
 * @param runners the runners to search for each capability
 */
export function missingCapabilities(file: ChecksFile, runners: readonly CheckRunner[] = CHECK_RUNNERS): Map<string, CheckRecord[]> {
  const missing = new Map<string, CheckRecord[]>();
  const byListing = Object.values(file.checks).toSorted((a, b) => a.listedAt - b.listedAt);
  for (const check of byListing) {
    const capability = check.needs?.capability;
    if (capability !== undefined && isTicketNeeded(check, runners)) missing.set(capability, [...(missing.get(capability) ?? []), check]);
  }
  return missing;
}

/**
 * Whether an open check is parked on a capability that no runner has and no ticket is filed for.
 * @param check the check record to test
 * @param runners the runners to search for its capability
 */
function isTicketNeeded(check: CheckRecord, runners: readonly CheckRunner[]): boolean {
  const needs = check.needs;
  return check.state === "open" && needs !== undefined && needs.request === undefined && runnerWith(needs.capability, runners) === null;
}

/**
 * The file with `request` (the writer run that was queued) recorded on every open check parked on `capability`.
 * @param file the checks file to change
 * @param capability the capability whose parked checks take the request
 * @param request the writer run queued for it
 */
export function recordCapabilityRequest(file: ChecksFile, capability: string, request: string): ChecksFile {
  const asked = Object.values(file.checks).flatMap((check): CheckRecord[] => {
    const { needs } = check;
    const isUnasked = check.state === "open" && needs?.capability === capability && needs.request === undefined;
    return isUnasked ? [{ ...check, needs: { ...needs, request } }] : [];
  });
  return asked.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(asked.map((check) => [check.id, check])) } };
}

/**
 * The file with each parked check whose capability a runner now has marked as routed to it, and each whose capability no runner has any more unmarked. Returns `file` itself when nothing changes.
 * @param file the checks file to change
 * @param runners the runners to search for each capability
 */
export function routeParked(file: ChecksFile, runners: readonly CheckRunner[] = CHECK_RUNNERS): ChecksFile {
  const changed = Object.values(file.checks).flatMap((check) => {
    const needs = check.needs;
    if (needs === undefined || check.state !== "open") return [];
    const routedTo = runnerWith(needs.capability, runners);
    if (routedTo === (needs.routedTo ?? null)) return [];
    const rest = withoutKeys(needs, "routedTo");
    return { ...check, needs: routedTo === null ? rest : { ...rest, routedTo } };
  });
  return changed.length === 0 ? file : { checks: { ...file.checks, ...Object.fromEntries(changed.map((check) => [check.id, check])) } };
}

/**
 * The request that files a capability's one ticket: what is missing, and the checks that could not run for want of it. It does not start with "Follow-up to", which is a failed check's.
 * @param capability the capability the ticket is for
 * @param checks the parked checks, each with its id, its line and what it lacks
 */
export function capabilityRequest(capability: string, checks: readonly Pick<CheckRecord, "id" | "line" | "needs">[]): string {
  const listed = checks.map((check) => `- ${check.id}: ${check.line}\n  What the verifier said it lacked: ${check.needs?.why ?? ""}`);
  return [`Runner needed: ${capability}.`, "", `These After-merge checks cannot run on this host because it lacks \`${capability}\`. They are parked, not failed. A runner that has it takes them; or the check is closed another way.`, "", ...listed, "",
    "A person who runs one of these checks by hand records its result with the `record_check` tool of the board's MCP server. The ticket and its ask name this call, not a raw POST:",
    ...checks.map(({ id }) => `- record_check(id: "${id}", result: "passed" or "failed", evidence: "<one line saying what was seen>", confirm: true)`)].join("\n");
}
