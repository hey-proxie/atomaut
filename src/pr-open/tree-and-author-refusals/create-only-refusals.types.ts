import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { Lane } from "../../ownership/lane-ownership.types.ts";
import type { CommandRead } from "../index.types.ts";

/** Reads the login the pull request is opened as, which throws when it cannot. */
export type LoginReader = () => string;

/** The review-only lanes, or why they cannot be read. */
export type LanesRead = Unreadable | { lanes: Lane[]; };

/** The login a pull request is opened as, or the reason it could not be read. */
export type LoginOrWhy = { login: string; } | { why: string; };

/** The seams of the authorship check: the git reader, the login reader, and the review-only lanes. */
export type AuthorshipDependencies = { git?: CommandRead; login?: LoginReader; lanes?: LanesRead; };
