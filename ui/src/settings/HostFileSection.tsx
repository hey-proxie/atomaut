import { useState } from "react";
import type { EditFile, SettingsView } from "../api/types.ts";
import type { SettingsPage } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";
import { SearchIcon } from "./icons.tsx";
import { SettingRow } from "./SettingRow.tsx";
import { EDIT_FILES, idOf, matchCount, pageGroups, searchWords, visibleGroups, type Drafts, type RowGroup, type Staged } from "./settings-model.ts";

const HOST_WORDS = "What this instance has enabled, as its file says now. The instance read it when it started, except the brief and review notes, which are read for each run. Changes are reviewed, then saved.";

/** What the rows of the page need to draw and to stage a change on. */
export type Editing = Readonly<{
  drafts: Drafts;
  staged: readonly Staged[];
  problems: Readonly<Record<string, string>>;
  type: (id: string, text: string) => void;
  /** Null for a local instance. For a remote one, the sentence that its files are changed on that machine: every input is then read-only. */
  remote: string | null;
}>;

type Search = Readonly<{ query: string; setQuery: (query: string) => void; showDefaults: boolean; setShowDefaults: (show: boolean) => void }>;

/**
 * The id of a group's heading, which names its section.
 * @param group the group's name, as its heading reads
 */
const headingId = (group: string): string => `h-g-${group.toLowerCase().replace(/[^a-z]+/g, "-")}`;

const ofFile = (groups: readonly RowGroup[], file: EditFile): RowGroup[] =>
  groups.map(({ group, rows }) => ({ group, rows: rows.filter((row) => row.file === file) })).filter(({ rows }) => rows.length > 0);

/**
 * The host file's keys on one page of the split, over the rows `page` owns: the heading and sentence of the boards, the search and "Show settings at their defaults", and the keys by group.
 * The project file's keys sit under their own heading in the same pattern, since a review and a save are one file each.
 * The boards draw the keys at their defaults, so they start shown.
 * @param props the section's props
 * @param props.view the Settings view the rows come from
 * @param props.page the page of the split whose rows are drawn
 * @param props.editing what the rows need to draw and to stage a change on
 */
export function HostFileSection({ view, page, editing }: Readonly<{ view: SettingsView; page: SettingsPage; editing: Editing }>) {
  const [query, setQuery] = useState("");
  const [showDefaults, setShowDefaults] = useState(true);
  const [hostGroups, projectGroups] = groupsByFile(view, page, { query, showDefaults });
  return (
    <>
      <HostFileHeading view={view} page={page} editing={editing} search={{ query, setQuery, showDefaults, setShowDefaults }} />
      <Groups groups={hostGroups} editing={editing} />
      <ProjectFileGroups groups={projectGroups} editing={editing} />
    </>
  );
}

function groupsByFile(view: SettingsView, page: SettingsPage, filter: Readonly<{ query: string; showDefaults: boolean }>): RowGroup[][] {
  const groups = visibleGroups(pageGroups(view, page), filter);
  return EDIT_FILES.map((file) => ofFile(groups, file));
}

function HostFileHeading({ view, page, editing, search }: Readonly<{ view: SettingsView; page: SettingsPage; editing: Editing; search: Search }>) {
  const words = searchWords(search.query, matchCount(view, page, search.query));
  return (
    <>
      <FileHeading title="Host file" file="host.json" words={HOST_WORDS} />
      {editing.remote === null ? null : <p className="settings-remote">{editing.remote}</p>}
      <SearchRow query={search.query} setQuery={search.setQuery} showDefaults={search.showDefaults} setShowDefaults={search.setShowDefaults} />
      <p role="status" className="settings-search-status">{words}</p>
    </>
  );
}

function ProjectFileGroups({ groups, editing }: Readonly<{ groups: readonly RowGroup[]; editing: Editing }>) {
  return groups.length === 0 ? null : (
    <>
      <FileHeading title="Project file" file="project.json" words={null} />
      <Groups groups={groups} editing={editing} />
    </>
  );
}

/**
 * The heading of a file's rows: "Host file host.json", or "Project file project.json".
 * @param props the heading's props
 * @param props.title the heading's words, such as "Host file"
 * @param props.file the file whose rows follow
 * @param props.words the sentence under the heading, or null for none
 */
function FileHeading({ title, file, words }: Readonly<{ title: string; file: EditFile; words: string | null }>) {
  return (
    <div className="settings-divider settings-divider-file">
      <h2 className="settings-heading">{title} <code className="settings-file">{file}</code></h2>
      {words === null ? null : <p className="settings-lede">{words}</p>}
    </div>
  );
}

/**
 * The groups of one file, each with its rows.
 * @param props the groups' props
 * @param props.groups the groups to draw, each with its rows
 * @param props.editing what the rows need to draw and to stage a change on
 */
function Groups({ groups, editing }: Readonly<{ groups: readonly RowGroup[]; editing: Editing }>) {
  const stagedIds = new Set(editing.staged.map(({ id }) => id));
  return (
    <>
      {groups.map((section) => (
        <GroupSection key={section.group} section={section} editing={editing} stagedIds={stagedIds} />
      ))}
    </>
  );
}

function GroupSection({ section, editing, stagedIds }: Readonly<{ section: RowGroup; editing: Editing; stagedIds: Set<string> }>) {
  return (
    <section aria-labelledby={headingId(section.group)} className="settings-section">
      <h3 id={headingId(section.group)} className="settings-section-title">{section.group}</h3>
      <RowCard section={section} editing={editing} stagedIds={stagedIds} />
    </section>
  );
}

function RowCard({ section, editing, stagedIds }: Readonly<{ section: RowGroup; editing: Editing; stagedIds: Set<string> }>) {
  return (
    <div className="settings-card">
      {section.rows.map((row) => {
        const id = idOf(row);
        const edit = row.editable && row.input !== null ? { draft: editing.drafts[id], onType: (text: string) => editing.type(id, text), readOnly: editing.remote !== null } : null;
        return <SettingRow key={id} row={row} edit={edit} staged={stagedIds.has(id)} problem={editing.problems[id]} />;
      })}
    </div>
  );
}

/**
 * The search box and the switch for settings at their defaults, as the boards draw them.
 * @param props the search row's props
 * @param props.query the text typed in the search box
 * @param props.setQuery sets the text typed in the search box
 * @param props.showDefaults whether settings at their defaults are shown
 * @param props.setShowDefaults sets whether settings at their defaults are shown
 */
function SearchRow({ query, setQuery, showDefaults, setShowDefaults }: Readonly<{ query: string; setQuery: (query: string) => void; showDefaults: boolean; setShowDefaults: (show: boolean) => void }>) {
  return (
    <div className="settings-search-row">
      <SearchBox query={query} setQuery={setQuery} />
      <DefaultsToggle showDefaults={showDefaults} setShowDefaults={setShowDefaults} />
    </div>
  );
}

function SearchBox({ query, setQuery }: Readonly<{ query: string; setQuery: (query: string) => void }>) {
  return (
    <label className="settings-search">
      <span className="visually-hidden">Search settings by key or description</span>
      <SearchIcon />
      <input type="text" value={query} placeholder="Search by key or description" onChange={(event) => setQuery(event.target.value)} />
    </label>
  );
}

function DefaultsToggle({ showDefaults, setShowDefaults }: Readonly<{ showDefaults: boolean; setShowDefaults: (show: boolean) => void }>) {
  return (
    <label className="settings-check">
      <input type="checkbox" checked={showDefaults} onChange={(event) => setShowDefaults(event.target.checked)} />
      Show settings at their defaults
    </label>
  );
}
