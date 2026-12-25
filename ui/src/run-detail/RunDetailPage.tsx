import { useEffect, useRef, type ReactNode } from "react";
import { usePoll } from "../api/use-poll.ts";
import type { Poll } from "../api/use-poll.types.ts";
import type { QueueEntryView, QueueView, RunDetailEntry } from "../api/types.ts";
import { DetailSkeleton } from "../lifecycle/Skeleton.tsx";
import { Lifecycle } from "../lifecycle/Lifecycle.tsx";
import type { LifecycleView } from "../lifecycle/Lifecycle.types.ts";
import { FailureBanner } from "../runs/FailureBanner.tsx";
import { failedPublishSentence, NOT_PUBLISHED, publishState, showsPublish } from "../runs/publish-model.ts";
import { useDismissable, usePublish } from "../runs/use-publish.ts";
import { useRunActions } from "../runs/use-run-actions.ts";
import { runsHref } from "../shell/routes.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { AfterMergeChecks } from "./AfterMergeChecks.tsx";
import { Callout } from "./Callout.tsx";
import { Properties } from "./Properties.tsx";
import { PullRequests } from "./PullRequests.tsx";
import { RunDisclosures } from "./RunDisclosures.tsx";
import { Breadcrumb, RunHeader, type HeaderControls } from "./RunHeader.tsx";
import { boardOf, calloutOf, checkRowsOf, detailOf, logOf, disclosuresOf, headerActionsOf, mergeRowOf, propertiesOf, pullRowsOf, stepsOf, terminalHrefOf } from "./run-detail-model.ts";
import { Steps } from "./Steps.tsx";
import { Timeline } from "./Timeline.tsx";
import { timelineOf } from "./run-timeline-model.ts";
import { useFollowTerminal, useQueueReadAt } from "./use-stale-terminal.ts";
import { useTalk } from "./use-talk.ts";

/** The loading layout's words, which the board's skeleton is labelled with. */
const LOADING = "Loading run";

/**
 * Run detail: one run of the queue the shell polls every 5s, so the page follows the run while it works, and shows "run gone" once it is removed.
 * @param props the run to draw
 * @param props.runKey the key of the run on the queue
 */
export function RunDetailPage({ runKey }: Readonly<{ runKey: string }>) {
  return useShell().connectionsReady ? <Content runKey={runKey} /> : <DetailSkeleton label={LOADING} />;
}

/**
 * The page once the connections are read: the run the queue holds under this key, or the board's "run gone" when the queue answered without it. A queue the tab kept that does not
 * hold the run is no proof it is gone, since it may have started since: the page is its skeleton until the instance answers. The queue is the list the shell polls; the run's steps and its log come from its own read
 * (`GET /api/queue/<key>`), drawn in place when it answers, so a run whose own read fails (it is gone, or the instance is slow) is drawn from the list.
 * Its own read is made again whenever the queue answers, so its log and steps follow the run's status (a press has the shell read the queue), and one request is made per poll, not two.
 * @param props the run to draw
 * @param props.runKey the key of the run on the queue
 */
function Content({ runKey }: Readonly<{ runKey: string }>) {
  const { queue, connection, client } = useShell();
  const full = usePoll<QueueEntryView>(client.queueEntry(runKey), { connection, isEmpty: () => false, repeat: false });
  useReadFullOnQueue(queue, full);
  const skeleton = <DetailSkeleton label={LOADING} />;
  const gone = queue.cached ? skeleton : <RunGone />;
  return (
    <Lifecycle view={queue} skeleton={skeleton} empty={gone} connection={connection?.name ?? ""}>
      {(data) => runEntryOf({ data, full, runKey, gone })}
    </Lifecycle>
  );
}

function useReadFullOnQueue(queue: LifecycleView<QueueView>, full: Poll<QueueEntryView>): void {
  const answered = useRef(queue.data);
  useEffect(() => {
    if (answered.current !== queue.data) full.refresh();
    answered.current = queue.data;
  }, [queue.data]);
}

function runEntryOf({ data, full, runKey, gone }: Readonly<{ data: QueueView; full: Poll<QueueEntryView>; runKey: string; gone: ReactNode }>): ReactNode {
  const entry = data.entries.find((candidate) => candidate.ticket.key === runKey);
  if (entry === undefined) return gone;
  return <RunDetail entry={detailOf(entry, full.data)} queue={data} log={logOf(data, full.data, runKey)} checks={full.data?.afterMergeChecks} unreadable={full.data?.afterMergeUnreadable} />;
}

/** The panel the board draws for a run that is not on the queue: it was dismissed or removed, and what it left behind was left as it was. */
function RunGone() {
  return (
    <div className="run-gone">
      <div className="run-gone-title">This run is no longer on the board</div>
      <div className="run-gone-text">It was dismissed or removed. The ticket, its branch and its pull requests are left as they were.</div>
      <a className="run-gone-link" href={runsHref}>Back to Runs</a>
    </div>
  );
}

type Shell = ReturnType<typeof useShell>;

type RunPresses = ReturnType<typeof useRunPresses>;

type Board = ReturnType<typeof boardOf>;

type RunParts = Readonly<{
  shell: Shell;
  entry: RunDetailEntry;
  queue: QueueView;
  board: Board;
  presses: RunPresses;
  log: QueueEntryView["runLog"];
  checks: QueueEntryView["afterMergeChecks"];
  unreadable: QueueEntryView["afterMergeUnreadable"];
}>;

/**
 * One run, drawn as the board its status maps to. A press of a verb posts it and has the shell read the queue again; Talk to it is its own press, which says in the banner why herdr did not open.
 * The verbs wait while the instance cannot be reached, and while the queue drawn is the tab's kept copy.
 * A press first clears what the last one said, since that is not what this one says.
 * @param props what the page draws for the run
 * @param props.entry the run's entry on the queue, with its detail
 * @param props.queue the queue the run is on
 * @param props.log the run's log, from its own read
 * @param props.checks the run's after-merge checks, from its own read
 * @param props.unreadable the reason the after-merge checks cannot be read, when they cannot
 */
function RunDetail({ entry, queue, log, checks, unreadable }: Readonly<{ entry: RunDetailEntry; queue: QueueView; log: QueueEntryView["runLog"]; checks: QueueEntryView["afterMergeChecks"]; unreadable: QueueEntryView["afterMergeUnreadable"] }>) {
  const shell = useShell();
  const presses = useRunPresses(shell, entry, queue);
  const board = boardOf(entry, queue);
  return (
    <>
      <RunBanners shell={shell} entry={entry} queue={queue} board={board} presses={presses} />
      <RunColumns shell={shell} entry={entry} queue={queue} board={board} presses={presses} log={log} checks={checks} unreadable={unreadable} />
    </>
  );
}

function useRunPresses({ client, config, connection, queue: read }: Shell, entry: RunDetailEntry, queue: QueueView) {
  const inputs = { client, connection, config, refresh: read.refresh };
  const actions = useRunActions(inputs);
  const talk = useTalk(inputs);
  const publisher = usePublish(inputs);
  const followTerminal = useFollowTerminal(inputs, entry, useQueueReadAt(read, queue));
  const publishes = showsPublish(config);
  const failedRun = useDismissable(publishes ? failedPublishSentence(queue, entry.ticket.key) : null);
  return { actions, talk, publisher, followTerminal, failedRun, publishes };
}

function RunBanners({ shell, entry, queue, board, presses }: Pick<RunParts, "shell" | "entry" | "queue" | "board" | "presses">) {
  const clear = clearPresses(presses);
  const controls = headerControlsOf({ shell, entry, queue, presses, clear });
  return (
    <>
      <Breadcrumb runKey={entry.ticket.key} />
      <FailureBanner {...failureOf(presses)} onRetry={retryAfterClear(clear, shell.queue.refresh)} onDismiss={clear} />
      <RunHeader entry={entry} queue={queue} board={board} now={Date.now()} controls={controls} />
    </>
  );
}

function RunColumns({ shell, entry, queue, board, presses, log, checks, unreadable }: RunParts) {
  return (
    <div className="run-columns">
      <RunMain shell={shell} entry={entry} queue={queue} board={board} presses={presses} log={log} checks={checks} unreadable={unreadable} />
      <Properties entry={entry} values={propertiesOf(entry, queue)} />
    </div>
  );
}

function RunMain({ shell, entry, queue, board, presses, log, checks, unreadable }: RunParts) {
  return (
    <div className="detail-main">
      <Callout board={board} callout={calloutOf(entry, queue, board)} merge={mergeRowOf(entry, queue, { publishes: presses.publishes, terminal: shell.config?.terminal ?? null, connection: shell.connection })} />
      <RunDisclosures disclosures={disclosuresOf(entry, { queue, publisher: shell.config?.publisher })} />
      <Steps steps={stepsOf(entry)} />
      <PullRequests rows={pullRowsOf(entry)} board={board} />
      <AfterMergeChecks rows={checkRowsOf(checks, Date.now())} unreadable={unreadable} />
      <Timeline rows={timelineOf(entry, log, Date.now())} />
    </div>
  );
}

function clearPresses({ actions, talk, publisher, failedRun }: RunPresses): () => void {
  return () => {
    actions.clearRefusal();
    talk.clear();
    publisher.clearRefusal();
    failedRun.dismiss();
  };
}

function retryAfterClear(clear: () => void, refresh: () => void): () => void {
  return () => {
    clear();
    refresh();
  };
}

function failureOf(presses: RunPresses) {
  const pressed = presses.actions.refusal ?? presses.talk.problem;
  const notPublished = pressed === null ? (presses.publisher.refusal ?? presses.failedRun.shown) : null;
  return { sentence: pressed ?? notPublished, title: pressed === null && notPublished !== null ? NOT_PUBLISHED : undefined };
}

function headerControlsOf({ shell, entry, queue, presses, clear }: Readonly<{ shell: Shell; entry: RunDetailEntry; queue: QueueView; presses: RunPresses; clear: () => void }>): HeaderControls {
  const headerActions = headerActionsOf(entry, queue);
  return {
    actions: headerActions,
    terminalHref: terminalHrefOf(entry, headerActions, { terminal: shell.config?.terminal ?? null, connection: shell.connection }),
    followTerminal: presses.followTerminal,
    busy: busyOf(entry, presses),
    disabled: shell.unreachable !== null || shell.queue.cached,
    publish: publishControl({ entry, queue, presses, clear }),
    onPress: pressControl(entry, presses, clear),
  };
}

function busyOf(entry: RunDetailEntry, presses: RunPresses): boolean {
  return presses.actions.busy.has(entry.ticket.key) || presses.talk.busy || presses.publisher.busy;
}

function publishControl({ entry, queue, presses, clear }: Readonly<{ entry: RunDetailEntry; queue: QueueView; presses: RunPresses; clear: () => void }>): HeaderControls["publish"] {
  const publishing = presses.publishes ? publishState(entry, queue) : null;
  if (publishing === null) return null;
  return {
    state: publishing,
    onPress: () => {
      clear();
      void presses.publisher.publish([entry.ticket.key]);
    },
  };
}

function pressControl(entry: RunDetailEntry, presses: RunPresses, clear: () => void): HeaderControls["onPress"] {
  return (verb) => {
    clear();
    if (verb === "talk") presses.talk.press(entry);
    else presses.actions.press(entry, verb);
  };
}
