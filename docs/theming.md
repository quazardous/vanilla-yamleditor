[README](../README.md) · [Editor](editor.md) · [Schema](schema.md) · [Diff](diff.md) · [Scripting](scripting.md) · [Theming](theming.md) · [Linked views](linked-views.md)

# Theming

The look is set by `--vye-*` CSS variables (colours, radius, fonts, syntax tokens; `--vye-diff-*` for the diff, `--vye-deco-*` for the decorations), on `.vye` or any ancestor. `.vye-theme-dark` switches to the dark set.

The add buttons (`+ Add item`, `+ key`) take `--vye-add-fg` for their text and dashed border; by default the accent mixed with the text colour (`color-mix(in srgb, var(--vye-accent) 70%, var(--vye-fg))`), so a light accent stays readable.

The tree's remove buttons (×) take `--vye-remove-fg` at rest (default `--vye-muted`), and `--vye-error` under the pointer or the focus.
