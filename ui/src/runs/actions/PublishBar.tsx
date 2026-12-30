import { publishLabel } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/publish-state.ts";
import { SELECTION_NOTE } from "./publish-model.ts";
import type { PublishBarProps } from "./PublishBar.types.ts";

/**
 * The board's bar for the runs ticked for Publish: how many, what Publish does, Clear, and "Publish selected (N)". It is drawn only while at least one run is ticked, and Publish waits while the post is
 * out or the instance cannot be reached.
 * @param props what the bar shows and does
 * @param props.count how many runs are ticked
 * @param props.busy whether the post is out
 * @param props.disabled whether Publish waits because the instance cannot be reached
 * @param props.onClear clears the ticks
 * @param props.onPublish posts the ticked runs
 */
export function PublishBar({ count, busy, disabled, onClear, onPublish }: PublishBarProps) {
  return (
    <div role="region" aria-label="Selected runs" className="publish-bar">
      <span className="publish-bar-count">{count} selected</span>
      <span className="publish-bar-note">{SELECTION_NOTE}</span>
      <div className="publish-bar-spacer" />
      <button type="button" className="ghost publish-bar-clear" onClick={onClear}>Clear</button>
      <button type="button" className="publish-bar-publish" disabled={busy || disabled} onClick={onPublish}>{publishLabel(count)}</button>
    </div>
  );
}
