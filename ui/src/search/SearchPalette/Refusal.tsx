import type { RefusalProps } from "./Refusal.types.ts";

/**
 * What the tracker answered when it could not search, with Retry; or why a ticket could not be opened.
 * @param props the refusal's props
 * @param props.title the bold words that open the refusal
 * @param props.sentence what went wrong
 * @param props.onRetry runs the search again, when a Retry is offered
 */
export function Refusal({ title, sentence, onRetry }: RefusalProps) {
  return (
    <div role="alert" className="search-refusal">
      <div className="search-refusal-text"><strong>{title}</strong> {sentence}</div>
      {onRetry === undefined ? null : <button type="button" className="search-retry" onClick={onRetry}>Retry</button>}
    </div>
  );
}
