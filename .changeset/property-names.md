---
'@quazardous/vanilla-yamleditor': minor
---

`propertyNames` in the schema (`enum`, `const`, `pattern`, `minLength`, `maxLength`): a key it does not allow is a schema error on that key (new message `schemaMessages.propertyName`). Its `enum` names the keys of a table: offered when adding a key, by the text view's completion and by the tree and form's new key field (a datalist), with `additionalProperties` as their value's schema. New helper `namedKeys`.

The text view holds the syntax error of the line being typed when that line broke a text that parsed: no marker, underline nor count in the bar until the cursor leaves the line or 2 s pass without typing. `status()` and `onChange` stay exact. New text view option `onHold` and method `holdsErrors()`.
