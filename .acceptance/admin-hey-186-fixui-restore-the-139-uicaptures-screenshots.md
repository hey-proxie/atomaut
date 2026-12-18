Restores the 139 `ui/captures/**/*.png` files that hey-proxie/atomaut#2462 rewrote by mistake to their content at its first parent, and changes nothing else.

Acceptance:
```bash
C=fcdc799f23b52270d82a7e2061a5a67b6cd017a8
test -z "$(git diff --name-only $C^1 -- ui/captures)"
test "$(git diff --name-only origin/main...HEAD | grep -vc -e '^ui/captures/' -e '^\.acceptance/')" = 0
```
