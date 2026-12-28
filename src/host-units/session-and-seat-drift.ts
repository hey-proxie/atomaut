/**
 * The model each live session and each persistent seat is expected to run, and the findings for one that runs another model, or a seat that is not running.
 */
import { absentSeats } from "../agents/herdr-agents.ts";
import { isUnreadable } from "../lib/unreadable.ts";
import { rows } from "../plugins/rows.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { persistentEntries } from "../project/project-roles.ts";
import { DECLARED_CLAUDE_MODELS, HAIKU_MODEL_ID, HAIKU_TIER_LABEL } from "../worker-profile.ts";
import { readSeats, readSessionModels, type SessionModelDependencies } from "./gh-wrapper-and-notes.ts";
import { type Finding } from "./host-drift-findings-and-notes.ts";
import type { SeatDependencies } from "./persistent-seat-notes.types.ts";
import type { ExpectedModels, RosterExpectation, TrackerKeysReader } from "./session-and-seat-drift.types.ts";
import type { DeclaredModelEntry, WorkerInstance } from "./session-and-seat-drift.types.ts";


/** @param [dependencies] @returns {Finding[]} */
export function sessionModelDrift(dependencies: SessionModelDependencies = {}): Finding[] {
  const sessions = readSessionModels(dependencies);
  const seatModels = sessions.length === 0 ? null : (dependencies.seatModels ?? readSeatModels)();
  const findings: Finding[] = [];
  for (const session of sessions) {
    const finding = sessionDrift(session, dependencies, seatModels);
    if (finding !== null) findings.push(finding);
  }
  return findings;
}

/**
 * The finding for one session on a model its worker does not expect, or `null` when it is on one that is expected, or none is read.
 * @param session the session's name, and the model it last answered with, or `null` when none is read
 * @param dependencies the seams the expectation is read with
 * @param seatModels the seat models already read, or `null` when there are no sessions
 */
function sessionDrift(session: ReturnType<typeof readSessionModels>[number], dependencies: SessionModelDependencies, seatModels: Parameters<typeof expectedModels>[2]): Finding | null {
  const { name, model } = session;
  const expected = expectedModels(name, dependencies, seatModels);
  if (model === null || expected === null || expected.ids.includes(model)) return null;
  return { unit: `session ${name}`, problem: "SESSION ON AN UNDECLARED MODEL", detail: modelDriftDetail(model, expected) };
}

/**
 * What the finding says about where the expectation came from and what, if anything, the reader can do.
 * @param model the model the session's last answer came from
 * @param expected the models the session is expected on, and where that expectation came from
 */
function modelDriftDetail(model: string, expected: ExpectedModels): string {
  const ids = expected.ids.map((i) => `\`${i}\``).join(", ");
  const found = `its last answer came from \`${model}\``;
  switch (expected.source) {
    case "roster": { return rosterDriftDetail(found, ids, expected);
    }
    case "tier": { return tierDriftDetail(found, ids, expected.row);
    }
    case "worker": { return workerDriftDetail(found, expected.ids);
    }
    default: { return `${found}; the org declares ${ids}. A resumed session keeps its saved model, not settings.json's. Run \`/model <alias>\` in that session: this check reads and cannot switch it.`;
    }
  }
}

/**
 * What the finding says about a session whose roster entry declares its model.
 * @param found where the session's last answer came from
 * @param ids the models the session is expected on, quoted
 * @param expected the roster's expectation
 */
function rosterDriftDetail(found: string, ids: string, expected: RosterExpectation): string {
  return `${found}; its roster entry declares \`${expected.declaredAs}\`${expected.declaredAs === expected.ids[0] ? "" : ` (${ids})`}. A resumed session keeps its saved model, not the roster's. `
    + `Run \`/model ${expected.declaredAs}\` in that session: this check reads and cannot switch it.`;
}

/**
 * What the finding says about a worker whose row carries the Haiku tier.
 * @param found where the session's last answer came from
 * @param ids the models the tier expects, quoted
 * @param row the number of the worker's row
 */
function tierDriftDetail(found: string, ids: string, row: number): string {
  return `${found}; row #${row} carries \`${HAIKU_TIER_LABEL}\`, so the tier expects ${ids}. The tier was not applied to this worker; this check reads and cannot switch it.`;
}

/**
 * What the finding says about an engineer instance, which may be on the org's models or on Haiku.
 * @param found where the session's last answer came from
 * @param expectedIds the models the worker is expected on
 */
function workerDriftDetail(found: string, expectedIds: string[]): string {
  return `${found}; the org declares ${expectedIds.filter((id) => id !== HAIKU_MODEL_ID).map((i) => `\`${i}\``).join(", ")}, and a worker may also be on \`${HAIKU_MODEL_ID}\` when the router chose it at its start. `
    + "A resumed session keeps its saved model, not settings.json's. Run `/model <alias>` in that session: this check reads and cannot switch it.";
}

/**
 * THE MODEL A SESSION IS EXPECTED TO RUN. Four things decide it, the most specific first:
 *
 * - **Its roster entry (#4762).** A persistent seat whose entry declares a `model` is expected on THAT model alone (#4740: a11ign#4760 declared the
 *   liaison on Haiku, and judging it against Sonnet called the declared state drift, with a remedy that would have undone the declaration). A declared
 *   alias this file cannot resolve ({@link declaredModelId}) yields `null`: nothing to judge it against, so not a finding -- the other answer is a guess.
 * - **Its row's tier (#4457).** A `tier:haiku` row gets a `claude-haiku-5-5` worker BY DESIGN (`HAIKU_TIER_LABEL`), so judging that worker against
 *   Sonnet alone called the intended state drift, and its remedy (`/model sonnet`) would have undone the saving the tier is for. A worker is named
 *   for its row, so the row's labels decide.
 * - **Its start (agent-org#795).** An engineer instance (`worker-<n>`, or `worker-<key>-<n>` for another tracker's row) is STARTED by the gate on a profile the router
 *   chose (`routeOnly`, `engineer-route.ts`): Sonnet (the org's declared model) or `HAIKU_MODEL_ID`, and a routed row carries no label saying which. So it is
 *   expected on the org's models OR Haiku. That is for engineer instances ONLY: a standing seat on Haiku is still the resumed-session drift this finding
 *   exists for (#2783), and the roster entry above is how a seat declares Haiku. A keyed worker's row is another tracker's, which `readRowLabels` cannot read
 *   (it would read the first tracker's row of that number), so it takes no tier from a label. A name that is not one of these is judged below.
 * - **The org's declared models.** Every other session, a seat declaring nothing.
 * @param name the session's name, as the roster and the herdr list give it
 * @param given the seams the expectation is read with
 * @param given.declared the models the org declares, by alias
 * @param given.rowLabels reads the labels of a worker's row
 * @param given.trackerKeys lists the keys of the trackers beyond the first
 * @param seatModels the model each persistent seat declares, read once per check ({@link readSeatModels})
 */
function expectedModels(name: string, { declared = DECLARED_CLAUDE_MODELS, rowLabels = readRowLabels, trackerKeys = readTrackerKeys }: SessionModelDependencies, seatModels: Readonly<Record<string, string>> | null): ExpectedModels | null {
  const seatModel = seatModels?.[name];
  if (seatModel !== undefined) {
    const id = declaredModelId(seatModel, declared);
    return id === null ? null : { ids: [id], source: "roster", declaredAs: seatModel };
  }
  const orgIds = Object.values(declared).map((m) => m.id);
  const worker = workerInstance(name, trackerKeys);
  if (worker === null) return { ids: orgIds, source: "org" };
  if (worker.key === "" && rowLabels(worker.number)?.includes(HAIKU_TIER_LABEL)) return { ids: [HAIKU_MODEL_ID], source: "tier", row: worker.number };
  return { ids: [...orgIds, HAIKU_MODEL_ID], source: "worker" };
}

/**
 * The labels of the row a worker is named for, or `null` when GitHub would not say. `gh api` spends the REST pool and not GraphQL's, which
 * the gate's every-tick reads already strain (#4148).
 * An unreadable row is `null`, not unlabelled, so the caller takes no tier from it.
 * @param row the number of the worker's row
 * @returns the row's label names, or `null` when they could not be read
 */
function readRowLabels(row: number): string[] | null {
  try {
    return rows().restLabelNamesOf({ repo: REPO, number: row, run: rows().runnerWith({ timeoutMs: 30_000 }) });
  } catch {
    return null;
  }
}

/**
 * The keys of the trackers beyond the first that the project declares, or `[]` when the declaration could not be read: an unreadable declaration
 * is "no key is known", so a keyed name is judged against the org's models alone, which fails toward the finding. Read lazily and on a keyed name only.
 * @returns
 */
function readTrackerKeys(): readonly string[] {
  try {
    return homeProjectDeclaration().tracker.map((tracker) => tracker.key).filter((key) => key !== "");
  } catch {
    return [];
  }
}

/**
 * The (tracker key, row) an engineer instance is named for, or `null` when the name is none: `worker-<n>` for the first tracker's row (key `""`) and
 * `worker-<key>-<n>` for a declared tracker's, the grammar `row-claim`'s `claimNames` writes. A key is never one that ends in `-<digits>`, so a name
 * cannot parse two ways, and a key no tracker declares (`worker-capture-2407`) names no worker's row.
 * @param name the session's name
 * @param trackerKeys lists the keys of the trackers the project declares
 * @returns the tracker key and row number the name is for, or `null`
 */
function workerInstance(name: string, trackerKeys: TrackerKeysReader): WorkerInstance | null {
  const found = /^worker-(?:([a-z0-9-]+)-)?([1-9][0-9]*)$/.exec(name);
  if (found === null) return null;
  const key = found[1] ?? "";
  const isKeyUnusable = key !== "" && (/-[0-9]+$/.test(key) || !trackerKeys().includes(key));
  if (isKeyUnusable) return null;
  return { key, number: Number(found[2]) };
}

/**
 * The model id a roster `model` stands for, or `null` when this file knows no id for it. The launcher passes the value to `--model` UNCHANGED
 * (`seatStartFlags`) and the `claude` CLI resolves it, so what can be resolved here is what the org itself names: a full id as written,
 * `haiku` as `HAIKU_MODEL_ID`, and the aliases `declared` is keyed by. A context suffix (`opus[1m]`) names a window, not a model, so it is dropped before comparing (not checked against a live transcript).
 * @param model @param {Record<string, { id: string }>} declared
 * @returns
 */
function declaredModelId(model: string, declared: Record<string, DeclaredModelEntry>): string | null {
  const base = model.replace(/\[[^\]]*\]$/, "");
  if (base.includes("-")) return base;
  if (base === "haiku") return HAIKU_MODEL_ID;
  return declared[base]?.id ?? null;
}

/**
 * The `model` each persistent seat's roster entry DECLARES (#4740), by seat name, or `null` when the roster would not be read. A seat that declares
 * none is absent from the table, and a malformed one is too: the launcher refuses it (`SEAT NOT STARTED`) and says so itself.
 * An unreadable roster is `null`, not an empty one, so the caller judges each seat against the org's models as before, and `persistentSeatNotes` names the roster.
 * @returns
 */
function readSeatModels(): Record<string, string> | null {
  try {
    return Object.fromEntries(persistentEntries().flatMap(({ name, model, refusal }) => model === undefined || refusal !== undefined ? [] : [[name, model]]));
  } catch {
    return null;
  }
}

/** @param [dependencies] @returns {Finding[]} */
export function persistentSeatDrift(dependencies: SeatDependencies = {}): Finding[] {
  const { seats, agents } = readSeats(dependencies);
  if (agents === null || isUnreadable(seats)) return [];
  return absentSeats(seats, agents).map((seat) => ({
    unit: `seat ${seat}`, problem: "PERSISTENT SEAT NOT RUNNING", seatAbsent: true,
    detail: `the roster marks \`${seat}\` persistent and herdr lists no workspace labelled \`${seat}\`, so whatever is routed to it is refused. `
      + "The work tick starts it on its next run; if it is still absent after one, that tick's `SEAT NOT STARTED` line says why." }));
}
