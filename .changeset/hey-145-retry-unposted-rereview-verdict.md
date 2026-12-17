---
"agent-org": patch
---

A re-review that ends without posting its verdict is now retried (HEY-145). The board posts the verdict file the re-reviewer wrote, else prompts it once, then starts one fresh re-review, then retries every fifteen minutes, as it already does for a first review. A blocked pull request no longer stays blocked with nothing on the board saying why. A verdict the door refused is still recorded as a stand-off.
