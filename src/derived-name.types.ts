/** What one consumer accepts as a name. */
export type NameRule = Readonly<{
  /** The characters a name may hold, as the inside of a regular expression's character class (`a-z0-9_-`). Any other character becomes `-`, after the name is lowercased. */
  chars: string;
  /** The name must start with a lowercase letter; one that does not is prefixed `x-`. */
  startsWithLetter?: boolean;
  /** Runs of `-` are collapsed, a leading or trailing `-` is trimmed, and a name left empty is `repo`. */
  tidy?: boolean;
  /** The name may end in `-<digits>`. When it may not, `-repo` is appended to one that does. */
  trailingNumber: boolean;
  /** The longest name. A longer one becomes `<head><tail>-<hash>` ({@link derivedName}). */
  maxLength?: number;
}>;
