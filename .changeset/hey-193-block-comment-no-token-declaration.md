---
"agent-org": patch
---

A `no-token:` declaration written in a block-comment header (` * no-token: <name> -- <reason>`, `/** no-token: <name> */` or `/* no-token: <name> */`) is now read by the acceptance closure check like the `//` form (HEY-193). It exempts when it holds, is refused as a wrong declaration when the entry calls the function, and a block line that starts like a declaration but cannot be read is refused at its own line instead of being ignored. Sixteen test files that declared one were charged a `token` requirement and no longer are.
