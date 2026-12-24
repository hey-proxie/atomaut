/**
 * The lanes one tick read or refused, and the exit of a tick that could read no primary lane: what the tick reports, and the code it returns.
 */
import { EXIT, defaultRun } from "./reads/read-memo-and-exit.ts";
import { cannotAskReport } from "./causes/org-health-host.ts";
import { machineryCanaryNow } from "./causes/org-health-github-incident.ts";
import { declaredGhAccount } from "../gh/gh-identity.ts";
import { unreadLanes } from "./tick/tick-decisions-and-flags.ts";



/**
 * #1332: A TICK THAT CANNOT ASK. Both primary lanes refused means nothing was examined: the tick says so on stderr, records ONE blind sample (`blind-ticks` reads 1),
 * and returns the exit code `main` exits with. A tick that read a primary lane returns `null` and touches nothing here. The sample's orders are dropped on purpose: a tick
 * that read nothing wakes no session, and a standing order is repeated by the next tick that can see.
 * @param given the tick's lanes and the seams the canary and the report use
 * @param given.prs the pull requests as read, or `null` when refused
 * @param given.readyRows the ready rows as read, or `null` when refused
 * @param given.identity returns the declared GitHub account, for the report
 * @param given.run how `gh` commands run, `defaultRun` by default
 * @param given.now the clock reading in milliseconds, passed to the canary
 * @param given.dir the state directory of the canary
 * @param given.io the canary's file access, when a test supplies it
 * @param given.write where the report is written, stderr by default
 */
export function cannotAskExit({ prs, readyRows, identity, run = defaultRun, now, dir, io, write = (text: string) => process.stderr.write(text) }: {
  prs: any[] | null; readyRows: any[] | null; identity: () => ReturnType<typeof declaredGhAccount>; run?: typeof defaultRun; now?: number; dir?: string;
  io?: Parameters<typeof machineryCanaryNow>[0]["io"]; write?: (text: string) => void;
}): number | null {
  if (prs !== null || readyRows !== null) return null;
  write(cannotAskReport({ run, identity: identity() }));
  tickLanes({ prs, readyRows, others: [], pacedSkips: [], unarmed: null, releaseRuns: null, run, now, dir, io });
  return EXIT.CANNOT_ASK;
}

/**
 * #1332 / #1329: THE LANES OF ONE TICK, read once and handed two ways. The canary's sample counts the lanes the tick REFUSED: a repository the gate skipped by
 * design (paced, or no event named it) is not blind, so it is not passed to the canary. The PARTIAL line names every lane the tick did not read, the skipped ones
 * included, so a skip is never reported clean. Both come from the same reads here, so nothing in `main` chooses between them.
 * @param given the lanes the tick read or refused, and the canary's other inputs
 * @param given.prs the pull requests as read, or `null` when refused
 * @param given.readyRows the ready rows as read, or `null` when refused
 * @param given.others the other repositories, each with the lanes it refused
 * @param given.pacedSkips the lanes skipped by pacing
 * @param given.primaryRefused the primary's tracker lanes that were asked and refused
 * @param given.canary the canary's other inputs, passed on unchanged
 */
export function tickLanes({ prs, readyRows, others, pacedSkips, primaryRefused = [], ...canary }: Omit<Parameters<typeof machineryCanaryNow>[0], "unread"> & { prs: any[] | null; readyRows: any[] | null; others: { refused: string[]; }[]; pacedSkips: { refused: string[]; }[]; primaryRefused?: string[]; }): { orders: any[]; unread: string[]; refused: string[]; paced: string[]; } {
  const refused = [...unreadLanes({ prs, readyRows, others }), ...primaryRefused];
  const paced = pacedSkips.flatMap((skip) => skip.refused);
  return {
    orders: machineryCanaryNow({ ...canary, unread: refused }),
    unread: [...refused, ...paced],
    refused, paced,
  };
}
