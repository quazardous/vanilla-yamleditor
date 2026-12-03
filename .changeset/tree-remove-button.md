---
'@quazardous/vanilla-yamleditor': minor
---

Tree: the remove button (×) is visible at rest and sits next to its entry, right after the value (before its comment), no longer pushed to the far right and hidden until hover. A new option `removeButton: 'after' | 'before'` (editor prop, `mountTreeView` option, `setRemoveButton`) puts it before the key instead. A required entry's key says why it has no ×: new label `requiredEntry`. Its colour: `--vye-remove-fg`.
