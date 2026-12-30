/** The labels read again just before the label write: the refusal, or the labels the write is computed from. */
export type FreshLabels = { refusal: string; } | { refusal: null; labels: string[]; };
