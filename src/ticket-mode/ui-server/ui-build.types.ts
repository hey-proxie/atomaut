/** The file a request path is answered with. `relative` is the file's path in the build, with `/`, which its headers are chosen by. */
export type Located = Readonly<{ file: string; relative: string }>;

/** The request's path parts that {@link firstServedFile} looks for in the build: the real root, the target, the path and the path in the build. */
export type ServedFileParts = Readonly<{ realRoot: string; target: string; asked: string; inBuild: string }>;
