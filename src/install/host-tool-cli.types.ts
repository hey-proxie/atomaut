import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import type { Check } from "./doctor/rows/check-row.types.ts";
import type { HostTool } from "./tool-copy/host-tool.types.ts";

/** What `tool:check` reads and writes: the host file, the installed link, the code host's routing wrapper and the clock. */
export type ToolCheckIo = Readonly<{
  hostPath: string;
  /** The installed tool's `current` link, or null when there is none. */
  link: string | null;
  /** The routing wrapper of the host's code host, or null for one that installs none. Asked only for a host that has a project to render it from. */
  wrapper: () => Promise<CodeHostWrapper | null>;
  now: Date;
  /** The folder of the tool this process runs from; the running tool's when not given. */
  runsFrom?: string;
}>;

/** What `tool:check` printed, and the exit code it returns. */
export type ToolCheckOutcome = Readonly<{ lines: string[]; code: number }>;

/** The wrapper to write, or the line that says why none is. */
export type WrapperPlan = Readonly<{ write: () => string }> | Readonly<{ skipped: string | null }>;

/** The host file as it reads, where its `tool` stands against the installed link, and the row that says so. */
export type JudgedHost = Readonly<{ text: string; judged: HostTool; row: Check | null }>;

/** A `tool` that `tool:check --fix` may point at the installed link: one that is elsewhere, or already the link. */
export type MendableHostTool = Extract<HostTool, { kind: "elsewhere" | "link" }>;
