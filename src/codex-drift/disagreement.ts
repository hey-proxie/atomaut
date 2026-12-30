/** The finding that the client and the daemon disagree, when it is owed, and the remedy it names. */
import type { Finding } from "../agents/codex-drift.types.ts";
import type { DisagreementOptions, DisagreementOwedOptions, DisagreementPartsOptions, DriftFindingsOptions, RemedyOptions } from "./disagreement.types.ts";
import { differingDefaults } from "./feature-defaults.ts";

/** The finding's problem when the client and the daemon are two builds that disagree on a version or a default no config declares. */
export const CLIENT_DAEMON_DISAGREE = "CODEX CLIENT AND DAEMON DISAGREE";

/** The command that owns every Codex and Claude Code version move: the finding names it, so whoever reads the drift knows what to run. */
export const CODEX_UPDATE_OWNER = "`atomaut agent-tool:update`";

export function driftFindings({ unit, config, configNote, configFinding, client, daemon, declared, cliVersion, appServerVersion }: DriftFindingsOptions): Finding[] {
  const findings: Finding[] = [client, daemon].filter((one): one is Finding => !(one instanceof Map));
  if (configFinding !== null) findings.push(configFinding);
  const undeclared = differingDefaults({ client, daemon }).filter(({ flag }) => !declared.has(flag));
  const isSkew = cliVersion !== appServerVersion;
  if (doesOweDisagreement({ skew: isSkew, configFinding, undeclared })) {
    findings.unshift(disagreementFinding({ unit, config, configNote, skew: isSkew, cliVersion, appServerVersion, undeclared, configReadable: configFinding === null }));
  }
  return findings;
}

/**
 * Whether the drift check owes its disagreement finding: the CLI's and the app-server daemon's versions skew, or
 * the config was readable and holds disagreeing features that were never declared.
 * @param seams the two versions, the config's finding and the undeclared features the condition judges
 * @param seams.skew whether the CLI's and the app-server's versions differ
 * @param seams.configFinding the config's finding, when reading the config found one
 * @param seams.undeclared the disagreeing features that were never declared
 * @returns whether the disagreement finding is owed
 */
function doesOweDisagreement(seams: DisagreementOwedOptions): boolean {
  return seams.skew || (seams.configFinding === null && seams.undeclared.length > 0);
}

/**
 * The one finding that the client and the daemon disagree: their versions when they differ, and the feature defaults that differ and the config does not declare. Its remedy is
 * words only: it names the line to add, and the value the client already runs with.
 * @param given what the finding says
 * @param given.unit the finding's unit name
 * @param given.config the path of the Codex config file
 * @param given.configNote what the config note says about a missing file, or empty
 * @param given.skew whether the CLI's and the daemon's versions differ
 * @param given.cliVersion the CLI's version
 * @param given.appServerVersion the daemon's version
 * @param given.undeclared the differing feature defaults the config does not declare
 * @param given.configReadable whether the config could be read
 */
function disagreementFinding({ unit, config, configNote, skew, cliVersion, appServerVersion, undeclared, configReadable }: DisagreementOptions): Finding {
  const parts = disagreementParts({ skew, cliVersion, appServerVersion, configNote, undeclared, configReadable });
  const lines = undeclared.map(({ flag, client: c }) => `\`${flag} = ${c}\``);
  return { unit, problem: CLIENT_DAEMON_DISAGREE, manualFix: true,
    detail: `${parts.join("; ")}. A session that meets a default the other build does not has stopped on a dialog before (#4437). `
      + `This check edits nothing: declaring a flag is a ruling. ${disagreementRemedy({ config, lines })} `
      + `${CODEX_UPDATE_OWNER} is the one owner of a version move (a daemon updating itself outside it is this drift), and it moves both.` };
}

function disagreementParts({ skew, cliVersion, appServerVersion, configNote, undeclared, configReadable }: DisagreementPartsOptions): string[] {
  const parts: string[] = [];
  if (skew) parts.push(`the CLI is ${cliVersion} and the daemon it talks to is ${appServerVersion}`);
  if (configReadable && undeclared.length > 0) {
    parts.push(`${undeclared.length} feature${undeclared.length === 1 ? "" : "s"} default${undeclared.length === 1 ? "s" : ""} differently and `
      + `${undeclared.length === 1 ? "is" : "are"} not declared in \`[features]\`${configNote}: `
      + undeclared.map(({ flag, client: c, daemon: d }) => `\`${flag}\` (CLI ${c}, daemon ${d})`).join(", "));
  }
  return parts;
}

function disagreementRemedy({ config, lines }: RemedyOptions): string {
  return lines.length === 0 ? "Update the CLI to the daemon's release (or the daemon to the CLI's)."
    : `Once ruled, add ${lines.join(", ")} under \`[features]\` in \`${config}\`, the value the client already runs with.`;
}
