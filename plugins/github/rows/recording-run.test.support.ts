import type { AnswerFunction, RecordedAnswer } from "./recording-run.test.support.types.ts";

export function recording(answer: RecordedAnswer) {
  const asked: string[][] = [];
  const run = (arguments_: string[]): string => {
    asked.push(arguments_);
    const given = typeof answer === "function" ? (answer as AnswerFunction)(arguments_) : answer;
    if (Error.isError(given)) throw given;
    return typeof given === "string" ? given : JSON.stringify(given);
  };
  return { run, asked };
}
