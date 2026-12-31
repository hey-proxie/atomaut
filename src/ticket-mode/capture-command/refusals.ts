// @ts-check
/**
 * What is refused before a capture starts anything: a PNG that would show another checkout's board, or that this machine or checkout cannot make.
 */
import { realpathSync } from "node:fs";

import { chromiumProblems } from "../../install/programs/chromium.ts";
import type { CaptureDependencies } from "../capture-command.types.ts";
import { CaptureRefusalError } from "../ui-server/capture.ts";

/**
 * REFUSES, before anything starts, a capture that would show another checkout's board, or that this machine or checkout cannot make.
 * @param route the route asked for
 * @param dependencies the checkout and the requirements
 */
export function refuseBeforeStart(route: string, dependencies: CaptureDependencies): void {
  refuseAnotherCheckout(route, dependencies);
  refuseMissingBuilds(dependencies);
}

/**
 * REFUSES when the working directory is in a checkout other than the one this command runs from: the PNG would show the running checkout's board and not the changes beside the person,
 * as the installed `atomaut` does from a worktree (HEY-349). Outside any checkout nothing is refused.
 * @param route the route asked for, which the command to run instead names
 * @param dependencies the running checkout and the lookup of the one the working directory is in
 */
function refuseAnotherCheckout(route: string, dependencies: CaptureDependencies): void {
  const working = dependencies.workingCheckout();
  if (working === null || realpathSync(working) === realpathSync(dependencies.checkout)) return;
  throw new CaptureRefusalError(`this would capture ${dependencies.checkout}, not ${working}, which you are in. From ${working}, run "pnpm ui:build && node src/bin.ts ticket:capture ${route}", `
    + `with the same flags (a new checkout needs "pnpm --dir ui install --frozen-lockfile --ignore-scripts" first)`);
}

function refuseMissingBuilds(dependencies: CaptureDependencies): void {
  const problems = chromiumProblems(dependencies.chromium());
  if (problems.length > 0) throw new CaptureRefusalError(problems.join("\n"));
  if (dependencies.build() === null) throw new CaptureRefusalError("this checkout has no board UI build to capture (the board answers its missing-build page): `pnpm ui:build` makes it");
}
