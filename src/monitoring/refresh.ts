/**
 * Brings the installed collector's rules up to date, as one of the upkeep steps `atomaut update` runs (HEY-372): the installer copies what it runs, so without this a release's rules reach no host
 * until somebody runs it again. Only Vector's configuration files are written. The containers, the dashboards, the tunnel, the units and Vector itself stay the installer's.
 * @module
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultPlace, type Place } from "./install.ts";
import { secretPatterns } from "./journal.ts";
import { receiveConfig, vectorConfig } from "./render.ts";

const UNIT = "monitoring-vector.service";

export interface RefreshSeams {
  /** Runs `command` with `args`. It throws, with what the command printed, when the command fails. */
  run(command: string, args: readonly string[]): void;
  say(line: string): void;
}

/** One configuration file of the collector: its path, what it holds now (null when it is missing) and what this release renders for it. */
type Config = Readonly<{ path: string; installed: string | null; rendered: string }>;

const liveSeams: RefreshSeams = {
  run: runQuietly,
  say: (line) => console.log(line),
};

/** Replaces the rules of the collector installed in `place`, when they are not this release's, and restarts it if it runs, running and saying through `seams`. It does nothing on a host with no collector: an uninstall leaves the folder behind, so the unit counts too. */
export function refreshRules(place: Place = defaultPlace(), seams: RefreshSeams = liveSeams): void {
  const unit = join(place.unitDir, UNIT);
  if (!existsSync(unit) || !existsSync(join(place.dir, "vector.yaml"))) return;
  const configs = configsOf(place.dir, readFileSync(unit, "utf8"));
  if (configs.every(({ installed, rendered }) => installed === rendered)) return;
  putValidated(configs, join(place.dir, "vector"), seams);
  restartOrPutBack(configs, seams);
  seams.say(`the monitoring rules in ${place.dir} were replaced with this release's, and ${UNIT} was restarted if it was running`);
}

/** The configurations of the collector in `dir`, whose unit's text is `unit`: the door for a shipping host only where the unit names it. */
function configsOf(dir: string, unit: string): Config[] {
  const rendered = { vector: vectorConfig(join(dir, "vector-data"), secretPatterns()), ...(unit.includes("/receive.yaml") ? { receive: receiveConfig() } : {}) };
  return Object.entries(rendered).map(([name, text]) => {
    const path = join(dir, `${name}.yaml`);
    return { path, installed: existsSync(path) ? readFileSync(path, "utf8") : null, rendered: text };
  });
}

/** Writes each of `configs` beside the running one, has the installed Vector at `binary` validate them all through `seams`, and only then moves them into place: a refused file never waits for the next restart. */
function putValidated(configs: readonly Config[], binary: string, seams: RefreshSeams): void {
  const beside = configs.map(({ path }) => path.replace(/\.yaml$/, ".new.yaml"));
  try {
    validated(configs, beside, () => seams.run(binary, ["validate", "--no-environment", ...beside]));
  } finally {
    beside.forEach((path) => rmSync(path, { force: true }));
  }
}

/** Writes what each of `configs` renders at its path in `beside`, asks `validate`, and moves each file into place once it has not thrown. */
function validated(configs: readonly Config[], beside: readonly string[], validate: () => void): void {
  configs.forEach(({ rendered }, index) => writeFileSync(beside[index] as string, rendered));
  validate();
  configs.forEach(({ path }, index) => renameSync(beside[index] as string, path));
}

/** Restarts the collector if it runs, through `seams`. A restart that fails puts what `configs` held back, so that the next update finds the rules old and tries again. */
function restartOrPutBack(configs: readonly Config[], seams: RefreshSeams): void {
  try {
    seams.run("systemctl", ["--user", "try-restart", UNIT]);
  } catch (error) {
    configs.forEach(putBack);
    throw error;
  }
}

function putBack({ path, installed }: Config): void {
  if (installed === null) rmSync(path, { force: true });
  else writeFileSync(path, installed);
}

/** Runs `command` with `args` and shows nothing: what it printed is part of the error when it fails, since Vector says why it refuses a file on its output. */
function runQuietly(command: string, args: readonly string[]): void {
  try {
    execFileSync(command, [...args], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const { message, stdout, stderr } = error as Error & { stdout?: string; stderr?: string };
    throw new Error([message, stdout, stderr].filter(Boolean).join("\n").trim(), { cause: error });
  }
}
