/** module: the `codeHost` provider block, and the old `github` and `gh` keys that stand for its settings */
import { isObject, providerOf } from "../provider-naming.ts";
import type { CodeHostInputs } from "../providers.types.ts";
import { choose, defaultNamed, found, ownOf, plain, reportOf, sourceOf } from "../setting-reads.ts";
import type { BlockReport } from "../setting-reads.types.ts";

/**
 * The code host block. A `github` that is not an object is refused by the strict host reader, which reads the whole file, and not here: ticket settings ignore it.
 * @param options the inputs of the read
 * @param options.block the `codeHost` block, as the file holds it
 * @param options.root the host file's root, where `github` and `gh` are read
 * @param options.read the old keys read so far, which this read adds to
 * @param options.catalog the registry the plugins are named in
 */
export function codeHostOf({ block, root, read, catalog }: CodeHostInputs): BlockReport {
  const provider = providerOf("codeHost", block, catalog) ?? defaultNamed("codeHost");
  const own = (name: string) => ownOf(block, "codeHost", name);
  const github = isObject(root.github) ? root.github : {};
  const settings = {
    identity: choose({ own: own("identity"), alias: found(github.identity, "github.identity"), newAt: "tickets.providers.codeHost.identity" }, read),
    gh: choose({ own: ownOf(block, "codeHost", "gh"), alias: found(root.gh, "gh"), newAt: "tickets.providers.codeHost.gh" }, read),
    stack: plain(own("stack"), "tickets.providers.codeHost.stack"),
  };
  return reportOf(provider, settings, sourceOf(block, read));
}
