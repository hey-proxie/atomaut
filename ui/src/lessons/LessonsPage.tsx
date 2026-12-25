import { useMemo, useState } from "react";
import type { Lesson } from "../../../src/ticket-mode/retro/lessons-store.ts";
import type { LessonsView } from "../../../src/ticket-mode/retro/lessons-route.ts";
import type { Client } from "../api/client.ts";
import { usePoll } from "../api/use-poll.ts";
import type { Poll } from "../api/use-poll.types.ts";
import { EmptyState } from "../lifecycle/EmptyState.tsx";
import { Lifecycle } from "../lifecycle/Lifecycle.tsx";
import { ListSkeleton, SkeletonBlock } from "../lifecycle/Skeleton.tsx";
import { useShell } from "../shell/ShellProvider.tsx";
import { carriedText, countText, dayOf, isEmptyLessons, runLink, ticketOfRun } from "./lessons-model.ts";

/** A person's edit or delete of a lesson, sent to the instance: null once it is taken, or the instance's refusal sentence. */
type Change = Readonly<{ edit: (repo: string, id: string, text: string) => Promise<string | null>; remove: (repo: string, id: string) => Promise<string | null> }>;

type LessonMode = "read" | "edit" | "delete";

type LessonEditing = Readonly<{
  mode: LessonMode;
  setMode: (mode: LessonMode) => void;
  text: string;
  setText: (text: string) => void;
  busy: boolean;
  refusal: string | null;
  setRefusal: (refusal: string | null) => void;
  send: (sent: Promise<string | null>) => Promise<void>;
}>;

type LessonActionsProps = Readonly<{ repo: string; lesson: Lesson; change: Change; editing: LessonEditing }>;

/**
 * The Lessons page (A11-432): what the daily retro learnt from each repository's runs, from `/api/lessons`, which worker and planner briefs carry while `tickets.lessons` is on. A person edits a lesson
 * the retro worded wrongly, or deletes one that is wrong; the instance's refusal is shown under the lesson, in its own words. A file the instance cannot read is said, never shown as empty.
 * A change that is taken reads the lessons again, so the page shows what the next brief carries.
 */
export function LessonsPage() {
  const { client, connection, connectionsReady } = useShell();
  const read = useMemo(() => client.lessons, [client]);
  const lessons = usePoll(read, { connection, enabled: connectionsReady, isEmpty: isEmptyLessons });
  return (
    <>
      <LessonsHeader lessons={lessons} />
      <LessonsList lessons={lessons} change={lessonChange(client, lessons)} connection={connection?.name ?? ""} />
    </>
  );
}

function lessonChange(client: Client, lessons: Poll<LessonsView>): Change {
  const taken = (answer: Readonly<{ ok: true } | { ok: false; refusal: string }>): string | null => {
    if (!answer.ok) return answer.refusal;
    lessons.refresh();
    return null;
  };
  return {
    edit: async (repo, id, text) => taken(await client.editLesson(repo, id, text)),
    remove: async (repo, id) => taken(await client.deleteLesson(repo, id)),
  };
}

function LessonsHeader({ lessons }: Readonly<{ lessons: Poll<LessonsView> }>) {
  return (
    <div className="page-header lessons-header">
      <div className="page-header-title">
        <h1 className="page-heading">Lessons</h1>
        {lessons.data !== null ? <span className="page-count">{countText(lessons.data)}</span> : lessons.state === "loading" ? <SkeletonBlock shape="count" /> : null}
      </div>
    </div>
  );
}

function LessonsList({ lessons, change, connection }: Readonly<{ lessons: Poll<LessonsView>; change: Change; connection: string }>) {
  return (
    <Lifecycle
      view={lessons}
      skeleton={<ListSkeleton label="Loading lessons" rows={4} />}
      empty={<EmptyState title="No lessons yet" text={`The daily retro writes a repository's lessons once a cause recurs in its runs. ${lessons.data === null ? "" : carriedText(lessons.data)}`} />}
      connection={connection}
    >
      {(view) => <Loaded view={view} change={change} />}
    </Lifecycle>
  );
}

/**
 * Each repository's lessons, the files the instance could not read, and the line on whether briefs carry them.
 * @param props what the page shows and the sending of changes
 * @param props.view the lessons the instance answered with
 * @param props.change the edit and delete a person sends
 */
function Loaded({ view, change }: Readonly<{ view: LessonsView; change: Change }>) {
  return (
    <div className="lessons">
      <p className="lessons-carried">{carriedText(view)}</p>
      {view.unreadable.map(({ repo, error }) => <UnreadableNotice key={repo} repo={repo} error={error} />)}
      {view.repos.filter(({ lessons }) => lessons.length > 0).map(({ repo, lessons }) => <LessonsRepo key={repo} repo={repo} lessons={lessons} change={change} />)}
    </div>
  );
}

function UnreadableNotice({ repo, error }: Readonly<{ repo: string; error: string }>) {
  return <div role="alert" className="notice notice-danger">{`${repo}'s lessons cannot be read, so none is shown or briefed: ${error}`}</div>;
}

function LessonsRepo({ repo, lessons, change }: Readonly<{ repo: string; lessons: readonly Lesson[]; change: Change }>) {
  return (
    <section className="lessons-repo" aria-labelledby={`lessons-${repo}`}>
      <h2 className="lessons-repo-title" id={`lessons-${repo}`}>{repo}</h2>
      <ul className="lessons-list">
        {lessons.map((lesson) => <LessonItem key={lesson.id} repo={repo} lesson={lesson} change={change} />)}
      </ul>
    </section>
  );
}

/**
 * One lesson: its text and the runs it cites, with Edit and Delete; or, while it is edited, the text box with Save and Cancel; or, once Delete is pressed, the question.
 * @param props the lesson to draw and the sending of its changes
 * @param props.repo the repository the lesson belongs to
 * @param props.lesson the lesson to draw
 * @param props.change the edit and delete a person sends
 */
function LessonItem({ repo, lesson, change }: Readonly<{ repo: string; lesson: Lesson; change: Change }>) {
  const editing = useLessonEditing(lesson);
  return (
    <li className="lesson">
      <LessonText repo={repo} lesson={lesson} editing={editing} />
      <LessonRuns lesson={lesson} />
      <LessonActions repo={repo} lesson={lesson} change={change} editing={editing} />
      {editing.refusal === null ? null : <div role="alert" className="lesson-refused">{editing.refusal}</div>}
    </li>
  );
}

function useLessonEditing(lesson: Lesson): LessonEditing {
  const [mode, setMode] = useState<LessonMode>("read");
  const [text, setText] = useState(lesson.text);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const send = (sent: Promise<string | null>) => settle({ sent, setBusy, setRefusal, setMode });
  return { mode, setMode, text, setText, busy, refusal, setRefusal, send };
}

async function settle({ sent, setBusy, setRefusal, setMode }: Readonly<{ sent: Promise<string | null>; setBusy: (busy: boolean) => void; setRefusal: (refusal: string | null) => void; setMode: (mode: LessonMode) => void }>): Promise<void> {
  setBusy(true);
  const refused = await sent;
  setBusy(false);
  setRefusal(refused);
  if (refused === null) setMode("read");
}

function LessonText({ repo, lesson, editing }: Readonly<{ repo: string; lesson: Lesson; editing: LessonEditing }>) {
  const { mode, text, busy, setText } = editing;
  const label = `Lesson text, ${repo}`;
  if (mode === "edit") return <textarea className="lesson-input" aria-label={label} rows={3} value={text} disabled={busy} onChange={(event) => setText(event.target.value)} />;
  return <p className="lesson-text">{lesson.text}</p>;
}

function LessonRuns({ lesson }: Readonly<{ lesson: Lesson }>) {
  return (
    <p className="lesson-meta">
      <span>Confirmed {dayOf(lesson.confirmedAt)}. Runs: </span>
      {lesson.runs.map((run, index) => <LessonRunLink key={run} run={run} index={index} />)}
    </p>
  );
}

function LessonRunLink({ run, index }: Readonly<{ run: string; index: number }>) {
  return (
    <span>
      {index === 0 ? "" : ", "}
      <a className="lesson-run" href={runLink(run)} title={run}>{ticketOfRun(run)}</a>
    </span>
  );
}

function LessonActions({ repo, lesson, change, editing }: LessonActionsProps) {
  const props = { repo, lesson, change, editing };
  return (
    <div className="lesson-actions">
      {editing.mode === "read" ? <ReadActions {...props} /> : editing.mode === "edit" ? <EditActions {...props} /> : <DeleteActions {...props} />}
    </div>
  );
}

function ReadActions({ lesson, editing }: LessonActionsProps) {
  const { setMode, setText, setRefusal } = editing;
  return (
    <>
      <button type="button" className="ghost ghost-small" onClick={() => { setText(lesson.text); setRefusal(null); setMode("edit"); }}>Edit</button>
      <button type="button" className="ghost ghost-small" onClick={() => { setRefusal(null); setMode("delete"); }}>Delete</button>
    </>
  );
}

function EditActions({ repo, lesson, change, editing }: LessonActionsProps) {
  const { busy, text, send, setRefusal, setMode } = editing;
  return (
    <>
      <button type="button" className="ghost ghost-small" disabled={busy} onClick={() => void send(change.edit(repo, lesson.id, text))}>Save</button>
      <button type="button" className="ghost ghost-small" disabled={busy} onClick={() => { setRefusal(null); setMode("read"); }}>Cancel</button>
    </>
  );
}

function DeleteActions({ repo, lesson, change, editing }: LessonActionsProps) {
  const { busy, send, setMode } = editing;
  return (
    <>
      <span className="lesson-question">Delete this lesson? The next brief carries none.</span>
      <button type="button" className="ghost ghost-small" disabled={busy} onClick={() => void send(change.remove(repo, lesson.id))}>Delete lesson</button>
      <button type="button" className="ghost ghost-small" disabled={busy} onClick={() => setMode("read")}>Keep it</button>
    </>
  );
}
