/**
 * One page drawn by running `trace` as a child process.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { GH_MAX_BUFFER } from "../github-reads/conditional-github-reads.ts";
import type { Held } from "../reports/memory-share.types.ts";
import { MS_PER_DAY, MS_PER_MINUTE } from "../trace-time.ts";
import type { Page } from "./render-pages.types.ts";
import type { RendererOptions } from "./trace-renderer.types.ts";

export const MAP_WINDOW_DAYS = 7;
const RENDER_TIMEOUT_MS = 30 * MS_PER_MINUTE;
const TRACE = fileURLToPath(new URL("../../commands/trace/trace-cli.ts", import.meta.url));

/**
 * Run `trace` for one page, as a child process: it is a command with its own ingest state, and a crash in it must not take the others down.
 *
 * @param options the run's inputs
 * @param options.calls the GitHub calls a process map may spend
 * @param options.now the time of the run, which the seven-day window ends at
 */
export const traceRenderer = ({ calls, now }: RendererOptions) => ({ kind, row, out }: Page, share?: Held) => {
  const since = new Date(now - MAP_WINDOW_DAYS * MS_PER_DAY).toISOString();
  const arguments_ = kind === "map" ? ["--", "--map", "--out", out, "--since", since, "--calls", String(calls)] : ["--", String(row), "--html", "--out", out, "--since", since];
  const ran = spawnSync(process.execPath, [TRACE, ...arguments_], { encoding: "utf8", timeout: RENDER_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER });
  if (ran.signal === "SIGKILL") share?.killed(kind);
  if (ran.status !== 0) throw new Error(`trace ${arguments_.slice(1, 2).join("")} exited ${ran.status ?? ran.signal}: ${(ran.stderr || ran.error?.message || "").trim().split("\n").pop()}`);
};
