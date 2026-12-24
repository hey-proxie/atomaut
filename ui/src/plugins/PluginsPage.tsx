import { useMemo, useState, type ReactNode } from "react";
import { connectionLabel } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { EditFile, PluginsAnswer, SettingsView, ViewConnection } from "../api/types.ts";
import { usePoll } from "../api/use-poll.ts";
import { Lifecycle } from "../lifecycle/Lifecycle.tsx";
import { OutcomeBanner } from "../settings/Banners.tsx";
import type { Editing } from "../settings/HostFileSection.tsx";
import { ReviewDialog } from "../settings/ReviewDialog.tsx";
import { editableRows, filesStaged, idOf, remoteNote, stagedIn } from "../settings/settings-model.ts";
import { UnsavedBars } from "../settings/UnsavedBar.tsx";
import { useDrafts } from "../settings/use-drafts.ts";
import { useHostFile } from "../settings/use-host-file.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { ClaudeTab } from "./ClaudeTab.tsx";
import { ConcernCard, RefusedPackage } from "./ConcernCard.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { PageProvider } from "./PageContext.ts";
import { HostNote, NoticeBanner, UnknownBanner } from "./PluginBanners.tsx";
import { NOT_READ_YET, useProvidedPluginsRead, type PluginsReadValue } from "./PluginsRead.tsx";
import { PluginsSkeleton } from "./PluginsSkeleton.tsx";
import { panelId, PluginTabs, tabId, type Tab } from "./PluginTabs.tsx";
import { checkedWords, isLocal, NOT_CHECKED_YET, notChecked } from "./plugins-model.ts";
import { useChanges, type Changes } from "./use-changes.ts";

const BLANK_COUNTS: Readonly<Record<Tab, number | null>> = { integrations: null, claude: null };

const INTEGRATIONS_WORDS = "One plugin is active for each concern. A secret typed here is stored on the instance's machine and never shown again; one with no field is set on the host with the command shown. A change here applies after the instance restarts.";

type Views = Readonly<{ tab: Tab; setTab: (tab: Tab) => void; open: string | null; setOpen: (concern: string | null) => void }>;

type LoadedProps = Readonly<{ answer: PluginsAnswer; unknown: boolean; view: SettingsView | null; viewWords: string; changes: Changes; editing: Omit<Editing, "remote">; onRetry: () => void; onReadAgain: () => void; flowBanner: ReactNode } & Views>;

/** The Plugins page, inside the shell and the plugins read the island provides. */
export function PluginsPage() {
  return useShell().connectionsReady ? <Content /> : <div className="plugins"><Header /><Reading /></div>;
}

/** The h1 and the sentence under it that tell the two kinds of plugin apart: they are on every state of the page. */
function Header() {
  return (
    <div className="plugins-head">
      <h1 className="page-heading">Plugins</h1>
      <p className="plugins-lede">
        Two kinds. <strong className="plugins-kind">Integrations</strong> are code atomaut runs to reach other systems: tracker, code host, chat.{" "}
        <strong className="plugins-kind">Claude plugins</strong> are skills and conventions your workers load.
      </p>
    </div>
  );
}

/** What the page draws while the plugins are being read: the tabs with no counts, and the Plugins Loading board's cards. */
function Reading() {
  return (
    <>
      <PluginTabs tab="integrations" counts={BLANK_COUNTS} onChoose={() => undefined} />
      <PluginsSkeleton />
    </>
  );
}

/**
 * The page once the connections are read. It reads the plugins once (the shell's shared read, which the badge uses too) and the settings once, and holds the changes: an atomaut plugin's action, a
 * Claude plugin's key of the host file, and a concern's own settings edited through the Settings flow. A failed first read is the shared error banner with Retry; an instance that cannot be reached
 * after an answer is the Unknown board: every status unknown over the last answer. While the plugins drawn are the tab's kept copy (A11-270), a plugin's action waits for the instance's own
 * answer, since it is sent the bases the instance last answered; while the settings are, so do Review, Save and Restore of the host file.
 */
function Content() {
  const reads = usePluginsReads();
  const flows = useChangeFlows(reads);
  const [tab, setTab] = useState<Tab>("integrations");
  const [open, setOpen] = useState<string | null>("tracker");
  return (
    <>
      <PluginsScreen reads={reads} flows={flows} tabs={{ tab, setTab, open, setOpen }} />
      <PluginsDialogs reads={reads} flows={flows} />
    </>
  );
}

type Reads = ReturnType<typeof usePluginsReads>;

type Flows = ReturnType<typeof useChangeFlows>;

function usePluginsReads() {
  const { client, connection, queue, checkNow } = useShell();
  const plugins = useProvidedPluginsRead() ?? NOT_READ_YET;
  const settings = usePoll<SettingsView>(client.settings, { connection, repeat: false, isEmpty: () => false });
  const state = useDrafts(connection?.name ?? "");
  const rows = useMemo(() => (settings.data === null ? [] : editableRows(settings.data)), [settings.data]);
  const unknown = unreachableRead(plugins, queue);
  return { client, connection, checkNow, plugins, settings, state, rows, unknown };
}

function useChangeFlows(reads: Reads) {
  const { client, plugins, settings, state, rows } = reads;
  const readAgain = () => {
    settings.refresh();
    plugins.refresh();
  };
  const flow = useHostFile({ client, read: readAgain, rows, drafts: state.drafts, discard: state.discard });
  const changing = useChanges({ client, read: readAgain, held: { answer: plugins.data, state: plugins.state }, started: flow.clearOutcome });
  const changes = plugins.cached ? { ...changing, busy: true } : changing;
  const busy = flow.busy || settings.cached;
  return { flow, changes, busy, readAgain };
}

function PluginsScreen({ reads, flows, tabs }: Readonly<{ reads: Reads; flows: Flows; tabs: Views }>) {
  const { connection, plugins, unknown, settings } = reads;
  const viewWords = settings.refusal ?? "Reading the settings…";
  return (
    <div className="plugins">
      <Header />
      <Lifecycle view={unknown ? { ...plugins, state: "ready" } : plugins} skeleton={<Reading />} empty={null} connection={connection?.name ?? ""}>
        {(answer) => <Loaded answer={answer} unknown={unknown} view={settings.data} viewWords={viewWords} changes={flows.changes} onRetry={retryUnknown(reads)} onReadAgain={clearThen(flows.changes, flows.readAgain)} editing={editingOf(reads, flows)} flowBanner={flowBannerOf(flows)} {...tabs} />}
      </Lifecycle>
    </div>
  );
}

function PluginsDialogs({ reads, flows }: Readonly<{ reads: Reads; flows: Flows }>) {
  const { flow, changes, busy } = flows;
  const bars = barsOf(reads, flows);
  return (
    <>
      <UnsavedBars files={bars} busy={busy || changes.busy} onDiscard={discardOf(reads)} onReview={reviewOf(flows)} />
      {flow.review === null ? null : <ReviewDialog review={flow.review} busy={busy} onBack={flow.closeReview} onSave={flow.save} />}
      {changes.pending === null ? null : <ConfirmDialog pending={changes.pending} onCancel={changes.cancel} onConfirm={changes.confirm} />}
    </>
  );
}

function retryUnknown({ checkNow, plugins }: Reads): () => void {
  return () => {
    checkNow();
    plugins.refresh();
  };
}

function clearThen(changes: Changes, next: () => void): () => void {
  return () => {
    changes.clear();
    next();
  };
}

function editingOf({ state }: Reads, { flow }: Flows): Omit<Editing, "remote"> {
  return { drafts: state.drafts, staged: flow.staging.staged, problems: flow.staging.problems, type: state.type };
}

function flowBannerOf({ flow, changes, busy }: Flows): ReactNode {
  const onRestore = () => {
    changes.clear();
    if (flow.outcome?.kind === "saved") flow.restore(flow.outcome.file);
  };
  const onReadAgain = clearThen(changes, () => flow.readAgain());
  return <OutcomeBanner outcome={flow.outcome} actions={{ busy, onRestore, onReadAgain }} />;
}

function barsOf({ connection }: Reads, { flow }: Flows) {
  if (!isLocal(connection)) return [];
  return filesStaged(flow.staging.staged).map((file) => ({ file, count: stagedIn(flow.staging.staged, file).length }));
}

function discardOf({ state, rows }: Reads): (file: EditFile) => void {
  return (file) => state.discard(rows.filter((row) => row.file === file && state.drafts[idOf(row)] !== undefined).map(idOf));
}

function reviewOf({ flow, changes }: Flows): (file: EditFile) => void {
  return (file) => {
    changes.clear();
    flow.openReview(file);
  };
}

/**
 * The page once the plugins are read: the banners that say how the last change went, the two tabs, and the tab chosen.
 * @param props the page's inputs
 * @param props.answer the plugins answer the page draws
 * @param props.unknown true when the instance cannot be reached, so every status is unknown
 * @param props.view the settings view, or null before it is read
 * @param props.viewWords what the page says of the settings while they are read or refused
 * @param props.changes the pending change, whether a change runs, and its notice
 * @param props.editing what the host file's keys show and how they are typed, without the remote note
 * @param props.onRetry checks the instance again, from the Unknown banner
 * @param props.onReadAgain reads the plugins and the settings again
 * @param props.flowBanner the banner that says how the last host file save or restore went
 * @param props.tab the tab showing
 * @param props.setTab shows another tab
 * @param props.open the concern whose card is open, or null
 * @param props.setOpen opens a concern's card, or closes it with null
 */
function Loaded(props: LoadedProps) {
  const { connection } = useShell();
  return (
    <PageProvider value={pageOf(props, connection)}>
      <LoadedStatus {...props} />
      <LoadedNotes answer={props.answer} />
      <LoadedTabs {...props} />
    </PageProvider>
  );
}

function pageOf({ answer, unknown, changes, view, viewWords, editing }: LoadedProps, connection: ViewConnection | null) {
  const remote = remoteNoteOf(connection);
  const controls = remote === null && answer.note === null;
  const instance = unknown ? (connection?.name ?? "") : null;
  const unchecked = uncheckedWords(answer, instance);
  return { answer, instance, unchecked, controls, changes, view, viewWords, editing: { ...editing, remote: controls ? null : (remote ?? answer.note) } };
}

function LoadedStatus({ answer, unknown, changes, flowBanner, onRetry, onReadAgain }: LoadedProps) {
  const { connection } = useShell();
  const age = checkedWords(answer, Date.now());
  return (
    <>
      {age === null ? null : <p className="plugins-checked">{age}</p>}
      {unknown ? <UnknownBanner instance={connection?.name ?? ""} onRetry={onRetry} /> : null}
      <NoticeBanner notice={changes.notice} busy={changes.busy} onReadAgain={onReadAgain} />
      {flowBanner}
    </>
  );
}

function LoadedNotes({ answer }: Readonly<{ answer: PluginsAnswer }>) {
  const { connection } = useShell();
  const remote = remoteNoteOf(connection);
  return (
    <>
      {remote === null ? null : <p className="plugins-remote">{remote}</p>}
      {answer.note === null ? null : <HostNote note={answer.note} />}
    </>
  );
}

function LoadedTabs({ answer, tab, setTab, open, setOpen }: LoadedProps) {
  return (
    <>
      <PluginTabs tab={tab} counts={{ integrations: answer.concerns.length, claude: answer.claude.plugins.length }} onChoose={setTab} />
      <div role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)} className="plugin-panel-tab">
        {tab === "integrations" ? <Integrations answer={answer} open={open} onOpen={setOpen} /> : <ClaudeTab />}
      </div>
    </>
  );
}

/**
 * Whether the instance cannot be reached: the queue the shell polls is what notices the instance has gone, and the plugins are read again by
 * themselves only while the instance runs their checks.
 * @param plugins the plugins read the shell shares
 * @param queue the queue the shell polls
 * @param queue.state the state of the queue the shell polls
 */
function unreachableRead(plugins: PluginsReadValue, queue: { state: string }): boolean {
  return plugins.data !== null && (queue.state === "unreachable" || plugins.state === "unreachable");
}

/**
 * The note of the instance this page is not local to, or null when the connection is local or absent.
 * @param connection the shell's connection, or null
 */
function remoteNoteOf(connection: ViewConnection | null): string | null {
  return connection === null || isLocal(connection) ? null : remoteNote(connectionLabel(connection));
}

/**
 * The words that say whether the plugins were checked on this instance, or that they were not checked yet.
 * @param answer the plugins answer
 * @param instance the instance whose checks are unknown, or null
 */
function uncheckedWords(answer: PluginsAnswer, instance: string | null): string | null {
  if (instance !== null) return notChecked(instance);
  return answer.checkedAt === null ? NOT_CHECKED_YET : null;
}

/**
 * The Integrations tab: a card for each concern, then the packages the registry refused.
 * @param props the tab's inputs
 * @param props.answer the plugins answer, with its concerns and refused packages
 * @param props.open the concern whose card is open, or null
 * @param props.onOpen opens a concern's card, or closes it with null
 */
function Integrations({ answer, open, onOpen }: Readonly<{ answer: PluginsAnswer; open: string | null; onOpen: (concern: string | null) => void }>) {
  return (
    <div className="plugin-tab">
      <p className="plugin-lede">{INTEGRATIONS_WORDS}</p>
      <div className="plugin-cards">
        {answer.concerns.map((concern) => <ConcernCard key={concern.concern} concern={concern} open={open === concern.concern} onToggle={() => onOpen(open === concern.concern ? null : concern.concern)} />)}
        {answer.refused.map(({ plugin, failure }) => <RefusedPackage key={plugin} plugin={plugin} failure={failure} />)}
      </div>
    </div>
  );
}
