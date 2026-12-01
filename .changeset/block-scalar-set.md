---
'@quazardous/vanilla-yamleditor': patch
---

Fix: replacing a block scalar (`key: |`) with a one-line value now keeps the line break after it; the next key was joined to the same line (`key: xb: 1`), which broke the YAML.
