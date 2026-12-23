import { AlertIcon } from "./icons.tsx";

/**
 * The boards' error banner: a `role="alert"` in the danger colours with the backend's own sentence, verbatim, and a Retry that reads again. Dismiss is for the pages whose
 * boards have it (Tickets and Runs): it is drawn only when the page gives `onDismiss`, which is also the page's to remember. A `title` is the banner's bold first line over the sentence ("Not published." on the
 * Publish boards).
 * @param props the banner's sentence and its actions
 * @param props.refusal the backend's own sentence, shown verbatim
 * @param props.title the bold first line over the sentence, when there is one
 * @param props.onRetry runs when Retry is pressed
 * @param props.onDismiss runs when Dismiss is pressed; the button is drawn only when it is given
 */
export function ErrorState({ refusal, title, onRetry, onDismiss }: Readonly<{ refusal: string; title?: string; onRetry: () => void; onDismiss?: () => void }>) {
  return (
    <div role="alert" className="alert-banner">
      <AlertIcon />
      <AlertText refusal={refusal} title={title} />
      <AlertActions onRetry={onRetry} onDismiss={onDismiss} />
    </div>
  );
}

function AlertText({ refusal, title }: Readonly<{ refusal: string; title?: string }>) {
  return title === undefined ? (
    <div className="alert-banner-text">{refusal}</div>
  ) : (
    <div className="alert-banner-text alert-banner-stack">
      <strong className="alert-banner-heading">{title}</strong>
      <span>{refusal}</span>
    </div>
  );
}

function AlertActions({ onRetry, onDismiss }: Readonly<{ onRetry: () => void; onDismiss?: () => void }>) {
  return (
    <div className="alert-banner-actions">
      <button type="button" className="alert-button" onClick={onRetry}>
        Retry
      </button>
      {onDismiss === undefined ? null : <DismissButton onDismiss={onDismiss} />}
    </div>
  );
}

function DismissButton({ onDismiss }: Readonly<{ onDismiss: () => void }>) {
  return (
    <button type="button" className="alert-button alert-button-quiet" onClick={onDismiss}>
      Dismiss
    </button>
  );
}
