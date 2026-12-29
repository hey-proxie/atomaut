import { thrownFields } from "../thrown.ts";

/** The HTTP status `gh` printed (`gh: Not Found (HTTP 404)`) on the `error` it threw, or `null` when it printed none (a timeout, a missing binary, a fixture's bare `Error`). */
export function refusalStatus(error: unknown): number | null {
  const { stderr, message } = thrownFields(error);
  const found = /\(HTTP (\d{3})\)/.exec(`${stderr ?? ""}\n${message ?? ""}`);
  return found ? Number(found[1]) : null;
}
