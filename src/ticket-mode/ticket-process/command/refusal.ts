// @ts-check
/** How a call of `atomaut process` ends when nothing was done: the refusal, its exit code and the usage. */

export const USAGE = [
  "usage: atomaut process start --name=<name> --limit=<30m|6h> [--dir=<folder>] [--port=<n>]... [--health=<url>] [--env=<NAME>]... -- <command>",
  "       atomaut process list [--json]",
  "       atomaut process log <name> [--lines=<n>]",
  "       atomaut process restart <name>",
  "       atomaut process stop <name>",
].join("\n");

export const REFUSED_EXIT = 1;
export const USAGE_EXIT = 2;

/** Nothing was done, for the reason it gives; `main` says it and exits with `code`. */
export class RefusalError extends Error {
  override name = "RefusalError";
  readonly code: number;
  constructor(message: string, code: number = REFUSED_EXIT, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}
