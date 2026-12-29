import { present } from "../../lib/present.ts";
import type { CodeHost } from "../contracts/code-host.types.ts";
import type { WatchedOperation, WatchedRequest, WatchedRows } from "./watched-rows.types.ts";

export type { WatchedCall } from "./watched-rows.types.ts";

export function watchedRows(host: CodeHost): WatchedRows {
  const calls: WatchedRows["calls"] = [];
  const rows = Object.fromEntries(Object.entries(present(host.rows, "the row reads of the code host")).map(([op, member]) => {
    if (typeof member !== "function") return [op, member];
    return [op, (...commandArguments: WatchedRequest[]) => {
      calls.push({ op, request: commandArguments[0] });
      return (member as WatchedOperation).apply(host.rows, commandArguments);
    }];
  })) as unknown as NonNullable<CodeHost["rows"]>;
  return { host: { ...host, rows }, calls };
}
