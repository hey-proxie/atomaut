/** What the check says of `tailscale serve status`: what the host's exposure says to expect, and what is served. It is a report and never the verdict. */
import { join } from "node:path";

import { hostExposure } from "../../../plugins/activation/host-exposure.ts";
import type { Exposure } from "../../../plugins/contracts/exposure.types.ts";
import { replaceFile } from "../../shell-command/directory-command.ts";
import { reasonOf, runProgram } from "../herdr-restart-scratch.ts";
import type { RestartCheckSeams, Scratch } from "../herdr-restart-scratch.types.ts";
import { messageOf } from "./command-words.ts";
import type { Expected, ServeReport } from "./serve-report.types.ts";

const LOOPBACK_ONLY = "no serve is expected: this host's exposure serves on loopback only";

/** What the host's exposure says to expect: the one of `seams`, else `hostExposure` over the command's environment. Only its `ports()` is asked: nothing is served, unserved or claimed. */
export async function expectedServes(seams: RestartCheckSeams): Promise<Expected> {
  try {
    const exposure: Pick<Exposure, "ports"> = await (seams.exposure ?? (() => hostExposure(seams.env ?? process.env)))();
    return { ports: exposure.ports() };
  } catch (error) {
    return { unreadable: messageOf(error) };
  }
}

/**
 * Writes what the serves of `expected` come to into `directory`, and returns it, `scratch` being what runs the programs. Only a host whose exposure serves has `tailscale serve status` run, once: it only reads, and no other tailscale command is run, through `scratch` or elsewhere.
 */
export async function serveStatusInto(directory: string, scratch: Scratch, expected: Expected): Promise<ServeReport> {
  const serve = await serveReport(scratch, expected);
  replaceFile(join(directory, "serve-status.txt"), `${serve.status}\n`);
  return serve;
}

/** The report on the serves `expected`, run through `scratch`: a sentence when none is expected or the exposure was not read, else `tailscale serve status` against the exposure's ports. */
async function serveReport(scratch: Scratch, expected: Expected): Promise<ServeReport> {
  if ("unreadable" in expected) return sentence(`the host's exposure could not be read: ${expected.unreadable}`);
  if (expected.ports === null) return sentence(LOOPBACK_ONLY);
  const { ui, terminal } = expected.ports;
  const answer = await runProgram(scratch, "tailscale", ["serve", "status"]);
  const status = answer.status === 0 ? answer.stdout.trimEnd() : `tailscale could not be run: ${reasonOf(answer)}`;
  const lists = (port: number): string => (status.includes(`:${port}`) ? "yes" : "no");
  return { status, line: `serve status lists :${ui}: ${lists(ui)}; :${terminal}: ${lists(terminal)}` };
}

/** A serve report that is `said` and nothing else. */
const sentence = (said: string): ServeReport => ({ status: said, line: said });
