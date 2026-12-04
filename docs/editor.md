[README](../README.md) · [Editor](editor.md) · [Schema](schema.md) · [Diff](diff.md) · [Scripting](scripting.md) · [Theming](theming.md) · [Linked views](linked-views.md)

# The editor

`createYamlEditor({ target, props })` mounts the editor in `target`: a bar (the view buttons and a status) above one of the three views, text, tree or form, on one YAML text.

```js
import { createYamlEditor } from '@quazardous/vanilla-yamleditor'
import '@quazardous/vanilla-yamleditor/styles.css'

const editor = createYamlEditor({
  target: document.getElementById('editor'),
  props: {
    content: yamlText,
    schema, // optional JSON Schema
    onChange: (text, { value, syntaxErrors, problems }) => save(text),
  },
})
```

The API follows [vanilla-jsoneditor](https://github.com/josdejong/svelte-jsoneditor): `get()`, `set(content)` (a new document, undo starts over), `update(content)` (an edit, undo keeps it), `updateProps(props)`, `getMode()`, `setMode(mode)`, `getModes()`, `canSetMode(mode)`, `status()`, `revealPath(path)`, `focus()`, `destroy()`.

## Views

- **text**: CodeMirror 6 with YAML colouring, folding, and errors at their line;
- **tree**: the document as YAML-like nested lines: `key: value`, values coloured by type and edited in place, chevrons to fold, `{n}` / `[n]` on the collections, comments on their line;
- **form**: the document as a form, with a labelled control per value (checkbox, select, number with bounds, text), the schema's titles and help.

Both the tree and the form take their controls from a JSON Schema when you give one: labelled choices, variants, read-only and deprecated fields (see [Schema](schema.md)). Their edits **keep the file as it was written**: comments, blank lines, key order, quoting and indentation. Each edit patches only the text of the value it changes, so a configuration file reviewed in git shows a one-line diff for a one-field change.

For several views of the same document at once, in elements of your own, see [Advanced: linked views](linked-views.md).

## Props

| Prop | |
|---|---|
| `content` | the YAML text |
| `mode` | the view to start in: `'text'`, `'tree'` or `'form'`; default: form with a schema, tree without (among `modes`), text (when offered) for a content that does not parse |
| `modes` | the views offered, in the order of their buttons, such as `['text', 'form']` (default all three) |
| `schema` | a JSON Schema, see below: the tree and form controls and the built-in validation |
| `validator` | `(value, parsed) => [{ path, message }]`: extra checks |
| `problems` | `[{ path, message, severity? }]` found elsewhere (a server check), shown like the others |
| `lint` | warn on valid YAML that is likely a typo (default `true`), see below |
| `readOnly` | no editing in any mode |
| `mainMenuBar` | show the bar: mode buttons and status (default `true`) |
| `modeSwitch` | show the mode buttons in the bar (default `true`; hidden anyway with a single mode) |
| `labels` | the interface texts, to translate |
| `schemaMessages` | the validation messages, to translate |
| `translate` | `(text) => text`: applied to the schema's `title` and `description`, so they can be i18n tokens |
| `onChange` | `(text, status)` after each edit by the user |
| `onChangeMode` | `(mode)` |
| `onError` | `(error)`: a refused edit, such as renaming a key to one that exists |
| `secretMask` | what a secret field shows when it holds a value: `'full'` (default, `••••••••`), `'api'` (`foo-••••••••`), `'none'`, a function, or masks by path; see [Schema](schema.md) |
| `canReveal`, `revealSecret`, `revealTimeout`, `onReveal` | secret fields: may the user see a value in place, how to fetch it, for how long, and a log hook; see [Schema](schema.md) |
| `suggest` | `(source, { path, prefix, document }) => Promise<values>`: values computed by your app for the `x-suggest` fields; see [Schema](schema.md#suggestions) |
| `completion` | the text view completes keys and values from the schema (default `true` with a schema); see below |
| `decorations` | `[{ path, icon?, text?, severity?, tooltip?, onClick? }]`: your marks on entries, in every view; see below |
| `removeButton` | the tree: where the remove button (×) sits, `'after'` the value (default) or `'before'` the key; see below |

Besides syntax errors, the editor warns (`severity: 'warning'`, in `status().problems`, never blocking) on valid YAML that was hardly meant: `port :: 8080` is the key `port :`, since a `:` only ends a key before a space or the end of the line; a quoted key with spaces around it. The messages are in `labels` (`colonKey`, `spacedKey`).

**Completion in the text view.** With a schema, the text view offers at the cursor what the schema allows. **Ctrl+Space** opens the list anywhere; it also opens by itself while typing a key, and after `key: `. **Enter** or **Tab** inserts the selected option, **Escape** closes the list.

- At a key's place: the properties the object does not have yet (above and below the cursor), the `required` ones first, with their `title` and `description`, then the names of `propertyNames.enum` it does not have yet (see [Schema](schema.md)). A key whose value is an object opens an indented line; a list, an indented `- `; a scalar, `key: ` and its values right away.
- At a value's place (after `key: `, or a `- ` item of scalars): the `enum` (with its `x-enumLabels`), the `const` of a `oneOf`, `true` / `false` for a boolean, then the suggestions (`x-suggestions`, else `examples`, then your `suggest` source for an `x-suggest` field, asked again as one types). Values are written as YAML (quoted when needed).
- In a list item with a discriminator (`type: legacy_fusion`), the keys of the variant it names; `$ref`, `allOf`, `if` / `then` are followed as in the form.
- The path at the cursor is read from the text itself (indentation, `- ` items), so it works while the text does not parse; the variants are picked from the text without the line being typed, else from the last valid text.
- Nothing is offered without a schema, where the schema says nothing (free keys without `propertyNames`), in a comment, in a block scalar (`|`, `>`) or a flow collection (`[…]`, `{…}`). `completion: false` turns it off.

**The line being typed.** A key not finished yet (`ca`, on its own line) does not parse. While you type on the line that broke a text that parsed, its syntax error is held: no marker, no underline, no count in the bar, the completion list instead. It shows when the cursor leaves the line, or after 2 seconds without typing. `status()` and `onChange` stay exact meanwhile (the text does not parse), so a host that draws its own message from them should wait too, or leave it to the editor.

**Decorations.** Mark entries with your own icons, such as a change waiting for review: after the key in the tree and the form, in the gutter on the key's line in the text view (where it follows the key as the text changes: its line comes from the path).

```js
editor.updateProps({
  decorations: [
    { path: ['api', 'password'], icon: 'pi pi-github', severity: 'info', tooltip: 'PR open (1)', onClick: (path) => openPr(path) },
  ],
})
```

- `icon`: a CSS class (an icon font, such as PrimeIcons), or `(decoration) => HTMLElement`; without one, `text` (default `●`).
- `severity`: `'info'` (default), `'warn'`, `'danger'`, `'success'`, `'secondary'`: the class `vye-deco-<severity>`, coloured by `--vye-deco-<severity>`.
- `tooltip`: its `title`. `onClick(path)`: makes it a button; the click goes no further (no folding, no cursor move).
- A new list replaces the last. They never touch the text, the undo history or `onChange`. A path that is not in the document is skipped; a sequence index is a number (`['list', 1]`); the root (`[]`) is not an entry. While the text does not parse, the text view keeps the last ones.

**Removing an entry.** In the tree, each entry that can go has a × next to it, visible at rest: right after its value (or its `{n}` / `[n]`), before its `# comment`, or before its key with `removeButton: 'before'` (`updateProps` moves it). In the tab order it follows the value: `Tab` then `Enter` removes the entry. The form keeps it at the end of the line. A required entry (`required` in the schema) has none; its key's tooltip says why (`labels.requiredEntry`, *Required: cannot be removed*). Its colour: `--vye-remove-fg` (see [Theming](theming.md)).

**While the text does not parse**, the view never changes by itself. The tree and the form keep showing the last valid state, read only and dimmed, under a banner: *The text does not parse (1 syntax error): its last valid state, read only. Line 3: …* and a **Go to the error** button, which shows the text with the cursor on it (even when `modes` does not offer the text view: it is the only way to fix it; once the text parses, the editor goes back to an offered view). Switching to the tree or the form with a broken text is permitted, in that same state. A content that does not parse from the start opens in the text view when it is offered (there is no valid state to show yet); otherwise the tree or form shows the banner alone. The texts: `labels.unparsable(n)`, `labels.syntaxErrorAt(line, message)`, `labels.goToError`, and `labels.syntaxBlocked` as the tooltip of the tree and form buttons.

**Your own buttons.** With `modeSwitch: false` (or `mainMenuBar: false` for no bar at all), drive the views from the host: `getModes()` lists the ones offered, `canSetMode(mode)` says whether one can be shown now (refused: a mode not offered), `setMode(mode)` shows it, `onChangeMode` tells when it changed, and `onChange` gives the syntax errors with each edit.

```js
const editor = createYamlEditor({ target, props: { content, schema, modes: ['form', 'text'], modeSwitch: false } })
formButton.onclick = () => editor.setMode('form')
textButton.onclick = () => editor.setMode('text')
```
