The MCP `doctor` tool's concise answer counts and lists every WARN row. A warning row is `ok: true, warning: true`, and `verdictOf` read `ok` first, so it dropped them all.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/mcp/doctor-tool.test.ts
```

Mutation: in `verdictOf`, return null for `line.ok` before reading `warning`, and the two cases with `ok: true` warnings fail.

Consumer-declaration: none -- no host file key or contract changes.
