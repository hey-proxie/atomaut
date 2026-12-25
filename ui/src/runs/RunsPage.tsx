import { useState } from "react";
import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import type { ConfigView, QueueView } from "../api/types.ts";
import { EmptyState } from "../lifecycle/EmptyState.tsx";
import { Lifecycle } from "../lifecycle/Lifecycle.tsx";
import type { LifecycleView } from "../lifecycle/Lifecycle.types.ts";
import { SkeletonBlock } from "../lifecycle/Skeleton.tsx";
import { usePool, type Pool } from "../settings/use-pool.ts";
import { ticketsHref } from "../shell/routes.ts";
import { runningCount } from "../shell/shell-model.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { AfterMergeList } from "./AfterMergeList.tsx";
import { FindingsWaitingList } from "./FindingsWaitingList.tsx";
import { FailureBanner } from "./FailureBanner.tsx";
import { HostAlerts } from "./HostAlerts.tsx";
import { PoolBar } from "./PoolBar.tsx";
import { PullRequestsList } from "./PullRequestsList.tsx";
import { PublishBar } from "./PublishBar.tsx";
import { RunsList } from "./RunsList.tsx";
import { RunsNotices } from "./RunsNotices.tsx";
import { RunsSkeleton } from "./RunsSkeleton.tsx";
import { countText, filteredRuns, groupsOf, PAGE_SIZE, paged } from "./runs-model.ts";
import { failedPublishSentence, showsPublish } from "./publish-model.ts";
import { useFailure } from "./use-failure.ts";
import { usePicked, usePublish } from "./use-publish.ts";
import { useRunActions } from "./use-run-actions.ts";

/**
 * The queue as the lifecycle draws it: a failed read is the page's banner above the last list, so the lifecycle sees it as ready.
 * @param queue the queue view the page holds
 */
const lifecycleOf = (queue: LifecycleView<QueueView>): LifecycleView<QueueView> => (queue.state === "error" ? { ...queue, state: "ready" } : queue);

/**
 * The Runs page: the worker pool bar, and the runs under their headings.
 * @param props what the page is drawn for
 * @param props.filter the status the rail chose, or null for all runs
 */
export function RunsPage({ filter }: Readonly<{ filter: RunStatus | null }>) {
  return useShell().connectionsReady ? <Content filter={filter} /> : <Pending />;
}

/** Until the connections are read the page is its header over the board's skeleton, which needs nothing the browser remembers. */
function Pending() {
  return (
    <>
      <Header count={null} loading />
      <RunsSkeleton />
    </>
  );
}

/**
 * The header: the h1 and the count line, which is the board's skeleton while the queue is read and nothing when it could not be read.
 * @param props what the header shows
 * @param props.count the count line, or null while it is not known
 * @param props.loading true while the queue is read
 */
function Header({ count, loading }: Readonly<{ count: string | null; loading: boolean }>) {
  return (
    <div className="page-header">
      <div className="page-header-title">
        <h1 className="page-heading">Runs</h1>
        {count !== null ? <span className="page-count">{count}</span> : loading ? <SkeletonBlock shape="count" /> : null}
      </div>
    </div>
  );
}

/**
 * The page once the connections are read. While an SSH instance cannot be reached the rows and the pool's button are the last known ones, and nothing on them is pressed; nor while the
 * queue drawn is the tab's kept copy (A11-270), until the instance's own answer arrives.
 * A refusal keeps the ticks, so the person can read the sentence and try again; a post the server took drops the runs it posted, and a run ticked while it was out stays ticked.
 * @param props what the page is drawn for
 * @param props.filter the status the rail chose, or null for all runs
 */
function Content({ filter }: Readonly<{ filter: RunStatus | null }>) {
  const page = usePageState(filter);
  return (
    <>
      <Header count={page.queue.data === null ? null : countText(page.queue.data.entries.length, runningCount(page.queue.data))} loading={page.queue.state === "loading"} />
      <FailureBanner sentence={page.failure.sentence} title={page.failure.title} onRetry={page.failure.retry} onDismiss={page.failure.dismiss} />
      <Lifecycle view={lifecycleOf(page.queue)} skeleton={<RunsSkeleton />} empty={page.queue.data === null ? null : <NoRuns queue={page.queue.data} pool={page.pool} disabled={page.disabled} reviewer={page.config?.reviewer} />} connection={page.connection?.name ?? ""}>
        {(data) => <Ready data={data} page={page} />}
      </Lifecycle>
    </>
  );
}

function usePageState(filter: RunStatus | null) {
  const { queue, client, config, connection, unreachable } = useShell();
  const pool = usePool(client, queue);
  const actions = useRunActions({ client, connection, config, refresh: queue.refresh });
  const publisher = usePublish({ client, refresh: queue.refresh });
  const publishes = showsPublish(config);
  const picked = usePicked(publishes ? queue.data : null);
  const failedRun = publishes && queue.data !== null ? failedPublishSentence(queue.data) : null;
  const failure = useFailure({ queue, actions, publisher, failedRun, pool });
  const paging = useLimit(filter);
  return { filter, queue, config, connection, pool, actions, publisher, publishes, picked, failure, paging, disabled: unreachable !== null || queue.cached };
}

type PageState = ReturnType<typeof usePageState>;

function Ready({ data, page }: Readonly<{ data: QueueView; page: PageState }>) {
  return data.entries.length === 0 ? <NoRuns queue={data} pool={page.pool} disabled={page.disabled} reviewer={page.config?.reviewer} /> : <Filled data={data} page={page} />;
}

function Filled({ data, page }: Readonly<{ data: QueueView; page: PageState }>) {
  return (
    <>
      <HostAlerts alerts={data.hostAlerts} />
      <RunsNotices queue={data} reviewer={page.config?.reviewer} now={Date.now()} />
      <PoolBar queue={data} pool={page.pool} disabled={page.disabled} />
      <RunsList page={paged(groupsOf(data, filteredRuns(data, page.filter)), page.paging.limit)} context={{ queue: data, publisher: page.config?.publisher, now: Date.now(), busy: page.actions.busy, disabled: page.disabled, press: page.actions.press, ticks: page.publishes ? { picked: page.picked.keys, toggle: page.picked.toggle } : null }} onMore={page.paging.more} />
      <Lists queue={data} disabled={page.disabled} />
      {page.publishes && page.picked.keys.length > 0 ? <PublishBar count={page.picked.keys.length} busy={page.publisher.busy} disabled={page.disabled} onClear={page.picked.clear} onPublish={() => postPicked(page)} /> : null}
    </>
  );
}

function postPicked(page: PageState): void {
  const keys = page.picked.keys;
  void page.publisher.publish(keys).then((accepted) => accepted && page.picked.remove(keys));
}

/**
 * How many rows are drawn: 50, and 50 more for each Load more. It starts again at 50 when the rail chooses another status, and is kept while the list is replaced by a reconnecting or unreachable frame.
 * @param filter the status the rail chose, or null for all runs
 */
function useLimit(filter: RunStatus | null): Readonly<{ limit: number; more: () => void }> {
  const [state, setState] = useState({ filter, limit: PAGE_SIZE });
  const limit = state.filter === filter ? state.limit : PAGE_SIZE;
  return { limit, more: () => setState({ filter, limit: limit + PAGE_SIZE }) };
}

/**
 * The lists below the runs: the open pull requests no run lists, the open After-merge checks and the filings the board holds back. A pull request can be a person's while no run exists, and a check outlives its run, so they are drawn under the
 * empty panel too.
 * @param props what the lists are drawn from
 * @param props.queue the queue view the page holds
 * @param props.disabled true while the rows can not be pressed
 */
function Lists({ queue, disabled }: Readonly<{ queue: QueueView; disabled: boolean }>) {
  return (
    <>
      <PullRequestsList entries={queue.entries} reviews={queue.pulls ?? {}} runLog={queue.openedPullLog} />
      {queue.afterMergeUnreadable === undefined ? null : <div role="alert" className="run-meta after-merge-refused">{queue.afterMergeUnreadable}</div>}
      <AfterMergeList checks={queue.afterMergeChecks ?? []} disabled={disabled} />
      <FindingsWaitingList />
    </>
  );
}

/**
 * The panel of a queue with no run: the pool bar over the board's "No runs yet".
 * @param props what the panel is drawn from
 * @param props.queue the queue view the page holds
 * @param props.pool the worker pool
 * @param props.disabled true while the buttons can not be pressed
 * @param props.reviewer the reviewer the config names, if any
 */
function NoRuns({ queue, pool, disabled, reviewer }: Readonly<{ queue: QueueView; pool: Pool; disabled: boolean; reviewer: ConfigView["reviewer"] | undefined }>) {
  return (
    <>
      <HostAlerts alerts={queue.hostAlerts} />
      <RunsNotices queue={queue} reviewer={reviewer} now={Date.now()} />
      <PoolBar queue={queue} pool={pool} disabled={disabled} />
      <EmptyState title="No runs yet" text="Queue tickets from the Tickets page and each one shows up here as it runs." actions={<a className="empty-link" href={ticketsHref}>Go to Tickets</a>} />
      <Lists queue={queue} disabled={disabled} />
    </>
  );
}
