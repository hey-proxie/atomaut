import type { CodeHost } from "../contracts/code-host.types.ts";

export type WatchedCall = { op: string; request: any };

export function watchedRows(host: CodeHost): { host: CodeHost; calls: WatchedCall[] } {
  const calls: WatchedCall[] = [];
  const rows = Object.fromEntries(Object.entries(host.rows!).map(([op, member]) => {
    if (typeof member !== "function") return [op, member];
    return [op, (...args: unknown[]) => {
      calls.push({ op, request: args[0] });
      return (member as (...given: unknown[]) => unknown).apply(host.rows, args);
    }];
  })) as unknown as NonNullable<CodeHost["rows"]>;
  return { host: { ...host, rows }, calls };
}
