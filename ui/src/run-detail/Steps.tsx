import { StepMarkIcon } from "./icons.tsx";
import type { StepRow } from "./run-detail-model/steps.types.ts";
import type { StepsProps } from "./Steps.types.ts";
/**
 * "What it will do": the worker's own steps, the one it is on highlighted. Drawn only while the run has steps.
 * @param props the section's inputs
 * @param props.steps the worker's steps, in the order it will run them
 */
export function Steps({ steps }: StepsProps) {
  if (steps.length === 0) return null;
  return (
    <section aria-labelledby="h-steps" className="detail-section">
      <h2 id="h-steps" className="detail-heading">What it will do <span className="detail-heading-note">· from the worker's own note</span></h2>
      <ol className="steps">{steps.map(stepItem)}</ol>
    </section>
  );
}

function stepItem({ n: stepNumber, text, mark }: StepRow, index: number) {
  return (
    <li key={`${index}-${stepNumber}`} className={`step step-${mark}`}>
      <span className="step-mark"><StepMarkIcon mark={mark} /></span>
      <div className="step-text">{text}</div>
    </li>
  );
}
