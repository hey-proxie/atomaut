/** What each kind of text looks like where a scan stands: a sticky pattern as a reader of the index after its match. */
import type { Reader } from "../blank-comments.types.ts";

export const endOfWord = readerOf(/[#$\p{ID_Continue}\u{200C}\u{200D}]+/uy);

export const endOfLine = readerOf(/[^\n\r\u{2028}\u{2029}]*/uy);

/** An attribute's value in a JSX tag: it may span lines and has no escapes. One with no closing quote takes the rest of the text, and so leaves its tag unclosed. */
export const endOfAttributeString = readerOf(/"[^"]*"?|'[^']*'?/y);

/** The text between the tags and braces of a JSX element. TypeScript refuses a `>` or a `}` there (TS1382, TS1381), so neither is read. */
export const endOfJsxText = readerOf(/[^<{}>]*/y);

/** A tag's `<` or `</`, up to the name it gives. */
export const endOfTagStart = readerOf(/<\/?\s*/y);

/** The name a JSX tag gives. A fragment's gives none. */
export const endOfTagName = readerOf(/[$\p{ID_Continue}.:-]*/uy);

/** A `<` that opens a JSX element or fragment, not the second of `<<`, nor the `<T,`, `<T =` or `<T extends U` of a generic arrow function, which TypeScript reads as one in a `.tsx` file. */
export const endOfElementOpener = readerOf(/(?<!<)<(?!\s*(?:const\s+)?[$\p{ID_Continue}]+(?:\s*[,=]|\s+extends(?![$\p{ID_Continue}-])(?!\s*[=>/])))(?=\s*[$_\p{ID_Start}>])/uy);

/** A quoted string; one with no closing quote ends at its line. */
export const endOfString = readerOf(/"[^"\\\n\r]*(?:\\(?:\r\n|[\s\S])[^"\\\n\r]*)*"?|'[^'\\\n\r]*(?:\\(?:\r\n|[\s\S])[^'\\\n\r]*)*'?/y);

/** The text of a template literal, up to its closing backtick or its next `${`. */
export const endOfTemplateText = readerOf(/[^`\\$]*(?:(?:\\[\s\S]|\$(?!\{))[^`\\$]*)*/y);

export const endOfRegexLiteral = readerOf(/\/(?:\\.|\[(?:\\.|[^\]\\\n\r])*\]|[^\\/[\n\r])+\/[a-z]*/y);

/** A reader of the sticky `pattern`: the index after its match at `at` in `text`, or `at` itself where it does not match there. */
function readerOf(pattern: RegExp): Reader {
  const sticky = new RegExp(pattern);
  return (text, at) => {
    sticky.lastIndex = at;
    return sticky.test(text) ? sticky.lastIndex : at;
  };
}
