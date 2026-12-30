/** A comment the scan found: the index it starts at and the index after it ends, both in the text. */
export type Comment = [start: number, end: number];

/** Where the next token starts, and the last token that was not space or a comment. */
export type Step = Readonly<{ end: number; previous: string }>;

/**
 * The elements open somewhere in a JSX element, the innermost first, each with the index of its `<`. `clean` says no `(` was open in the attempt when its tag was read: only then does an attempt
 * that starts at its `<`, with no `(` open, read what follows as this one did.
 */
export type Open = Readonly<{ name: string; outer: Open | null; at: number; clean: boolean }>;

/**
 * THE SCAN IS ONE LOOP OVER A STACK OF FRAMES, NEVER A RECURSION (A11-690): a `${` or a `<a>{` 20,000 deep costs memory, not stack, and used to throw a RangeError at 3,000 to 5,000. Where a reader
 * once called another, the loop pushes a frame; where it returned, the frame is popped and its end index goes to the frame beneath. A frame that is not on top waits for what it pushed.
 * - `code`: code read token by token, from the start of the text, from a `${` or from the `{` of a JSX element. It ends below `lowestDepth` braces, or at the end of the text.
 *   With `types` set it reads the type arguments of a tag instead: no element in it, and it ends where every `<` it opened is closed.
 * - `template`: a template literal, up to its closing backtick; each `${…}` in it is a `code` frame.
 * - `element`: a JSX element, from its `<` until nothing is open. If it fails, what it recorded is undone and its own `<` is its result.
 * - `tag`: one opening, closing or self-closing tag of an element.
 */
export type CodeFrame = {
  readonly kind: "code";
  readonly jsx: boolean;
  readonly types: boolean;
  readonly lowestDepth: number;
  depth: number;
  open: number;
  started: boolean;
  end: number;
  previous: string;
  /** What this frame waits for from the frame above: a template, or an element read where an expression may start (its `<` is `waitingAt`). */
  waitingFor: "template" | "element" | null;
  waitingAt: number;
};

export type TemplateFrame = { readonly kind: "template"; readonly jsx: boolean; end: number };

export type ElementFrame = { readonly kind: "element"; readonly at: number; readonly commentsMark: number; readonly savedParentheses: boolean[]; open: Open | null; end: number };

export type TagFrame = { readonly kind: "tag"; readonly at: number; end: number; previous: string; waitingFor: "braces" | "types" | "value" | null };

export type Frame = CodeFrame | TemplateFrame | ElementFrame | TagFrame;

/** The options of `blankComments`: whether the text is a JSX file's. */
export type BlankCommentsOptions = Readonly<{ jsx?: boolean }>;

/** Whether the text being blanked is a JSX file's. */
export type JsxSetting = { jsx: boolean };

/** What one code frame starts from: the index it reads at, whether it is JSX, the depth it ends below, and whether it reads type arguments. */
export type CodeFrameInput = { from: number; jsx: boolean; lowestDepth: number; types?: boolean };

/** A source and the comments in it, in order: the expected output is the source with those, and nothing else, turned to spaces. */
export type Case = readonly [name: string, source: string, comments: readonly string[]];

/** The state of `blankNext`: the text with the comments so far turned to spaces, and the index the next one is searched from. */
export type BlankNextState = { out: string; from: number };

/** A function that turns the comments of a text to spaces. */
export type TextBlanker = (text: string) => string;

/** A reader: the index after what its pattern matches at `at` in `text`. */
export type Reader = (text: string, at: number) => number;
