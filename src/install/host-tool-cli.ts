// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: tool:check -- check that host.json's `tool` is the installed version, and with `--fix` point it at the installed link and rewrite the `gh` wrapper, and nothing else
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { type HostConfig, parseHostConfig } from "../host/host-config.ts";
import { writeGhWrapper } from "../host-units/gh-wrapper-and-notes.ts";
import { keepPrevious } from "../host-units/keep-previous.ts";
import { wrapperFile, wrapperOf } from "../host-units/host-drift-findings-and-notes.ts";
import { textOf } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { activateCodeHost } from "../plugins/activate-host.ts";
import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { spliceJson } from "../ticket-mode/settings-view/json-edit.ts";
import { hasTicketOnlyShape } from "../ticket-mode/settings/ticket-only-shape.ts";
import { editHostFile } from "./doctor/doctor-repair.ts";
import type { Check } from "./doctor/rows/check-row.types.ts";
import { hostToolCheck } from "./doctor/rows/host-tool-row.ts";
import { hostFilePath, readOrNull } from "./paths.ts";
import { DISK_READS, type HostTool, judgeHostTool, linkRefusal } from "./tool-copy/host-tool.ts";
import { installedToolLink } from "./tool-copy/tool-versions.ts";
import { toolDirectory as toolDirectory } from "./tool-copy/tool-versions.ts";

const OK = 0;
const NOT_OK = 1;
const REFUSED = 2;

export type ToolCheckIo = Readonly<{
  hostPath: string;
  /** The installed tool's `current` link, or null when there is none. */
  link: string | null;
  /** The routing wrapper of the host's code host, or null for one that installs none. Asked only for a host that has a project to render it from. */
  wrapper: () => Promise<CodeHostWrapper | null>;
  now: Date;
}>;

export type ToolCheckOutcome = Readonly<{ lines: string[]; code: number }>;

/** The wrapper to write, or the line that says why none is. */
type WrapperPlan = Readonly<{ write: () => string }> | Readonly<{ skipped: string | null }>;

async function checkFromCommandLine(): Promise<number> {
  const { values } = parseArgs({ args: process.argv.slice(2), strict: true, options: { fix: { type: "boolean" } } });
  const home = homedir();
  const hostPath = hostFilePath(process.env, home, readOrNull);
  const wrapper = async (): Promise<CodeHostWrapper | null> => {
    await activateCodeHost({ ...process.env, ATOMAUT_HOST: hostPath });
    return wrapperOf();
  };
  const { lines, code } = await (values.fix === true ? mendTool : reportTool)({ hostPath, link: installedToolLink(toolDirectory(process.env, home)), wrapper, now: new Date() });
  console.log(lines.join("\n"));
  return code;
}

/**
 * Says where the host file's `tool` stands, and writes nothing. THROWS when the host file cannot be read.
 * @param io the host file and the installed link
 */
export function reportTool(io: ToolCheckIo): ToolCheckOutcome {
  const { row } = judgedHost(io);
  if (row === null) return nothingToCheck(io);
  return { lines: [rowLine(row), ...(row.ok ? [] : [`    fix: ${row.fix}`])], code: row.ok ? OK : NOT_OK };
}

/**
 * Sets `tool` to the link and rewrites the installed `gh` wrapper. THROWS, with nothing written, when the host file cannot be read or the wrapper may not be written.
 * @param io the host file, the installed link, the wrapper and the clock
 */
export async function mendTool(io: ToolCheckIo): Promise<ToolCheckOutcome> {
  const { text, judged, row } = judgedHost(io);
  if (row === null) return nothingToCheck(io);
  if (judged.kind !== "elsewhere" && judged.kind !== "link") return { lines: [rowLine(row)], code: OK };
  return { lines: [rowLine(row), ...(await mend(judged, text, io))], code: OK };
}

/** The host file at `hostPath` as it reads, where its `tool` stands against the installed `link`, and the row that says so. */
function judgedHost({ hostPath, link }: ToolCheckIo): Readonly<{ text: string; judged: HostTool; row: Check | null }> {
  const text = readFileSync(hostPath, "utf8");
  const judged = judgeHostTool(JSON.parse(text), link, DISK_READS);
  return { text, judged, row: hostToolCheck(judged) };
}

const nothingToCheck = ({ hostPath }: ToolCheckIo): ToolCheckOutcome => ({ lines: [`${hostPath} names no \`tool\`, so there is nothing to check`], code: OK });

const rowLine = (row: Check): string => `${row.ok ? "✓" : "✗"} ${row.name}: ${row.detail}`;

/**
 * Plans the wrapper from the host file `text` as it will read, so a refusal stops before anything is written, then writes the two files through `io`.
 * A `judged` tool that is already the link has only its wrapper to write, which mends a run that stopped between the two.
 */
async function mend(judged: Extract<HostTool, { kind: "elsewhere" | "link" }>, text: string, io: ToolCheckIo): Promise<string[]> {
  const edits = editsOf(judged);
  const plan = await wrapperPlan(spliceJson(text, edits), io);
  const lines: string[] = [];
  if (edits.length > 0) {
    const backup = editHostFile(io.hostPath, () => edits, io.now);
    lines.push(`  fixed: set \`tool\` to ${judged.link} in ${io.hostPath}, and kept the old file at ${backup}`);
  }
  if ("write" in plan) lines.push(`  fixed: rewrote ${plan.write()}`);
  else if (plan.skipped !== null) lines.push(`  ${plan.skipped}`);
  return lines;
}

/** The edit of the host file that points a `judged` tool at the link, or none for one that is there. THROWS for a link the host file may not name. */
function editsOf(judged: Extract<HostTool, { kind: "elsewhere" | "link" }>) {
  if (judged.kind === "link") return [];
  const reason = linkRefusal(judged.link);
  if (reason !== null) throw new Error(`${reason}, so nothing is written`);
  return [{ path: ["tool"], value: judged.link }];
}

/** What to do about the `gh` wrapper of `io`'s code host for the host file `text`: THROWS what the render or the wrapper refuses. */
async function wrapperPlan(text: string, io: ToolCheckIo): Promise<WrapperPlan> {
  if (hasTicketOnlyShape(JSON.parse(text))) return { skipped: "this host has no project, so it has no gh wrapper to rewrite" };
  const host = parseHostConfig(text, io.hostPath);
  const wrapper = await io.wrapper();
  return wrapper === null ? { skipped: "the code host installs no gh wrapper, so there is none to rewrite" } : installedPlan(wrapper, host);
}

const noWrapperAt = (target: string): WrapperPlan => ({ skipped: `there is no gh wrapper at ${target}, and this command does not create one` });

/** The write that brings the installed `wrapper` to its render for `host`, or why there is none. THROWS what the render or the wrapper refuses. */
function installedPlan(wrapper: CodeHostWrapper, host: HostConfig): WrapperPlan {
  const { target, mode, expected } = wrapperFile(wrapper, { host });
  const installed = textOf(target, readFileSync);
  if (installed === null) return noWrapperAt(target);
  if (installed === expected) return { skipped: null };
  if (expected === null) throw new Error("the shipped gh wrapper could not be read, so nothing is written");
  const refusal = wrapper.refusal({ inputs: wrapperInputsOf(host), target, text: expected, installed, allowNoApps: false });
  if (refusal !== null) throw new Error(`${refusal}, so nothing is written`);
  return writing({ target, mode, text: expected, host, wrapper }, installed);
}

/** The plan to `write` the wrapper, keeping the `previous` text beside it as `host:install` does; running it answers what it did. */
const writing = (write: Parameters<typeof writeGhWrapper>[0], previous: string): WrapperPlan => ({ write: () => {
  writeGhWrapper(write);
  const kept = keepPrevious(write.target, { previous, next: write.text }, { mode: write.mode, out: () => {} });
  return kept === null ? write.target : `${write.target}, and kept the old one at ${kept}`;
} });

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    process.exitCode = await checkFromCommandLine();
  } catch (cause) {
    console.error(`tool:check: ${(cause as Error).message}`);
    process.exitCode = REFUSED;
  }
}
