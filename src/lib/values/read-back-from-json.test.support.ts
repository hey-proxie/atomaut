/**
 * `value` as a JSON file gives it back: a field that is undefined is gone, a date is text, and a symbol is not kept.
 * @param value the value to write and read back
 */
export function readBackFromJson<T>(value: T): T {
  const written = JSON.stringify(value);
  return JSON.parse(written);
}
