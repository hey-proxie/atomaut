/**
 * Reads machine-readable truth only (registry, remote, labels, state, the edge), never prose.
 * Imports no binding from `work-gate.ts`, which would be a cycle through `org-health.ts`, so the order cap and the `gh` runner arrive as arguments.
 */
import { spawnSync } from "node:child_process";
import { READY_LABEL } from "../claims/claim-labels.ts";
import { subjectMention, subjectRef } from "../review/review-attribution.ts";
import { releaseReferencesOf, umbrellaEdge } from "../holds/wait-condition.ts";
import { rows } from "../plugins/rows.ts";

/** How many distinct release facts one tick reads. A BOUND ON THE SPEND, NOT A TARGET: a few waits cite the same one or two packages and tags. */
export const MAX_RELEASE_READS = 8;
const REGISTRY_TIMEOUT_SECONDS = 20;
/** Who hears about a row held on a satisfied condition: `product-manager`, the first reader for rows and process, and not `ceo` (#4005). */
const REPORTED_TO = "product-manager";

/**
 * What the facts are read WITH. `null` from either is a read that failed, which `conditionHolds` calls unknown.
 */
export type ReleaseReaders = { distTags: (pkg: string) => Record<string, string> | null, tagExists: (tag: string) => boolean | null };

/**
 * A PACKAGE'S DIST-TAGS FROM THE REGISTRY, or `null` when the read failed. The registry is the authority and the publish workflow's log is not: the registry lags a publish
 * by minutes (measured 2026-10-07: `changeset publish` at 17:13:01Z, `next` visible at 17:15Z), so a wait that read the log would clear before the thing it waits for exists.
 * `-f` makes a 404 (never published) a failed read too, which is an unknown: it cannot be mistaken for "not published" and release a hold early.
 * A body that is not JSON is a failed read too.
 * @param pkg the package name, scoped names included
 */
export function registryDistTags(pkg: string): Record<string, string> | null {
  const url = `https://registry.npmjs.org/-/package/${pkg.replace("/", "%2f")}/dist-tags`;
  const result = spawnSync("curl", ["-sSf", "--max-time", String(REGISTRY_TIMEOUT_SECONDS), "-H", "Accept: application/json", url], { encoding: "utf8" });
  if (result.status !== 0) return null;
  return parseDistTags(result.stdout);
}

function parseDistTags(stdout: string): Record<string, string> | null {
  try {
    const tags = JSON.parse(stdout);
    return tags !== null && typeof tags === "object" && !Array.isArray(tags) ? tags : null;
  } catch {
    return null;
  }
}

/**
 * WHETHER A TAG EXISTS ON THE REMOTE, or `null` when the read failed. `matching-refs` answers an empty list for a tag that is absent, so no HTTP status has to be told
 * apart from "absent" (a 404 from `git/ref` would be absent OR forbidden); it matches by PREFIX, so the exact ref is compared.
 * @param tag the tag to look for
 * @param options what the read runs with
 * @param options.run runs a tracker command and returns its text
 * @param options.repo gives the repository the tag is looked for in
 */
export function remoteTagExists(tag: string, { run, repo }: { run: (args: string[]) => string; repo: () => string; }): boolean | null {
  try {
    return rows().tagExistsOn({ repo: repo(), tag, run });
  } catch {
    return null;
  }
}

/**
 * THE RELEASE FACTS THE ITEMS' WAITS NAME, each read once. A reference past `limit` is left OUT, which is an unknown and never "not published".
 * @param options what the facts are read from
 * @param options.items the items whose waits name the facts
 * @param options.readers the registry and remote reads
 * @param options.limit the most distinct facts read, `MAX_RELEASE_READS` by default
 */
export function readReleaseFacts({ items, readers, limit = MAX_RELEASE_READS }: { items: import("../holds/wait-condition.types.ts").WaitItem[]; readers: ReleaseReaders; limit?: number; }): Record<string, Record<string, string> | boolean> {
  const releases: Record<string, Record<string, string> | boolean> = {};
  for (const ref of releaseReferencesOf(items).slice(0, limit)) {
    const fact = ref.kind === "npm" ? readers.distTags(ref.pkg) : readers.tagExists(ref.tag);
    if (fact !== null) releases[ref.key] = fact;
  }
  return releases;
}

/**
 * @param stale the stale wait
 * @param stale.item the item the wait is on
 * @param stale.wait the wait and its state
 * @returns a release-state wait holding a `ready` row: the shape this row reports
 */
const isHeldReadyRow = ({ item, wait }: import("../holds/wait-condition.types.ts").StaleWait): boolean => item.kind === "row" && item.labels.includes(READY_LABEL)
  && (wait.state === "published" || wait.state === "latest-next" || wait.state === "tagged");

/**
 * THE STALE WAITS THIS MODULE OWNS, and the rest, which keep `staleWaitOrders`'s text: a release wait on a `ready` row is reported as what it is.
 * @param stale the stale waits the tick found
 */
export function splitHeldOnSatisfied(stale: import("../holds/wait-condition.types.ts").StaleWait[]): { held: import("../holds/wait-condition.types.ts").StaleWait[]; rest: import("../holds/wait-condition.types.ts").StaleWait[]; } {
  return { held: stale.filter(isHeldReadyRow), rest: stale.filter((s) => !isHeldReadyRow(s)) };
}

/**
 * ONE ORDER PER ROW HELD ON A SATISFIED CONDITION, to `product-manager`: the row, the condition now true, and the fields to remove.
 * @param held the rows held on a satisfied condition, with their waits
 * @param options the order cap
 * @param options.limit the most orders one tick emits
 */
export function heldOnSatisfiedOrders(held: import("../holds/wait-condition.types.ts").StaleWait[], { limit }: { limit: number; }): any[] {
  return held.slice(0, limit).map(({ item, wait, remove }) => {
    const discriminator = `${subjectRef(item.repoKey, item.number)}:${wait.key}`;
    return { session: REPORTED_TO, cause: "org-health", subject: `held-on-satisfied-${subjectRef(item.repoKey, item.number)}`, discriminator,
      prompt: `A ROW IS HELD ON A SATISFIED CONDITION. ${subjectMention(item)} is \`ready\` and declares \`Waiting-for: ${wait.text}\`; that is TRUE now (read from the `
        + `${wait.state === "tagged" ? "remote" : "registry"}), so nothing is being waited for and the row is still held. REMOVE: ${remove.join("; ")}. `
        + "If the row needs a LATER condition, write it as the new `Waiting-for:` line instead.",
      causeKey: `${REPORTED_TO}/org-health/held-on-satisfied-order@${discriminator}` };
  });
}

/**
 * A `ready` row held by a native edge onto an open row of `doneWhens` (more than one) done-whens, naming no condition.
 */
export type UmbrellaEdge = { item: import("../holds/wait-condition.types.ts").WaitItem, blocker: number, doneWhens: number };

/**
 * EVERY UMBRELLA EDGE AMONG THE ITEMS. A blocker that is not among the open rows the tick read is not judged (its done-whens are not known, and an unknown is not an
 * umbrella); a row of one done-when has nothing to choose between. Only the first repository's rows: a `repoKey` row's edge names a row of another tracker.
 * @param options what the edges are read from
 * @param options.items the open items the tick read
 */
export function umbrellaEdges({ items }: { items: import("../holds/wait-condition.types.ts").WaitItem[]; }): UmbrellaEdge[] {
  const rows = items.filter((item) => item.kind === "row" && item.repoKey === undefined);
  const bodyOf = new Map(rows.map((row) => [row.number, row.body]));
  return rows.filter((row) => row.labels.includes(READY_LABEL)).flatMap((item) => (item.blockers ?? []).flatMap((blocker) => {
    const body = bodyOf.get(blocker);
    const edge = body === undefined ? null : umbrellaEdge({ holderBody: item.body, blocker: { number: blocker, body } });
    return edge ? [{ item, blocker, doneWhens: edge.doneWhens }] : [];
  }));
}

/**
 * ONE ORDER PER UMBRELLA EDGE, to `product-manager`. It says what the edge is waiting for (ALL of the blocker's done-whens) and the two ways out.
 * The edge does not say which done-when this row needs, so the order asks for a condition instead.
 * @param edges the umbrella edges, from `umbrellaEdges`
 * @param options the order cap
 * @param options.limit the most orders one tick emits
 */
export function umbrellaEdgeOrders(edges: UmbrellaEdge[], { limit }: { limit: number; }): any[] {
  return edges.slice(0, limit).map(({ item, blocker, doneWhens }) => {
    const discriminator = `${item.number}:${blocker}`;
    return { session: REPORTED_TO, cause: "org-health", subject: `umbrella-edge-${item.number}`, discriminator,
      prompt: `AN EDGE ONTO AN UMBRELLA ROW. #${item.number} is \`ready\` and held by a native \`blocked-by\` edge onto #${blocker}, a row of ${doneWhens} done-whens; the edge `
        + `clears only when #${blocker} CLOSES, which is when ALL ${doneWhens} are done, and it does not say which one this row needs. WRITE THE CONDITION INSTEAD: `
        + "a `Waiting-for:` line (`published <pkg>@<dist-tag>`, `<pkg> latest = next`, `tagged <tag>`, `closed #n`, `merged #n`) and remove the edge; or, if the row "
        + `really waits on #${blocker} whole, name the done-when with \`Waits-on-done-when: ${blocker}.<k>\`.`,
      causeKey: `${REPORTED_TO}/org-health/umbrella-edge-order@${discriminator}` };
  });
}
