// @ts-check
import { stateEntryPath } from "./host/host-config.ts";
import { refuseUnknownFlags, flagValue } from "./lib/cli-flags.ts";
import { buildReport, readAll } from "./org-retro/journal-stats-and-verdicts.ts";
import { renderReport } from "./org-retro/retro-report-text.ts";
export { compareReadings, renderReport } from "./org-retro/retro-report-text.ts";

/**
 * The report as the text `ceo` is handed and posts on #928.
 * @param {ReturnType<typeof buildReport>} report @returns {string}
 */

export function main() {
  refuseUnknownFlags(["--now"], { entry: new URL("./commands/org-retro-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/org-retro-cli.ts" });
  const stateDirectory = stateEntryPath("");
  const nowFlag = flagValue(process.argv, "now");
  const now = nowFlag === undefined ? Date.now() : Date.parse(nowFlag);
  if (!Number.isFinite(now)) {
    process.stderr.write(`org-retro: --now=${nowFlag} is not a date this can read.\n`);
    process.exit(2);
  }
  const report = buildReport(readAll({ now, stateDir: stateDirectory }), now);
  process.stdout.write(renderReport(report));
}
