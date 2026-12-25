import { useMemo } from "react";
import { connectionLabel } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { SettingsPage as Section } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";
import type { EditFile, SettingsView, ViewConnection } from "../api/types.ts";
import { usePoll } from "../api/use-poll.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { Notes, OutcomeBanner, ReadRefusals } from "./Banners.tsx";
import { ConventionsNotes } from "./ConventionsNotes.tsx";
import { EventSources } from "./EventSources.tsx";
import { HostFileSection, type Editing } from "./HostFileSection.tsx";
import { Models, Workers } from "./PageControls.tsx";
import { ReadFailure } from "./ReadFailure.tsx";
import { RestoreBackups } from "./RestoreBackups.tsx";
import { ReviewDialog } from "./ReviewDialog.tsx";
import { editableRows, filesStaged, idOf, PAGE_WORDS, remoteNote, stagedIn } from "./settings-model.ts";
import { SettingsSkeleton } from "./SettingsSkeleton.tsx";
import { UnsavedBars } from "./UnsavedBar.tsx";
import { useDrafts } from "./use-drafts.ts";
import { useHostFile, type HostFile } from "./use-host-file.ts";

type ReadResult = ReturnType<typeof usePoll<SettingsView>>;
type DraftState = ReturnType<typeof useDrafts>;
type EditableRows = ReturnType<typeof editableRows>;

/**
 * The Settings page of one section of the split.
 * @param props the page's inputs
 * @param props.section the section of the split this page shows
 */
export function SettingsPage({ section }: Readonly<{ section: Section }>) {
  return useShell().connectionsReady ? <Content section={section} /> : <div className="settings"><Header section={section} /><SettingsSkeleton /></div>;
}

/**
 * The h1 of every state of the page, and the subtitle of the page of the split it is.
 * @param props the header's inputs
 * @param props.section the section of the split this page shows
 */
function Header({ section }: Readonly<{ section: Section }>) {
  return (
    <div className="settings-head">
      <h1 className="page-heading">Settings</h1>
      <p className="settings-lede">{PAGE_WORDS[section]}</p>
    </div>
  );
}

/**
 * The page once the connections are read. It holds what the settings read gives and what is typed over it: the staged changes, and the review, save and restore of the host files. A
 * failed read is above the last one read, if any; with none the page is its skeleton, while it loads and while the instance restarts. While the settings drawn are the tab's kept copy
 * (A11-270), Review, Save and Restore wait for the instance's own answer. What is typed is kept apart from what is read, so a new read never moves it.
 * @param props the page's inputs
 * @param props.section the section of the split this page shows
 */
function Content({ section }: Readonly<{ section: Section }>) {
  const { client, connection } = useShell();
  const read = usePoll<SettingsView>(client.settings, { connection, isEmpty: () => false });
  const view = read.data;
  const local = connection === null || connection.kind === "local";
  const state = useDrafts(connection?.name ?? "");
  const rows = useMemo(() => (view === null ? [] : editableRows(view)), [view]);
  const flow = useHostFile({ client, read: read.refresh, rows, drafts: state.drafts, discard: state.discard });
  const busy = flow.busy || read.cached;
  return contentOf({ section, connection, local, read, view, state, rows, flow, busy });
}

function contentOf({ section, connection, local, read, view, state, rows, flow, busy }: Readonly<{ section: Section; connection: ViewConnection | null; local: boolean; read: ReadResult; view: SettingsView | null; state: DraftState; rows: EditableRows; flow: HostFile; busy: boolean }>) {
  const editing = editingOf({ connection, local, staging: flow.staging, state });
  const bars = local ? barsOf(flow.staging.staged) : [];
  const discard = discardOf(state, rows);
  return (
    <>
      {settingsPage({ section, connection, read, view, flow, busy, editing, local })}
      <UnsavedBars files={bars} busy={busy} onDiscard={discard} onReview={flow.openReview} />
      {flow.review === null ? null : <ReviewDialog review={flow.review} busy={busy} onBack={flow.closeReview} onSave={flow.save} />}
    </>
  );
}

function editingOf({ connection, local, staging, state }: Readonly<{ connection: ViewConnection | null; local: boolean; staging: HostFile["staging"]; state: DraftState }>): Editing {
  return {
    drafts: state.drafts, staged: staging.staged, problems: staging.problems, type: state.type,
    remote: local || connection === null ? null : remoteNote(connectionLabel(connection)),
  };
}

function barsOf(staged: Parameters<typeof filesStaged>[0]) {
  return filesStaged(staged).map((file) => ({ file, count: stagedIn(staged, file).length }));
}

function discardOf(state: DraftState, rows: EditableRows) {
  return (file: EditFile) => state.discard(rows.filter((row) => row.file === file && state.drafts[idOf(row)] !== undefined).map(idOf));
}

function settingsPage({ section, connection, read, view, flow, busy, editing, local }: Readonly<{ section: Section; connection: ViewConnection | null; read: ReadResult; view: SettingsView | null; flow: HostFile; busy: boolean; editing: Editing; local: boolean }>) {
  const { outcome } = flow;
  return (
    <div className="settings">
      <Header section={section} />
      <ReadFailure read={read} name={connection?.name ?? ""} hasSettings={view !== null} />
      {view === null ? (read.state === "loading" || read.state === "reconnecting" ? <SettingsSkeleton /> : null) : <Sections section={section} view={view} flow={flow} busy={busy} editing={editing} local={local} onRestore={() => outcome?.kind === "saved" && flow.restore(outcome.file)} />}
    </div>
  );
}

/**
 * The sections of the page once the settings are read: the banners that say how the last action went, the page's own controls, and the host file's keys. `busy` holds the buttons that write.
 * @param props the sections' inputs
 * @param props.section the section of the split this page shows
 * @param props.view the settings the page reads, with their refusals and notes
 * @param props.flow the host file's state: what is staged, the outcome and the review
 * @param props.busy true while a write runs, which disables the buttons that write
 * @param props.editing what the host file's keys show and how they are typed
 * @param props.local true when the page reads this machine's own instance
 * @param props.onRestore called to restore the backup of the last saved file
 */
function Sections({ section, view, flow, busy, editing, local, onRestore }: Readonly<{ section: Section; view: SettingsView; flow: HostFile; busy: boolean; editing: Editing; local: boolean; onRestore: () => void }>) {
  return (
    <>
      {bannersOf({ view, flow, busy, onRestore })}
      {section === "models" ? <Models /> : null}{section === "workers" ? <Workers /> : null}
      <HostFileSection view={view} page={section} editing={editing} />
      {section === "machine" ? <EventSources /> : null}
      {section === "machine" ? <ConventionsNotes view={view} /> : null}
      {section === "machine" && local ? <RestoreBackups view={view} busy={busy} onRestore={flow.restore} /> : null}
    </>
  );
}

function bannersOf({ view, flow, busy, onRestore }: Readonly<{ view: SettingsView; flow: HostFile; busy: boolean; onRestore: () => void }>) {
  return (
    <>
      <ReadRefusals refusals={view.refusals} />
      <Notes notes={view.notes} />
      <OutcomeBanner outcome={flow.outcome} actions={{ busy, onRestore, onReadAgain: flow.readAgain }} />
    </>
  );
}
