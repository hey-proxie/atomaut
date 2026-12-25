// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: tool:check -- check that host.json's `tool` is the installed version, and with `--fix` point it at the installed link and rewrite the `gh` wrapper, and nothing else
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { parseHostConfig } from "../host/host-config.ts";
import { writeGhWrapper } from "../host-units/gh-wrapper-and-notes.ts";
import { wrapperFile, wrapperOf } from "../host-units/host-drift-findings-and-notes.ts";
import { textOf } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { activateCodeHost } from "../plugins/activate-host.ts";
import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { spliceJson } from "../ticket-mode/settings-view/json-edit.ts";
import { hasTicketOnlyShape } from "../ticket-mode/settings/ticket-only-shape.ts";
import { editHostFile } from "./doctor/doctor-repair.ts";
import { hostToolCheck } from "./doctor/rows/host-tool-row.ts";
import { hostFilePath, readOrNull } from "./paths.ts";
import { type HostTool, judgeHostTool } from "./tool-copy/host-tool.ts";
import { installedToolLink, toolDir } from "./tool-copy/tool-versions.ts";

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

/**
 * Reads the host file and says where its `tool` stands; with `fix`, sets it to the link and rewrites the installed `gh` wrapper. THROWS, with nothing written, when the host file cannot be read or the
 * wrapper may not be written.
 * @param fix whether to mend what the row fails
 * @param io the host file, the installed link, the wrapper and the clock
 */
export async function toolCheck(fix: boolean, io: ToolCheckIo): Promise<ToolCheckOutcome> {
  const text = readFileSync(io.hostPath, "utf8");
  const judged = judgeHostTool(JSON.parse(text), io.link, { readFile: (path) => readOrNull(path) ?? "", realpath: realpathSync });
  const row = hostToolCheck(judged);
  if (row === null) return { lines: [`${io.hostPath} names no \`tool\`, so there is nothing to check`], code: OK };
  const said = `${row.ok ? "✓" : "✗"} ${row.name}: ${row.detail}`;
  if (fix && (judged.kind === "elsewhere" || judged.kind === "link")) return { lines: [said, ...(await mend(judged, text, io))], code: OK };
  return { lines: [said, ...(row.ok ? [] : [`    fix: ${row.fix}`])], code: row.ok ? OK : NOT_OK };
}

/**
 * Plans the wrapper from the host file as it will read, so a refusal stops before anything is written, then writes the two files.
 * A `tool` that is already the link has only its wrapper to write, which mends a run that stopped between the two.
 */
async function mend(judged: Extract<HostTool, { kind: "elsewhere" | "link" }>, text: string, io: ToolCheckIo): Promise<string[]> {
  const edits = judged.kind === "elsewhere" ? [{ path: ["tool"], value: judged.link }] : [];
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

/** What to do about the `gh` wrapper for the host file `text`: THROWS what the render or the wrapper refuses. */
async function wrapperPlan(text: string, io: ToolCheckIo): Promise<WrapperPlan> {
  if (hasTicketOnlyShape(JSON.parse(text))) return { skipped: "this host has no project, so it has no gh wrapper to rewrite" };
  const host = parseHostConfig(text, io.hostPath);
  const wrapper = await io.wrapper();
  if (wrapper === null) return { skipped: "the code host installs no gh wrapper, so there is none to rewrite" };
  const { target, mode, expected } = wrapperFile(wrapper, { host });
  const installed = textOf(target, readFileSync);
  if (installed === null) return { skipped: `there is no gh wrapper at ${target}, and this command does not create one` };
  if (installed === expected) return { skipped: null };
  if (expected === null) throw new Error("the shipped gh wrapper could not be read, so nothing is written");
  const refusal = wrapper.refusal({ inputs: wrapperInputsOf(host), target, text: expected, installed, allowNoApps: false });
  if (refusal !== null) throw new Error(`${refusal}, so nothing is written`);
  return { write: () => {
    writeGhWrapper({ target, mode, text: expected, host, wrapper });
    return target;
  } };
}

async function checkFromCommandLine(): Promise<number> {
  const { values } = parseArgs({ args: process.argv.slice(2), strict: true, options: { fix: { type: "boolean" } } });
  const home = homedir();
  const hostPath = hostFilePath(process.env, home, readOrNull);
  const wrapper = async (): Promise<CodeHostWrapper | null> => {
    await activateCodeHost({ ...process.env, ATOMAUT_HOST: hostPath });
    return wrapperOf();
  };
  const { lines, code } = await toolCheck(values.fix === true, { hostPath, link: installedToolLink(toolDir(process.env, home)), wrapper, now: new Date() });
  console.log(lines.join("\n"));
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    process.exitCode = await checkFromCommandLine();
  } catch (cause) {
    console.error(`tool:check: ${(cause as Error).message}`);
    process.exitCode = REFUSED;
  }
}
