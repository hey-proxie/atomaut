// @ts-check
import { isReleaseTag } from "../../../lib/versions/release-tag.ts";
import { TOOL_ROOT } from "../../paths.ts";
import { fetchMissingUiBuild } from "../../tool-copy/tool-install.ts";
import type { UiSource } from "../../update/ui-asset.types.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { programRepair } from "../doctor-repair/repair-makers.ts";
import { failed, ok, withRepair } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import type { UiBuildFix } from "./ui-build-row.types.ts";

/**
 * The board UI's build (A11-191). It is `ok` when the build `/` serves is there (A11-190's own lookup, so the two cannot disagree), and `ok` when this version ships none; it FAILS when the running
 * version's release ships one and none is found (A11-266): `/` shows its missing-build page, which is a broken board whatever the instance's calls answer. A version folder is fixed by `atomaut update`,
 * which fetches the build the release carries; the main channel has no release to fetch from; a checkout builds it. Main was chosen as the channel, and leaving it is that person's choice: no repair moves the channel.
 *
 * @param dependencies the doctor's dependencies: the board UI's build lookup and the repairs that fetch it
 */
export function uiBuildCheck(dependencies: DoctorDependencies): Check {
  const { found, declared, looked, version } = dependencies.uiBuild();
  if (found !== null) return ok("ui build", `/ is served from ${found}`);
  if (!declared) return ok("ui build", "this version ships no UI build");
  const detail = `${version ?? "this version"} should have a UI build and none is in ${looked}, so / shows the missing-build page`;
  return missingUiBuildCheck(version, detail, dependencies.repairs);
}

function missingUiBuildCheck(version: string | null, detail: string, repairs: DoctorDependencies["repairs"]): Check {
  if (version === null) return withRepair(failed("ui build", detail, "run `pnpm ui:build`"), repairs === undefined ? undefined : programRepair(repairs, { file: "pnpm", args: ["ui:build"], cwd: TOOL_ROOT }));
  if (!isReleaseTag(version)) return failed("ui build", detail, "main has no release to fetch a UI build from: run `atomaut update --channel release`, which moves to the newest release");
  return withRepair(failed("ui build", detail, "run `atomaut doctor --fix`, which fetches it now (or `atomaut update`)"), repairs === undefined ? undefined : fetchUiBuildRepair(repairs));
}

function fetchUiBuildRepair(repairs: NonNullable<DoctorDependencies["repairs"]>): NonNullable<Parameters<typeof withRepair>[1]> {
  return {
    says: "fetch the UI build the running release carries",
    run: () => {
      const fetched = repairs.fetchUiBuild();
      return Promise.resolve({ ok: !fetched.failed, line: fetched.line });
    },
  };
}

/**
 * The board UI's build fetched now: the running release's missing build. Returns the line to print and whether it failed. `doctor --fix` runs the same fetch as the row's repair.
 *
 * @param root the tool folder the build is fetched into
 * @param ui the UI source to fetch the build from, when one is given
 */
export function fixUiBuild(root: string = TOOL_ROOT, ui?: UiSource): UiBuildFix {
  const fetched = fetchMissingUiBuild(root, ui);
  return { line: `ui build: ${fetched.line}`, failed: fetched.failed };
}
