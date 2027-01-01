// @ts-check
/**
 * The journal line of one doctor row (HEY-653): what the board writes once a day, and what the store is searched for to tell which hosts write them and what another host's doctor said.
 * @module
 */
import { verdictOf } from "../../install/doctor/report.ts";
import type { DoctorLine } from "../after-merge/observe/watch-model.types.ts";

/** What each row's line starts with, after the board's own name. */
export const ROW_PREFIX = "doctor row: ";

/** `row` as one line to log. It states that it is info, so a failing row is no error of the board's. PURE. */
export const rowLine = (row: DoctorLine): string => `${ROW_PREFIX}${row.name}: ${verdictOf(row)}: ${row.detail} level=info`;
