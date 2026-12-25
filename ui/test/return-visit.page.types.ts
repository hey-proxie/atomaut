/** The frames a page has drawn with a skeleton showing, counted from its first, and the errors it has logged. */
export type Seen = Readonly<{ skeletonFrames: () => Promise<number>; errors: string[] }>;

/** The page global that a skeleton draw keeps: how many frames it has drawn. */
export type SkeletonGlobal = Readonly<{ skeletonFrames: Readonly<{ frames: number }> }>;
