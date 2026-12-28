/**
 * `value`, which is there. PURE. For a value the code around it knows is there though its type says it may not be: an entry a map was just given, or the row a test made.
 * A value that may well be missing is checked where it is read, with an answer for when it is.
 * @param value the value, whose type says it may be missing
 * @param what what it is, for the error: "the row named a"
 * @throws when there is no value, naming what was expected
 */
export function present<T>(value: T, what: string): NonNullable<T> {
  if (value === undefined || value === null) throw new Error(`expected ${what}, and there is none`);
  return value;
}
