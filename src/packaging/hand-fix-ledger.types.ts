/** The fields a test gives a pull request when it builds a change by hand; every field is optional. */
export interface ChangeInput { number?: number | null; author?: string | null; actors?: (string | null)[];
  body?: string | null; at?: string; title?: string }
