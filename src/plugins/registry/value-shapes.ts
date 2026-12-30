/** The shapes a value read from a manifest can have. */

/**
 * Whether a value is an object that is not a list.
 * @param value the value to test
 */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

export const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
