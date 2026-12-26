/** The work a capture runs, whose result it returns. */
export type CaptureBody<T> = () => T;

/** What `console.log` printed while a body ran, with the body's result. */
export interface CapturedOutput<T> {
  value: T;
  out: string[];
}

/** What `console.error` printed while a body ran, with the body's result. */
export interface CapturedErrors<T> {
  value: T;
  errors: string[];
}
