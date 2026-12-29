/** The one reading of a thrown value's fields, for a caller that says what failed in its own words. PURE. */
import type { ThrownFields } from "./thrown.types.ts";

/** The fields of `error`, what was thrown: none when it is no object. */
export const thrownFields = (error: unknown): ThrownFields => (isWithFields(error) ? error : {});

const isWithFields = (value: unknown): value is ThrownFields => (typeof value === "object" && value !== null) || typeof value === "function";
