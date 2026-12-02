---
'@quazardous/vanilla-yamleditor': minor
---

Completion in the text view, from the schema: Ctrl+Space (and while typing a key, after `key: `) offers the keys the object does not have yet (the required first, with title and help; a list item follows the variant its discriminator names) and the values a field allows (enum with its labels, the consts of a oneOf, booleans, `x-suggestions` else `examples`, then the `suggest` source). Enter or Tab inserts, with the lines a key needs. On by default with a schema; `completion: false` turns it off. Adds `@codemirror/autocomplete` to the dependencies.
