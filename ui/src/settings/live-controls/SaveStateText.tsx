import type { SaveStateTextProps } from "./SaveStateText.types.ts";

/**
 * The quiet word beside a control that saves as it changes: "Saved" once the instance has answered, or its refusal in its own words. Nothing before the first change.
 * @param props what the word shows
 * @param props.state the save state of the control
 */
export function SaveStateText({ state }: SaveStateTextProps) {
  const isFailed = state.kind === "failed";
  return (
    <span role="status" className={isFailed ? "save-state save-state-failed" : "save-state"}>
      {state.kind === "saved" ? "Saved" : (isFailed ? state.sentence : "")}
    </span>
  );
}
