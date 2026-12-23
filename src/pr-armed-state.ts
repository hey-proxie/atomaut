// module: ARMED MEANS "NOTHING LEFT TO ARM", AND ONE PLACE DECIDES WHETHER A PR IS ARMED -- core's side of it (#2046; moved into the GitHub plugin by A11-160, step 5)
//
// The rule (merged, auto-merging, or sitting in the merge queue), the queries that ask it and the reading of the queue's history all moved into `plugins/github/rows/armed-state.ts`, behind the code host's
// `rows`; they are GitHub's language. This file keeps the delegates under their old names, so `arm-pr.ts`, `auto-arm-sweep.ts` (which re-exports `armedFromApi`, because `work-gate.ts` reads it from there),
// `approved-unqueued.ts` and `queue-table.ts` still ask ONE definition, and it keeps the one thing that is core's: the verdict `arm-pr` and the sweep give about a pull request the queue ejected (#3487).
//
// It used to be leaf-shaped, importing nothing, because both arming doors ran under a bare `actions/checkout`. They still do: the delegates load the code host from the checkout's own `plugins/github` by
// `require` (`src/plugins/code-host-slot.ts`), which needs no install and no build.
import { join } from "node:path";
import { delegate, delegates } from "./plugins/rows.ts";
import { declaredGhAccount } from "./gh-identity.ts";
import { GITHUB_ROLES, homeHostConfig, roleIdentity, type GithubRole, type HostConfig } from "./host-config.ts";
import { personHoldOf, personHoldWords } from "./person-hold.ts";
import type { QueueEjection } from "./plugins/contracts/code-host-rows.ts";
import { REVIEWER_GH_CONFIG_DIR } from "./reviewer-gh-config-dir.ts";

export const { armedQueryArgs, armedFromApi, armedReason, ejectionQueryArgs, queueEjectionOf } = delegates("armedQueryArgs", "armedFromApi", "armedReason", "ejectionQueryArgs", "queueEjectionOf");

const readQueueEjection = delegate("readQueueEjection");

type Ask = { number: string | number; repo: string; run?: (ghArgs: string[]) => string };
type Refusal = { kind: "ejected" | "held" | "cannot-ask"; why: string };

/**
 * #3487: THE ONE PLACE THE ARMING PATHS ASK "WAS THIS PR EJECTED, AND IS ITS HEAD UNMOVED?" -- `arm-pr` and the `auto-arm-sweep` both call it, so neither can queue what the other refuses. The code host's
 * `readQueueEjection` decides, this only asks it.
 *
 * Measured 2026-10-04 on `a11ign/a11ign#3460`: approved, CLEAN, head `11aa53a` throughout, armed by `a11ign-ci` FOUR times and ejected for `failed_checks` four times, each pass about seven minutes of CI on a run
 * that could only fail the same way. #3019 fixed the REPORT; the two doors that arm kept re-queueing.
 *
 * `cannot-ask` IS A REFUSAL TO ARM, NOT A CLEAR: a refused read is `null`, and `null` is never "not ejected" -- the direction `armabilityOf` already takes for an unreadable label list. Both callers already have
 * a "could not ask" outcome, and it is that one.
 *
 * A PULL REQUEST A PERSON HOLDS IS NOT ARMED EITHER (HEY-305): the same read carries what that is decided from, so no arming path can ask one and not the other.
 *
 * `ask` names the pull request. Its `run` is the caller's own executor while the caller has not moved (the sweep's, the gate's), or absent: the code host runs it.
 */
export function ejectionVerdict(ask: Ask): { kind: "clear" } | Refusal {
  const read = readEjectionOr(ask);
  if ("kind" in read) return read;
  const held = heldVerdict(ask.number, read.ejection);
  if (held.kind !== "clear") return held;
  if (!read.ejection.ejected) return { kind: "clear" };
  const { removedAt } = read.ejection;
  return { kind: "ejected", why: `the merge queue EJECTED it for failed checks${removedAt ? ` at ${removedAt}` : ""} `
    + "and nothing has been pushed to its head since. Arming it again without a push re-enters the queue and fails the "
    + "same way (and makes the entries behind it rebuild); the remedy is a push to the head" };
}

/** Whether a person holds the pull request `ask` names, for a write that readies it without arming it (HEY-305). `cannot-ask` is a refusal, as for {@link ejectionVerdict}. */
export function personHoldVerdict(ask: Ask): { kind: "clear" } | Refusal {
  const read = readEjectionOr(ask);
  return "kind" in read ? read : heldVerdict(ask.number, read.ejection);
}

/** The merge queue's history of pull request `number` of `repo`, read through `run`, or the refusal for a read that failed. */
function readEjectionOr({ number, repo, run }: Ask): { ejection: QueueEjection } | Refusal {
  let ejection;
  try {
    ejection = readQueueEjection({ number, repo, run });
  } catch (cause) {
    return { kind: "cannot-ask", why: `could not read #${number}'s merge-queue history: ${(cause as Error).message}` };
  }
  return ejection === null ? { kind: "cannot-ask", why: `the API did not return #${number}'s merge-queue history` } : { ejection };
}

function heldVerdict(number: string | number, { holdEvents }: QueueEjection): { kind: "clear" } | Refusal {
  const hold = holdEvents === undefined ? null : personHoldOf({ ...holdEvents, own: boardAccounts() });
  return hold === null ? { kind: "clear" }
    : { kind: "held", why: `#${number} is ${personHoldWords(hold)}; it stays until a person marks it ready or a new commit is reviewed` };
}

/** The `gh` config directory each role's login is held in on a host with user accounts. */
const ACCOUNT_DIRS: Partial<Record<GithubRole, (host: HostConfig) => string>> = {
  workers: (host) => join(host.gh.workers, "gh"), managers: (host) => join(host.gh.leads, "gh"), reviewer: () => REVIEWER_GH_CONFIG_DIR,
};

/**
 * The accounts the board itself acts as: each role's App slug, or, for a role on a user account, the login its `gh` directory holds. NOT `declaredIdentities`, which also lists the chairman's logins, and those are a person's.
 * A `host` with no readable declaration has none, so everyone is a person.
 */
export function boardAccounts(host: HostConfig | null = declaredHost()): string[] {
  if (host === null) return [];
  return GITHUB_ROLES.flatMap((role) => {
    const identity = roleIdentity(host, role);
    if (identity.mode === "github-apps") return identity.slug ? [identity.slug] : [];
    const dir = ACCOUNT_DIRS[role]?.(host);
    const login = dir === undefined ? null : declaredGhAccount({ env: { GH_CONFIG_DIR: dir }, host }).login;
    return login === null ? [] : [login];
  });
}

function declaredHost(): HostConfig | null {
  try {
    return homeHostConfig();
  } catch {
    return null;
  }
}
