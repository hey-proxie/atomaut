import type { Lesson } from "../../../src/ticket-mode/retro/lessons-store.ts";
import type { LessonsView } from "../../../src/ticket-mode/retro/lessons-route.types.ts";
import type { Poll } from "../api/use-poll.types.ts";

/** A person's edit or delete of a lesson, sent to the instance: null once it is taken, or the instance's refusal sentence. */
export type LessonChange = Readonly<{ edit: (repository: string, id: string, text: string) => Promise<string | null>; remove: (repository: string, id: string) => Promise<string | null> }>;

/** The instance's answer to an edit or a delete: ok, or the sentence it refused with. */
export type LessonAnswer = Readonly<{ ok: true } | { ok: false; refusal: string }>;

/** Whether a lesson's text is read, edited, or asked about before its deletion. */
export type LessonMode = "read" | "edit" | "delete";

/** The state of one lesson's editing: its mode, the text box, whether a change is out, the refusal, and the sending of a change. */
export type LessonEditing = Readonly<{
  mode: LessonMode;
  setMode: (mode: LessonMode) => void;
  text: string;
  setText: (text: string) => void;
  isBusy: boolean;
  refusal: string | null;
  setRefusal: (refusal: string | null) => void;
  send: (sent: Promise<string | null>) => Promise<void>;
}>;

/** The props of the buttons that act on one lesson. */
export type LessonActionsProps = Readonly<{ repo: string; lesson: Lesson; change: LessonChange; editing: LessonEditing }>;

/** The props of the page heading. */
export type LessonsHeaderProps = Readonly<{ lessons: Poll<LessonsView> }>;

/** What the lessons list is given: the poll, the changes, and the connection it reads from. */
export type LessonsListProps = Readonly<{ lessons: Poll<LessonsView>; change: LessonChange; connection: string }>;

/** The props of the loaded lessons. */
export type LoadedProps = Readonly<{ view: LessonsView; change: LessonChange }>;

/** The props of the notice for a file the instance cannot read. */
export type UnreadableNoticeProps = Readonly<{ repo: string; error: string }>;

/** The props of one repository's lessons. */
export type LessonsRepositoryProps = Readonly<{ repo: string; lessons: readonly Lesson[]; change: LessonChange }>;

/** The props of one lesson. */
export type LessonItemProps = Readonly<{ repo: string; lesson: Lesson; change: LessonChange }>;

/** The arguments of settling a sent change. */
export type SettleArguments = Readonly<{ sent: Promise<string | null>; setBusy: (isBusy: boolean) => void; setRefusal: (refusal: string | null) => void; setMode: (mode: LessonMode) => void }>;

/** The props of the lesson's text, or of its text box while it is edited. */
export type LessonTextProps = Readonly<{ repo: string; lesson: Lesson; editing: LessonEditing }>;

/** The props of the line that says when the lesson was confirmed and which runs cite it. */
export type LessonRunsProps = Readonly<{ lesson: Lesson }>;

/** The props of one run link. */
export type LessonRunLinkProps = Readonly<{ run: string; index: number }>;
