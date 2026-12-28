import { CodeWords } from "../lifecycle/CodeWords.tsx";
import { AlertIcon } from "../lifecycle/icons.tsx";
import type { FailedOutcome, NotesProps, OutcomeActions, OutcomeBannerProps, ReadRefusalsProps, RefusedOutcome, SavedOutcome, SuccessBannerProps } from "./Banners.types.ts";
import { CONFLICT_SENTENCE, refusedHeading, sentenceOf } from "./settings-model.ts";

/**
 * The files the readers refused when the page read them, each with the reader's own sentence, in the boards' alert.
 * @param props what the alert lists
 * @param props.refusals the files refused, each with its message
 */
export function ReadRefusals({ refusals }: ReadRefusalsProps) {
  if (refusals.length === 0) return null;
  return (
    <div role="alert" className="alert-banner">
      <AlertIcon />
      <div className="alert-banner-text">
        {refusals.map(({ file, message }) => <p key={file} className="banner-line">{file}: {message}</p>)}
      </div>
    </div>
  );
}

/**
 * What the page says plainly, not as an error: such as that the machine declares no project.
 * @param props what the notes are drawn from
 * @param props.notes the sentences to say, one line each
 */
export function Notes({ notes }: NotesProps) {
  return (
    <>
      {notes.map((note) => (
        <div key={note} role="status" className="status-banner">
          <div className="status-banner-text">{note}</div>
        </div>
      ))}
    </>
  );
}

/**
 * What the last save, restore or review came to, in the boards' banners: saved, refused by the readers, the file changed, or a restore the instance refused.
 * @param props what the banner shows
 * @param props.outcome the outcome of the last change, or null when there is none
 * @param props.actions the buttons the banner offers and whether they are busy
 */
export function OutcomeBanner({ outcome, actions }: OutcomeBannerProps) {
  if (outcome === null) return null;
  switch (outcome.kind) {
    case "saved": { return savedOutcomeBanner(outcome, actions);
    }
    case "restored": { return <SavedBanner>{outcome.text}</SavedBanner>;
    }
    case "refused": { return refusedOutcomeBanner(outcome);
    }
    case "conflict": { return conflictOutcomeBanner(actions);
    }
    case "failed": { return failedOutcomeBanner(outcome);
    }
  }
}

function savedOutcomeBanner(outcome: SavedOutcome, actions: OutcomeActions) {
  return (
    <SavedBanner action={<button type="button" className="banner-button banner-button-success" disabled={actions.busy} onClick={actions.onRestore}>Restore previous</button>}>
      <strong className="banner-heading banner-heading-success">Saved to {outcome.file}.</strong> The previous file is kept as <code>{outcome.backup}</code>. {outcome.inForce.join(" ")}
      {outcome.note === null ? null : ` ${outcome.note}`}
    </SavedBanner>
  );
}

function refusedOutcomeBanner(outcome: RefusedOutcome) {
  return (
    <div role="alert" className="alert-banner alert-banner-column">
      <strong className="alert-banner-heading">{refusedHeading(outcome.file)}</strong>
      <span><CodeWords text={outcome.sentence} /></span>
    </div>
  );
}

function conflictOutcomeBanner(actions: OutcomeActions) {
  return (
    <div role="alert" className="status-banner">
      <div className="status-banner-text">
        <strong className="banner-heading banner-heading-warn">Not saved.</strong> {sentenceOf(CONFLICT_SENTENCE)}. Your edits are still here.
      </div>
      <button type="button" className="banner-button banner-button-warn" disabled={actions.busy} onClick={actions.onReadAgain}>Read the file again</button>
    </div>
  );
}

function failedOutcomeBanner(outcome: FailedOutcome) {
  return (
    <div role="alert" className="alert-banner alert-banner-column">
      <span><CodeWords text={outcome.sentence} /></span>
    </div>
  );
}

function SavedBanner({ children, action }: SuccessBannerProps) {
  return (
    <div role="status" className="success-banner">
      <div className="success-banner-text">{children}</div>
      {action}
    </div>
  );
}
