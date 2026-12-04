---
'@quazardous/vanilla-yamleditor': minor
---

Tree and form: the new key field's suggestions (the properties still absent, `propertyNames.enum`) are the editor's own list instead of a native datalist, which Chrome only opened after typing. It opens on focus or click, filters as one types (names starting with the text, then those containing it, the match underlined), shows each name's label (`x-enumLabels`) beside it, and is driven with ↑ ↓ Enter Escape or the mouse. Enter with nothing chosen still adds the typed text.
