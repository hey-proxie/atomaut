import type { BrowserContext } from "playwright-core";

import type { PluginsAnswer, QueueView } from "../../src/api/types.ts";
import { PERSONAL } from "../fixtures.ts";
import type { InstanceAnswers, Stand } from "../fixtures.types.ts";
import { HERE } from "../fixtures/stand-defaults.ts";
import { serveInstance } from "../instance-routes.ts";
import { RUNS, writingStand } from "../new-ticket/new-ticket-stand.ts";
import type { Run } from "../new-ticket/new-ticket-stand.types.ts";
import { answerOf, BOARD_HOST, routePlugins, standOf as pluginsOf } from "../plugins/plugins-stand.ts";
import { boardRuns, queueWith } from "../runs/runs-stand.ts";
import type { RunFields } from "../runs/runs-stand.types.ts";
import { modelsConfig, routeSettings, standOf as settingsOf } from "../settings/settings-stand.ts";
import type { Link, Options } from "./responsive-stand.types.ts";

const MINUTE = 60_000;

/**
 * The runs: the Runs board's nine named ones (one planning and two at work, so three running, one ready to merge, five completed) and two that failed. Made when the stand is, so their times count
 * back from the clock the stand is made at.
 */
export const responsiveRuns = (): readonly RunFields[] => [
  ...boardRuns().slice(0, 9),
  crashed("A11-176", "The publish run posts twice when the channel answers slowly", 2 * 60 * MINUTE),
  crashed("A11-175", "fleet:status reads three worktree hashes on a split fleet", 3 * 60 * MINUTE),
];

/**
 * A run that ended Failed: the worker's session crashed.
 * @param key the run's ticket key
 * @param title the ticket's title
 * @param startedAgo how many milliseconds before now the run started
 */
function crashed(key: string, title: string, startedAgo: number): RunFields {
  const startedAt = Date.now() - startedAgo;
  return {
    ticket: { key, title, url: `https://linear.app/a11ign/issue/${key}` }, phase: "finished", model: "sonnet", effort: "high", planned: true, repos: ["agent-org"], queuedAt: startedAt - MINUTE, startedAt,
    finishedAt: startedAt + 6 * MINUTE, outcome: { kind: "crashed", reason: "The worker's session ended with an error: out of memory" },
  };
}

/** The run whose detail the checks open: one at work, with its pull request still to come. */
export const DETAIL_KEY = "A11-183";

const finished = (fields: Partial<Run>, minutesAgo: number): Run => ({ ...RUNS.done, ...fields, finishedAt: Date.now() - minutesAgo * MINUTE }) as Run;

/** The finished requests the bell counts: two Done and one Failed. Made when the stand is, as `responsiveRuns` are. */
const notified = (): readonly Run[] => [
  finished({ id: "n1", request: "Follow-up to A11-179: its after-merge check failed. The check: on the next board release, a run whose pull request is unreviewed or red no longer reads Ready to merge." }, 14),
  finished({ id: "n2", request: "Follow-up to A11-199: its after-merge check failed." }, 60),
  { ...RUNS.failed, id: "n3", failure: "A11-314 could not be read from the tracker: fetch failed", finishedAt: Date.now() - 120 * MINUTE } as Run,
];

/** The plugins of the Plugins board's host: Slack publishes, so Uninstall has something to confirm. */
const PUBLISHING_HOST = { tickets: { ...BOARD_HOST.tickets, providers: { ...BOARD_HOST.tickets.providers, publish: { provider: "slack", enabled: true } } } };

/** The contract every plugin of the Plugins screen shows: fixed, so that a contract raised in a package does not age its baselines (HEY-657). */
export const PINNED_CONTRACT = "1.9";

/**
 * Answers every read the page at `route` makes of the stand: Settings' and Plugins' own on a Settings page, whose stand-in answers the queue as its own (`routeSettings`).
 * @param context the browser context the reads are answered in
 * @param route the page path whose reads are answered
 * @param options the stand's settings
 */
export async function serveResponsive(context: BrowserContext, route: string, options: Options = {}): Promise<void> {
  await serveInstance(context, { stand: responsiveStand(options) });
  if (!route.startsWith("/settings")) return;
  await routeSettings(context, settingsOf());
  await routePlugins(context, pluginsOf({ answer: publishingAnswer }));
}

/** The Plugins screen's answer: the publishing host's, with every plugin's contract pinned. */
export function publishingAnswer(): PluginsAnswer {
  const answer = answerOf({ host: PUBLISHING_HOST });
  return { ...answer, concerns: answer.concerns.map((concern) => ({ ...concern, plugins: concern.plugins.map((plugin) => ({ ...plugin, contract: PINNED_CONTRACT })) })) };
}

/**
 * The stand: `here`, the instance that writes and searches tickets, and `personal` beside it with nothing on it, so the instance chip has two connections to move between. With a `link`, the busy
 * instance is `personal` alone, an SSH connection whose queue read fails while the link is down. Every responsive screen reads this one instance, so the tablet and phone captures can be set side by side.
 * @param options the stand's settings
 * @param options.paused whether the workers are paused
 * @param options.link the SSH link a check can take down
 * @param options.suggestion the suggestion the queue bar is answered with
 */
export function responsiveStand({ paused = false, link, suggestion }: Options = {}): Stand {
  const board = writingStand({ runs: notified(), config: { search: true } as never });
  const personal = board.instances?.personal as InstanceAnswers;
  const tickets = personal.tickets ?? [];
  const queue = queueWith(responsiveRuns(), { paused }) as QueueView;
  const instance: InstanceAnswers = { ...personal, queue, search: (text) => tickets.filter(({ key, title }) => `${key} ${title}`.toLowerCase().includes(text.toLowerCase())).slice(0, 8),
    ...(suggestion !== undefined && { suggestion: () => ({ suggestion }) }) };
  if (link !== undefined) return droppingStand(instance, link);
  const other: InstanceAnswers = { config: modelsConfig(), tickets: [], queue: queueWith([]), writer: { runs: [] } as never };
  return { connections: [HERE, PERSONAL], instances: { here: instance, personal: other } };
}

function droppingStand(instance: InstanceAnswers, link: Link): Stand {
  const dropping = Object.defineProperty({ ...instance }, "queueFails", { enumerable: true, get: () => (link.down ? { status: 502, error: "cannot reach personal over SSH: no answer within 30 seconds" } : undefined) });
  return { connections: [PERSONAL], instances: { personal: dropping } };
}
