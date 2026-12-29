/**
 * A finding said aloud: on stderr, and with `--post` once as a comment on the report issue.
 */

import { rows } from "../../plugins/rows.ts";
import { gh, REPO } from "../board-data.ts";
import type { LivenessVerdict } from "./liveness-verdict.types.ts";

export function announce(verdict: LivenessVerdict, argv: string[], issue: string) {
  console.error(`${verdict.headline}\n  ${verdict.detail}`);
  if (argv.includes("--post")) postOnce(issue, verdict);
}

/**
 * One comment per stale spell, not one per push. A warning that repeats is a warning people filter.
 * @param issue the report issue's number
 * @param verdict the verdict to report
 * @param verdict.code its exit code
 * @param verdict.headline its headline
 * @param verdict.detail its detail
 */
export function postOnce(issue: string, verdict: LivenessVerdict) {
  const marker = `board editions: ${verdict.headline}`;
  const existing = rows().commentBodiesOfIssue({ repo: REPO, number: issue, run: gh });
  if (existing.some((body) => body.includes(marker))) {
    console.error("(already reported for this spell; not commenting again)");
    return;
  }
  rows().commentOnIssue({ repo: REPO, issue, run: gh, body:
    `**${marker}**\n\n${verdict.detail}\n\n---\n\nReported by \`pnpm run board:liveness\`, which runs on `
    + "push rather than on a schedule: a watchdog that is itself scheduled is disabled by the same "
    + "inactivity it exists to detect." });
}

/**
 * Every comment body on the report issue, or null when GitHub could not be asked.
 * A failed read returns null and never an empty list: an empty list reads as stopped, and "alive" would hide a dead schedule, so the caller exits 2 instead.
 * @param issue the report issue's number
 */
export function commentBodies(issue: string) {
  try {
    return rows().commentBodiesOfIssue({ repo: REPO, number: issue, run: gh });
  } catch {
    return null;
  }
}
