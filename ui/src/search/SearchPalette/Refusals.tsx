import type { PaletteStateProps } from "../SearchPalette.types.ts";
import { Refusal } from "./Refusal.tsx";

/**
 * The refusals of opening a ticket, and of a search the tracker could not finish (with Retry).
 * @param props the palette's props
 * @param props.state everything the palette's parts read
 */
export function Refusals({ state }: PaletteStateProps) {
  return (
    <>
      {state.openers.refusal === null ? null : <Refusal title="Not opened." sentence={state.openers.refusal} />}
      {state.results.asking && state.results.search.refusal !== null ? <Refusal title="Search did not finish." sentence={state.results.search.refusal} onRetry={state.results.retry} /> : null}
    </>
  );
}
