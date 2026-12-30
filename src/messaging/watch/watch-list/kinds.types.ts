/** How one kind of thing is watched: its placeholder, its label and link, and the states after which nothing can change. */
export type WatchableKind = {
  id: RegExp; placeholder: (id: string) => string; label: (id: string) => string; terminal: readonly string[];
  link: ((repository: string, id: string) => string) | null;
};

/** A thing that is watched, by its kind and its id. */
export type WatchThing = { kind: string; id: string; };

/** A thing that is watched, with the message ref it is watched under. */
export type WatchThingRef = WatchThing & { ref: string };
