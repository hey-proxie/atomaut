import type { TimelineProps } from "./Timeline.types.ts";
import type { TimelineRow } from "./run-timeline-model.types.ts";
/**
 * "Timeline": what happened to the run, newest first, each with a coloured dot, its words and when. Not drawn for a run with no event.
 * @param props what the timeline is drawn from
 * @param props.rows the events of the run, newest first
 */
export function Timeline({ rows }: TimelineProps) {
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="h-time" className="detail-section">
      <h2 id="h-time" className="detail-heading">Timeline</h2>
      <ol className="timeline">{rows.map(timelineItem)}</ol>
    </section>
  );
}

function timelineItem({ text, when, tone }: TimelineRow, index: number) {
  return (
    <li key={`${index}-${text}`} className="timeline-row">
      <span className={`timeline-dot timeline-dot-${tone}`} />
      <div className="timeline-text">
        <div>{text}</div>
        <div className="timeline-when">{when}</div>
      </div>
    </li>
  );
}
