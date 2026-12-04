/**
 * The text mode: CodeMirror 6 with YAML colouring, folding and line markers.
 */
import { Compartment, EditorState, Prec, Transaction, RangeSet, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, GutterMarker, WidgetType, drawSelection, gutter, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { yaml } from '@codemirror/lang-yaml'
import { classHighlighter } from '@lezer/highlight'
import { acceptCompletion, autocompletion, type CompletionSource } from '@codemirror/autocomplete'
import { decorationElement, type YamlDecoration } from './decorations'

export interface TextMarker {
  from: number
  to: number
  message: string
  severity: 'error' | 'warning'
}

/**
 * A secret's value in the text. `hidden`: the value the host gave, drawn as
 * its mask (the text itself never reaches the page); otherwise a value typed
 * here, shown and marked as a secret.
 */
export interface TextSecret {
  from: number
  to: number
  hidden: boolean
  /** What a hidden value shows after the lock; null: the lock alone. */
  mask: string | null
  title: string
  /** Where it is in the document: what `reveal` asks for. */
  path: (string | number)[]
}

/** The host's way to see a secret's current value, from the gutter. */
export interface TextReveal {
  fetch: (path: (string | number)[]) => Promise<string>
  timeout: number
  onReveal?: (path: (string | number)[]) => void
  /** The value as YAML text, to put in place of the secret's. */
  write: (value: string) => string
  /** The marker's tooltip, when it can reveal, when it is shown, when the host refused. */
  label: string
  hideLabel: string
  failedLabel: string
}

class SecretMarker extends GutterMarker {
  constructor(
    readonly icon: string,
    readonly title: string,
    readonly state: string,
    readonly key: string,
  ) {
    super()
  }

  eq(other: SecretMarker): boolean {
    return other.icon === this.icon && other.title === this.title && other.state === this.state && other.key === this.key
  }

  toDOM(): Node {
    const span = document.createElement('span')
    span.className = `vye-secret-marker vye-secret-marker-${this.state}`
    span.dataset.role = 'secret-marker'
    span.dataset.state = this.state
    span.dataset.secret = this.key
    span.title = this.title
    span.textContent = this.icon
    return span
  }
}

const setMarkers = StateEffect.define<RangeSet<GutterMarker>>()
const markerField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    let next = tr.docChanged ? value.map(tr.changes) : value
    for (const effect of tr.effects) if (effect.is(setMarkers)) next = effect.value
    return next
  },
})

/** The host's decorations on a line: from, the key's start. */
export interface TextDecoration {
  from: number
  decorations: YamlDecoration[]
}

class DecorationMarker extends GutterMarker {
  constructor(readonly decorations: YamlDecoration[]) {
    super()
  }

  eq(other: DecorationMarker): boolean {
    return other.decorations.length === this.decorations.length && other.decorations.every((d, i) => d === this.decorations[i])
  }

  toDOM(): Node {
    const box = document.createElement('span')
    box.className = 'vye-decos'
    for (const decoration of this.decorations) box.appendChild(decorationElement(decoration))
    return box
  }
}

const setDecorationMarkers = StateEffect.define<RangeSet<GutterMarker>>()
export const decorationField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    let next = tr.docChanged ? value.map(tr.changes) : value
    for (const effect of tr.effects) if (effect.is(setDecorationMarkers)) next = effect.value
    return next
  },
})

class SecretWidget extends WidgetType {
  constructor(
    readonly mask: string | null,
    readonly title: string,
  ) {
    super()
  }

  eq(other: SecretWidget): boolean {
    return other.mask === this.mask && other.title === this.title
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'vye-secret-mask'
    span.dataset.role = 'secret-mask'
    span.title = this.title
    span.textContent = this.mask ? `🔒 ${this.mask}` : '🔒'
    return span
  }

  ignoreEvent(): boolean {
    return false
  }
}

interface SecretDecorations {
  hidden: DecorationSet
  typed: DecorationSet
}

const setSecrets = StateEffect.define<SecretDecorations>()

const secretField = StateField.define<SecretDecorations>({
  create: () => ({ hidden: Decoration.none, typed: Decoration.none }),
  update(value, tr) {
    let next = tr.docChanged ? { hidden: value.hidden.map(tr.changes), typed: value.typed.map(tr.changes) } : value
    for (const effect of tr.effects) if (effect.is(setSecrets)) next = effect.value
    return next
  },
  provide: (field) => [
    EditorView.decorations.from(field, (v) => v.hidden),
    EditorView.decorations.from(field, (v) => v.typed),
    // The cursor steps over a hidden value: it is replaced as a whole
    EditorView.atomicRanges.of((view) => view.state.field(field).hidden),
  ],
})

/** A click on a hidden secret selects it, so typing replaces it. */
const secretClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    const mask = (event.target as HTMLElement | null)?.closest?.('[data-role="secret-mask"]')
    if (!mask) return false
    const pos = view.posAtDOM(mask)
    let range: { from: number; to: number } | null = null
    view.state.field(secretField).hidden.between(pos, pos, (from, to) => {
      range = { from, to }
      return false
    })
    if (!range) return false
    const { from, to } = range
    view.dispatch({ selection: { anchor: from, head: to } })
    view.focus()
    event.preventDefault()
    return true
  },
})

export interface TextModeOptions {
  parent: HTMLElement
  text: string
  readOnly: boolean
  onChange: (text: string) => void
  /** The cursor moved (after onChange when the text changed too). */
  onSelection?: () => void
}

/** The smallest change turning a into b: the common start and end stay. */
export function minimalChange(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null
  let start = 0
  const max = Math.min(a.length, b.length)
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--
    endB--
  }
  return { from: start, to: endA, insert: b.slice(start, endB) }
}

export class TextMode {
  readonly view: EditorView
  private readonly readOnly = new Compartment()
  private readonly completion = new Compartment()
  private completionSource: CompletionSource | null = null
  private silent = false
  private secrets: TextSecret[] = []
  private revealOption: TextReveal | null = null
  /** The secret revealed in the text (by path key), with its text before and the value written; and the one the host refused. */
  private revealed: string | null = null
  private revealedText: { original: string; shown: string } | null = null
  private failed: string | null = null
  private revealTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly options: TextModeOptions) {
    this.view = new EditorView({ parent: options.parent, state: this.createState(options.text, options.readOnly) })
  }

  private createState(text: string, readOnly: boolean): EditorState {
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      foldGutter(),
      lintGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      indentUnit.of('  '),
      yaml(),
      syntaxHighlighting(classHighlighter),
      keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
      EditorView.lineWrapping,
      this.readOnly.of(readOnlyExtension(readOnly)),
      this.completion.of(completionExtension(this.completionSource)),
      secretField,
      secretClick,
      markerField,
      gutter({
        class: 'vye-secret-gutter',
        markers: (view) => view.state.field(markerField),
        domEventHandlers: {
          mousedown: (_view, _line, event) => {
            const marker = (event.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-role="secret-marker"]')
            if (!marker?.dataset.secret) return false
            void this.toggleReveal(marker.dataset.secret)
            event.preventDefault()
            return true
          },
        },
      }),
      decorationField,
      gutter({ class: 'vye-deco-gutter', markers: (view) => view.state.field(decorationField) }),
      Prec.high(keymap.of([{ key: 'Escape', run: () => this.hideRevealed() }])),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !this.silent) this.options.onChange(update.state.doc.toString())
        if (update.selectionSet) this.options.onSelection?.()
      }),
    ]
    return EditorState.create({ doc: text, extensions })
  }

  /** The cursor's line number (1-based). */
  cursorLine(): number {
    const { state } = this.view
    return state.doc.lineAt(state.selection.main.head).number
  }

  getText(): string {
    return this.view.state.doc.toString()
  }

  /** Replace the text. `resetHistory`: a new document, undo starts over. */
  setText(text: string, resetHistory = false): void {
    this.silent = true
    try {
      if (resetHistory) {
        const readOnly = this.view.state.readOnly
        this.view.setState(this.createState(text, readOnly))
        return
      }
      const change = minimalChange(this.getText(), text)
      // The host's text (an echo, a reload): not the user's edit, so Undo does not undo it
      if (change) this.view.dispatch({ changes: change, annotations: Transaction.addToHistory.of(false) })
    } finally {
      this.silent = false
    }
  }

  setMarkers(markers: TextMarker[]): void {
    const length = this.view.state.doc.length
    const diagnostics: Diagnostic[] = markers.map((m) => {
      const from = Math.min(Math.max(m.from, 0), length)
      return { from, to: Math.min(Math.max(m.to, from), length), message: m.message, severity: m.severity }
    })
    this.view.dispatch(setDiagnostics(this.view.state, diagnostics))
  }

  /** How the gutter reveals a secret; null: it does not. */
  setReveal(reveal: TextReveal | null): void {
    if (reveal === this.revealOption) return
    this.revealOption = reveal
    this.failed = null
    if (!reveal) this.hideRevealed()
    this.drawMarkers()
  }

  /** The marker on each secret's line: 🔒, 👁 when the host can reveal a value it gave. */
  private drawMarkers(): void {
    const doc = this.view.state.doc
    const builder = new RangeSetBuilder<GutterMarker>()
    const seen = new Set<number>()
    for (const s of [...this.secrets].sort((a, b) => a.from - b.from)) {
      if (s.from > doc.length) continue
      const line = doc.lineAt(s.from).from
      if (seen.has(line)) continue
      seen.add(line)
      const key = JSON.stringify(s.path)
      const reveal = s.hidden || this.revealed === key ? this.revealOption : null
      let marker: SecretMarker
      if (!reveal) marker = new SecretMarker('🔒', s.title, 'locked', key)
      else if (this.revealed === key) marker = new SecretMarker('👁', reveal.hideLabel, 'revealed', key)
      else if (this.failed === key) marker = new SecretMarker('👁', `${s.title}\n${reveal.failedLabel}`, 'failed', key)
      else marker = new SecretMarker('👁', `${s.title}\n${reveal.label}`, 'revealable', key)
      builder.add(line, line, marker)
    }
    this.view.dispatch({ effects: setMarkers.of(builder.finish()) })
  }

  /**
   * The gutter's 👁: ask the host for the value and write it in place of the
   * secret's text, editable like the rest (it enters the document). Hidden
   * again (👁, Escape, the timeout) while unchanged, the text before comes
   * back; edited, it stays: a new value.
   */
  async toggleReveal(key: string): Promise<void> {
    const secret = this.secrets.find((s) => JSON.stringify(s.path) === key)
    const reveal = this.revealOption
    if (this.revealed === key) return void this.hideRevealed()
    if (!secret || !secret.hidden || !reveal) return
    this.hideRevealed()
    let value: string
    try {
      value = await reveal.fetch(secret.path)
    } catch {
      this.failed = key
      return this.drawMarkers()
    }
    // The text moved meanwhile: the secret is no longer there
    const now = this.secrets.find((s) => JSON.stringify(s.path) === key && s.hidden)
    if (!now || this.revealOption !== reveal) return
    this.failed = null
    reveal.onReveal?.(secret.path)
    const original = this.view.state.sliceDoc(now.from, now.to)
    const shown = reveal.write(value)
    this.revealed = key
    this.revealedText = { original, shown }
    // The host's text may hold the value already (it masks nothing itself): nothing to write then
    if (shown !== original) this.view.dispatch({ changes: { from: now.from, to: now.to, insert: shown }, annotations: Transaction.addToHistory.of(false) })
    this.revealTimer = setTimeout(() => this.hideRevealed(), reveal.timeout)
    // Unmask it (and its marker), whether the text changed or not
    this.setSecrets(this.secrets)
  }

  /** Hide the revealed value: the text before comes back if it was not edited. False when none was shown (Escape goes on). */
  private hideRevealed(): boolean {
    if (this.revealTimer) clearTimeout(this.revealTimer)
    this.revealTimer = undefined
    if (this.revealed === null) return false
    const key = this.revealed
    const text = this.revealedText
    this.revealed = null
    this.revealedText = null
    const secret = this.secrets.find((s) => JSON.stringify(s.path) === key)
    if (secret && text && this.view.state.sliceDoc(secret.from, secret.to) === text.shown)
      if (text.original !== text.shown) this.view.dispatch({ changes: { from: secret.from, to: secret.to, insert: text.original }, annotations: Transaction.addToHistory.of(false) })
    // Masked again (the text may not have changed)
    this.setSecrets(this.secrets)
    return true
  }

  /** Mark the secrets' values: hide the host's, flag the typed ones. */
  setSecrets(secrets: TextSecret[]): void {
    this.secrets = secrets
    // The revealed value was edited (a new value), or a new text came: it stays, no longer revealed
    if (this.revealed !== null) {
      const now = secrets.find((s) => JSON.stringify(s.path) === this.revealed)
      if (!now || this.view.state.sliceDoc(now.from, now.to) !== this.revealedText?.shown) {
        this.revealed = null
        this.revealedText = null
        if (this.revealTimer) clearTimeout(this.revealTimer), (this.revealTimer = undefined)
      }
    }
    const length = this.view.state.doc.length
    const hidden = new RangeSetBuilder<Decoration>()
    const typed = new RangeSetBuilder<Decoration>()
    for (const s of [...secrets].sort((a, b) => a.from - b.from)) {
      const from = Math.min(Math.max(s.from, 0), length)
      const to = Math.min(Math.max(s.to, from), length)
      if (to <= from) continue
      // A revealed secret is not covered, even when its text is the host's
      if (s.hidden && JSON.stringify(s.path) !== this.revealed) hidden.add(from, to, Decoration.replace({ widget: new SecretWidget(s.mask, s.title) }))
      else typed.add(from, to, Decoration.mark({ class: 'vye-secret-value', attributes: { title: s.title } }))
    }
    this.view.dispatch({ effects: setSecrets.of({ hidden: hidden.finish(), typed: typed.finish() }) })
    this.drawMarkers()
  }

  /** The host's decorations, in the gutter of their line; several on a line side by side. */
  setDecorations(decorations: TextDecoration[]): void {
    const doc = this.view.state.doc
    const byLine = new Map<number, YamlDecoration[]>()
    for (const d of decorations) {
      if (d.from < 0 || d.from > doc.length) continue
      const line = doc.lineAt(d.from).from
      byLine.set(line, [...(byLine.get(line) ?? []), ...d.decorations])
    }
    const builder = new RangeSetBuilder<GutterMarker>()
    for (const line of [...byLine.keys()].sort((a, b) => a - b)) builder.add(line, line, new DecorationMarker(byLine.get(line)!))
    const next = builder.finish()
    // Unchanged (an edit elsewhere): no dispatch
    if (RangeSet.eq([this.view.state.field(decorationField)], [next])) return
    this.view.dispatch({ effects: setDecorationMarkers.of(next) })
  }

  /** Completion at the cursor (Ctrl+Space, and while typing); null: none. */
  setCompletion(source: CompletionSource | null): void {
    if (source === this.completionSource) return
    this.completionSource = source
    this.view.dispatch({ effects: this.completion.reconfigure(completionExtension(source)) })
  }

  setReadOnly(readOnly: boolean): void {
    this.view.dispatch({ effects: this.readOnly.reconfigure(readOnlyExtension(readOnly)) })
  }

  /** Put the cursor at an offset and bring it into view. */
  reveal(pos: number): void {
    const at = Math.min(pos, this.view.state.doc.length)
    this.view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
    this.view.focus()
  }

  focus(): void {
    this.view.focus()
  }

  destroy(): void {
    if (this.revealTimer) clearTimeout(this.revealTimer)
    this.view.destroy()
  }
}

function completionExtension(source: CompletionSource | null): Extension {
  if (!source) return []
  // Tab takes the selected option too (Enter does already); without a list open it indents as before
  return [autocompletion({ override: [source], icons: false }), Prec.highest(keymap.of([{ key: 'Tab', run: acceptCompletion }]))]
}

function readOnlyExtension(readOnly: boolean): Extension {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]
}
