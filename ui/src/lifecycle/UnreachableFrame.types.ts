import type { ReactNode } from "react";

/** The props of the frame of the Instance unreachable board: the instance's name, the backend's sentence, and the slots around the data. */
export type UnreachableFrameProps = Readonly<{ name: string; refusal: string; explanation?: ReactNode; actions?: ReactNode; children?: ReactNode }>;

/** The props of the alert's text: the name, the sentence, and what the page keeps doing. */
export type UnreachableTextProps = Readonly<{ name: string; refusal: string; explanation?: ReactNode }>;
