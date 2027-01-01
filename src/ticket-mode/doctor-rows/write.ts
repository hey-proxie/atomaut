// @ts-check
/**
 * The host's doctor rows, written to the board's journal once a UTC day (HEY-653). The monitoring store collects that journal, so a verifier run on another host reads them with `atomaut ticket:journal`.
 * The doctor takes minutes, so the pass starts it and does not wait. Rows of a doctor that ran over midnight are dropped, and the next pass asks again: logged after that midnight, they would read as the whole of the day before.
 * The day written is kept in a file of the state folder, so a restart writes no row twice. A doctor that gives no rows is asked again after an hour at the earliest.
 * @module
 */
import { join } from "node:path";

import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { endingWith } from "../../lib/running-work.ts";
import { readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import type { DoctorLine } from "../after-merge/observe/watch-model.types.ts";
import type { DoctorRead, DoctorRun } from "../board-routes/doctor-route.types.ts";
import { isBoardStopping } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { PoolDependencies } from "../pool/pool-seams.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { rowLine } from "./row-line.ts";
import type { KeptRows, RowsState } from "./write.types.ts";

export const RETRY_MS = 60 * 60_000;
/** Set to `off` on a throwaway board (a capture, a load measurement, a test's), which is no host to read: its doctor would only start programs. */
export const DOCTOR_ROWS_ENV = "ATOMAUT_DOCTOR_ROWS";

/** The doctor whose rows a board in `environment` writes, as the pool's `doctorRows` takes it: `doctor`, or none where {@link DOCTOR_ROWS_ENV} says off. PURE. */
export const doctorRowsSeam = (environment: Readonly<Record<string, string | undefined>>, doctor: DoctorRun): Pick<PoolDependencies, "doctorRows"> => (environment[DOCTOR_ROWS_ENV] === "off" ? {} : { doctorRows: doctor });

const states = new WeakMap<PoolContext, RowsState>();

/** Where the board of `stateDirectory` keeps the day it wrote its rows. */
export const doctorRowsPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "doctor-rows.json");

/** Start writing the rows of the board of `context`, when they are due and no write is under way. Not waited for. A pool made without `deps.doctorRows` writes none. */
export function writeDoctorRows(context: PoolContext): void {
  const { doctorRows: doctor } = context.deps;
  if (doctor === undefined) return;
  const state = stateOf(context);
  if (state.pending !== null || !isDue(state.kept, context.now())) return;
  state.pending = endingWith(readAndWrite(context, doctor), () => { state.pending = null; });
}

/** Settles once the write {@link writeDoctorRows} last started for `context` has ended (at once when none is under way). */
export const doctorRowsSettled = (context: PoolContext): Promise<void> => states.get(context)?.pending ?? Promise.resolve();

function stateOf(context: PoolContext): RowsState {
  const held = states.get(context);
  if (held !== undefined) return held;
  const state: RowsState = { kept: keptRows(doctorRowsPath(context.settings.stateDir)), pending: null };
  states.set(context, state);
  return state;
}

/** What the file at `path` keeps. One that is missing or cannot be read keeps nothing, so the rows are written. */
function keptRows(path: string): KeptRows {
  const read = attempt(() => JSON.parse(readKept(path) ?? "{}") as Record<string, unknown> | null);
  const { written, failedAt } = (read.ok ? read.value : null) ?? {};
  return { ...(typeof written === "string" && { written }), ...(typeof failedAt === "number" && { failedAt }) };
}

/** Whether the rows are to be written at `now`: the day `written` is not this UTC day, and no doctor failed (`failedAt`) within {@link RETRY_MS}. PURE. */
const isDue = ({ written, failedAt }: KeptRows, now: number): boolean => written !== dayOf(now) && (failedAt === undefined || now - failedAt >= RETRY_MS);

const dayOf = (at: number): string => new Date(at).toISOString().slice(0, "2027-01-01".length);

async function readAndWrite(context: PoolContext, doctor: DoctorRun): Promise<void> {
  const startedOn = dayOf(context.now());
  const read = await readRows(doctor);
  if (!("lines" in read)) await noteFailure(context, read.failure);
  else if (dayOf(context.now()) === startedOn) await writeRows(context, read.lines);
}

/** What `doctor` gives, with a doctor that throws as one that failed. */
async function readRows(doctor: DoctorRun): Promise<DoctorRead> {
  const ran = await attemptAsync(doctor);
  return ran.ok ? ran.value : { failure: messageOf(ran.error) };
}

async function writeRows(context: PoolContext, rows: readonly DoctorLine[]): Promise<void> {
  for (const row of rows) log(rowLine(row));
  await keep(context, { written: dayOf(context.now()) });
}

/** Say in `context`'s log `why` the doctor gave no rows, and keep when. A child the board's own stop cut is no failure of the doctor's, so the next board asks at once. */
async function noteFailure(context: PoolContext, why: string): Promise<void> {
  if (isBoardStopping()) return;
  log(`the doctor did not run, so its rows are not written; it is asked again in an hour: ${why}`);
  await keep(context, { ...stateOf(context).kept, failedAt: context.now() });
}

async function keep(context: PoolContext, kept: KeptRows): Promise<void> {
  stateOf(context).kept = kept;
  const saved = await attemptAsync(() => writeKept(doctorRowsPath(context.settings.stateDir), `${JSON.stringify(kept)}\n`));
  if (!saved.ok) log(`what the board keeps of its doctor rows cannot be saved, so a restart may ask the doctor and write them again: ${messageOf(saved.error)}`);
}
