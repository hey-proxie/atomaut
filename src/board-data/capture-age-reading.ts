/**
 * The age a real-page gate capture printed, read from the gate's own output, and the spread computed from its timestamps when the gate states none of its own.
 */

/**
 * The capture age a real-page gate printed, read from its own output rather than retyped, because a second
 * computation of the same spread is the fact-stated-twice defect.
 *
 * The gate states its spread only when it is wide enough to warn, so when that line is absent this falls back
 * to the timestamps the gate always prints, and the page says which of the two it is. Without the fallback a
 * narrowed spread would vanish from the page and read as a withdrawn figure.
 *
 * @param gateOutput the gate's verbatim output, or undefined when it has none
 * @returns the gate's own spread sentence, or null when it printed none (not a real-page
 *   result, or an older recording taken before the gate stated its spread)
 */
export function realPageCaptureAge(gateOutput: string | undefined): string | null {
  if (!gateOutput) return null;
  const spread = gateOutput.match(/\*{0,3}\s*\d+\s*hour\(s\)\s*between the oldest and newest[^\n]*/i);
  if (spread) return spread[0].replace(/^\*+\s*/, "").trim();
  return computedCaptureSpread(gateOutput);
}

/** The spread computed from the per-role capture ranges the gate always prints, or null if it printed none.
 *
 * @param gateOutput the gate's verbatim output
 */
function computedCaptureSpread(gateOutput: string | undefined) {
  const stamps = String(gateOutput).matchAll(/(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/g).map((m) => Date.parse(m[1])).toArray();
  const usable = stamps.filter((t) => Number.isFinite(t));
  if (usable.length < 2) return null;
  const ms = Math.max(...usable) - Math.min(...usable);
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.round((ms % 3_600_000) / 60_000);
  return `${hours} hour(s) ${minutes} minute(s) between the oldest and newest capture, computed from the `
    + "timestamps the gate printed — it states a spread itself only when wide enough to warn about";
}
