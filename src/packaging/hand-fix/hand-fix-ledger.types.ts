/** The fields a test gives a pull request when it builds a change by hand; every field is optional. */
export interface ChangeInput { number?: number; author?: string; actors?: (string | null)[];
  body?: string; at?: string; title?: string }
