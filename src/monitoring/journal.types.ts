/** A pattern the journal scrubs from what it keeps: its name, the regex it matches, and whether case is ignored. */
export interface SecretPattern {
  name: string;
  regex: string;
  ignoreCase?: boolean;
}
