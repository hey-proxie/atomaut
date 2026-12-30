/** A GitHub answer that must be a list: `value` as an array, or a throw naming `field`, because no rows read is not "none". */


export function asArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${field}: an array was expected, got ${JSON.stringify(value)?.slice(0, 80)}`);
  return value;
}
