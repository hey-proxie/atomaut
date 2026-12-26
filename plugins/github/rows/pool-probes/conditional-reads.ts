/**
 * One GET of a REST `path`, with its headers and the status line (`-i`), for `parseReply` to read: `gh` exits 1 on a 304, so the status is read from the text.
 * `-H` COMES FIRST on a conditional call because the ledger keeps the first two words of a command (`api -H`), which counts the conditional reads apart.
 * The call sits in the plugin and not at its call site, since a file that holds a `gh` call baseline takes no new call shape (ADR 0046).
 * @param path the REST path to GET
 * @param etag the ETag the last answer carried, or null for a plain read
 */
export function conditionalGetArguments(path: string, etag: string | null): string[] {
  return ["api", ...(etag === null ? [] : ["-H", `If-None-Match: ${etag}`]), "-i", path];
}

/**
 * One pull request's detail, asking the fields `fields` names (the same list the open-PR listing asks, so a view and a list cannot disagree about shape).
 * @param number the pull request's number
 * @param fields the comma-separated `--json` fields to ask
 */
export function pullViewArguments(number: number, fields: string): string[] {
  return ["pr", "view", String(number), "--json", fields];
}
