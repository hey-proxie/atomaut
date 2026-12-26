import type { EventsDeclaration } from "./index.types.ts";

/** Whether a host's declared events make a template that ships only for them wanted. */
export type HostOptionalPredicate = (events: Readonly<EventsDeclaration> | undefined) => boolean;
