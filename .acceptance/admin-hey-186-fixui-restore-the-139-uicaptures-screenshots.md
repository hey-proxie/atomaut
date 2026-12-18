Restores the 139 `ui/captures/**/*.png` files that hey-proxie/atomaut#2462 rewrote by mistake to their content at its first parent, and changes nothing else.

Acceptance:
```bash
git diff --exit-code --stat fcdc799f23b52270d82a7e2061a5a67b6cd017a8^1 -- ui/captures
```
