/** The HTTP status `gh` printed (`gh: Not Found (HTTP 404)`) on the `error` it threw, or `null` when it printed none (a timeout, a missing binary, a fixture's bare `Error`). */
export function refusalStatus(error: any): number | null {
  const found = /\(HTTP (\d{3})\)/.exec(`${error?.stderr ?? ""}\n${error?.message ?? ""}`);
  return found ? Number(found[1]) : null;
}
