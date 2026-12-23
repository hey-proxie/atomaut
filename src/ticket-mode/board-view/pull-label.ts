// @ts-check

/**
 * A pull request's address as the board names it: `owner/repo #number`, read off its url.
 * @param url the pull request's address on GitHub
 */
export function pullLabel(url: string): string {
  return url.replace("https://github.com/", "").replace("/pull/", " #");
}
