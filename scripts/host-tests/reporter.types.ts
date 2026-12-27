/** The part of an event of `node --test` the reporter reads. */
export interface RunnerEvent {
  type: string;
  data: {
    name?: string;
    nesting?: number;
    skip?: string | boolean;
    todo?: string | boolean;
    details?: { type?: string };
  };
}
