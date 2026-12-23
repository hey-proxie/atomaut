`pnpm install --frozen-lockfile` succeeds under pnpm 12, which refuses an undeclared build script, and onnxruntime-node loads without its script.

Acceptance:
```bash
set -euo pipefail
grep -A1 '^allowBuilds:' pnpm-workspace.yaml | grep -q 'onnxruntime-node: false'
rm -rf node_modules
npx -y pnpm@12.29.0 install --frozen-lockfile
node -e 'if (typeof require("onnxruntime-node").InferenceSession.create !== "function") process.exit(1)'
node src/layout-check.ts
```
