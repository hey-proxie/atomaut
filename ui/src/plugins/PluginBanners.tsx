import { CodeWords } from "../lifecycle/CodeWords.tsx";
import { AlertIcon } from "../lifecycle/icons.tsx";
import { sentenceOf } from "../settings/settings-model.ts";
import { fileWords } from "./plugins-model.ts";
import type { Notice, SecretChecks } from "./use-changes.ts";

/**
 * The Unknown board's banner: nothing could be checked because the instance cannot be reached, and what is drawn is the last it sent. Retry reads again.
 * @param props the banner's settings
 * @param props.instance the instance that cannot be reached
 * @param props.onRetry reads the instance again when Retry is pressed
 */
export function UnknownBanner({ instance, onRetry }: Readonly<{ instance: string; onRetry: () => void }>) {
  return (
    <div role="alert" className="alert-banner">
      <AlertIcon />
      <div className="alert-banner-text">
        <strong className="alert-banner-heading">Plugin health is unknown.</strong> Can't reach {instance}, so no check has run. Settings shown are the last the instance sent.
      </div>
      <div className="alert-banner-actions"><button type="button" className="alert-button" onClick={onRetry}>Retry</button></div>
    </div>
  );
}

/**
 * What a note of the plugins read says plainly: the host file the reader refuses, so the plugins are shown as their defaults.
 * @param props the banner's settings
 * @param props.note the note's text
 */
export function HostNote({ note }: Readonly<{ note: string }>) {
  return (
    <div role="status" className="status-banner">
      <div className="status-banner-text">{note}</div>
    </div>
  );
}

/**
 * How the last change came out, in the boards' banners: applied (the backend's words, when it is in force and the file it kept), refused with the server's sentence, or the file changed since the
 * page looked. A change that was refused or whose file changed made no change, and says so.
 * @param props the banner's settings
 * @param props.notice the outcome of the last change, or null when there is none
 * @param props.busy whether a read is already under way, which disables the read-again button
 * @param props.onReadAgain reads the plugins again
 */
export function NoticeBanner({ notice, busy, onReadAgain }: Readonly<{ notice: Notice | null; busy: boolean; onReadAgain: () => void }>) {
  if (notice === null) return null;
  switch (notice.kind) {
    case "applied": return <AppliedNotice notice={notice} />;
    case "refused": return <RefusedNotice notice={notice} />;
    case "conflict": return <ConflictNotice busy={busy} onReadAgain={onReadAgain} />;
    case "failed": return <FailedNotice notice={notice} />;
  }
}

function AppliedNotice({ notice }: Readonly<{ notice: Extract<Notice, { kind: "applied" }> }>) {
  return (
    <div role="status" className="notice notice-success">
      <strong className="banner-heading banner-heading-success"><CodeWords text={sentenceOf(notice.said).replace(/\.?$/, ".")} /></strong>{" "}
      {notice.inForce.map((words) => sentenceOf(words)).join(" ")}
      {notice.backup === null ? null : <> The previous {fileWords(notice.file)} is kept as <code>{notice.backup}</code>.</>}
      {notice.checks === undefined ? null : <SecretCheckWords checks={notice.checks} />}
    </div>
  );
}

function RefusedNotice({ notice }: Readonly<{ notice: Extract<Notice, { kind: "refused" }> }>) {
  return (
    <div role="alert" className="notice notice-danger">
      <strong className="banner-heading banner-heading-danger">Nothing was changed.</strong> <CodeWords text={notice.sentence} />
    </div>
  );
}

function ConflictNotice({ busy, onReadAgain }: Readonly<{ busy: boolean; onReadAgain: () => void }>) {
  return (
    <div role="alert" className="notice notice-warn">
      <div className="notice-text">
        <strong className="banner-heading banner-heading-warn">Nothing was changed.</strong> The file changed since you looked: read it again.
      </div>
      <button type="button" className="banner-button banner-button-warn" disabled={busy} onClick={onReadAgain}>Read the plugins again</button>
    </div>
  );
}

function FailedNotice({ notice }: Readonly<{ notice: Extract<Notice, { kind: "failed" }> }>) {
  return <div role="alert" className="notice notice-danger"><CodeWords text={notice.sentence} /></div>;
}

/**
 * What a stored secret's check found, row by row, in the plugin's words; or that none ran, since only an enabled plugin is checked.
 * @param props the check's words
 * @param props.checks the plugin the check ran for and its rows, which are empty or null when none ran
 */
function SecretCheckWords({ checks }: Readonly<{ checks: SecretChecks }>) {
  if (checks.rows === null || checks.rows.length === 0) return <> No check of {checks.plugin} ran: it runs once {checks.plugin} is enabled.</>;
  return <>{checks.rows.map((row) => <span key={`${row.name}|${row.detail}`}> {checks.plugin}'s check {row.name} {row.ok ? "passes" : "fails"}: <CodeWords text={row.detail} /></span>)}</>;
}
