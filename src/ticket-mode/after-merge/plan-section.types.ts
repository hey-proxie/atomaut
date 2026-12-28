// @ts-check
import type { PlannedCheck } from "./checks.types.ts";
import type { ObserveSpec } from "./observe/watch-model.types.ts";

/** A ticket line as the plan's section copies it: its text, its fields by name, and the fields that spilled past their line. */
export type Written = { line: string; fields: Map<string, string>; spilled: Set<string> };

/** The fields of one planned check, by name. */
export type CheckFields = ReadonlyMap<string, string>;

/** A planned check's fields as the section gives them: its line, its fields, the names that spilled, and a reader of a named field. */
export type CheckInput = Readonly<{ line: string; fields: CheckFields; spilled: ReadonlySet<string>; value: FieldValue }>;

/** A planned check's fields with its runner and what it observes, before its evidence is read. */
export type PlannedCheckInput = CheckInput & Readonly<{ runner: string; observe: ObserveSpec | string | undefined }>;

/** Where the reader is: the index of the bullet it is in, and the field the bullet is reading, if any. */
export type Cursor = { top: number; field: string | null };

/** What one bullet of the section came to: the refusal it gives, or null, and the bullet's top line. */
export type BulletRead = Readonly<{ refusal: string | null; top: number }>;

/** A reader of one named field of a planned check. */
export type FieldValue = (name: string) => string | undefined;

/** What a planned check needs to say whether an observe spec is missing for a board line. */
export type ObserveRefusalNeed = { line: string; runner: string; observeText: string | undefined; fields: CheckFields };

/** What a planned check is made from, once its runner and escalation are read. */
export type PlannedCheckFields = { line: string; runner: string; escalation: string | undefined; observe: ObserveSpec | string | undefined; evidence: string; delay: number | undefined; ticket: string | undefined; reads: string | undefined };

/** The checks a plan's section holds, when it is read. */
export type PlannedChecksResult = { checks: PlannedCheck[] };

/** The reason a plan's section could not be read. */
export type PlanRefusal = { refusal: string };

/** A plan's section read as its checks, or as the refusal that says why it cannot be. */
export type PlannedChecksReading = PlannedChecksResult | PlanRefusal;
