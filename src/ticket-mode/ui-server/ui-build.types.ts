/** What a request path is answered with: the file to send, or nothing. `relative` is the file's path in the build, with `/`, which its headers are chosen by. */
export type Located = Readonly<{ file: string; relative: string }> | null;

/** The request's path parts that {@link firstServedFile} looks for in the build: the real root, the target, the path and the path in the build. */
export type ServedFileParts = Readonly<{ realRoot: string; target: string; asked: string; inBuild: string }>;
