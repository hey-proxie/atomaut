import { CommandLine } from "../CopyButton.tsx";
import { Dot } from "../StatusDot.tsx";
import type { CheckProps } from "./Check.types.ts";

/**
 * One check of a plugin: what was checked, what it found in words, and the fix to run with a Copy button each.
 * @param props the check's props
 * @param props.row the check to draw
 */
export function Check({ row }: CheckProps) {
  return (
    <div className="plugin-check">
      <span className="plugin-check-dot"><Dot tone={row.tone} /></span>
      <div className="plugin-check-text">
        <div className="plugin-check-name">{row.name}</div>
        <div className={`tone-text-${row.tone}`}>{row.detail}</div>
        {row.fixes.map((fix) => <div key={fix} className="plugin-check-fix"><CommandLine label="Fix:" text={fix} what="fix" /></div>)}
      </div>
    </div>
  );
}
