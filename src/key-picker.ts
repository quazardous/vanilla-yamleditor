/**
 * The "new key" field's list: the names the schema allows, shown on focus and
 * click (a native datalist only opens after typing), filtered as one types,
 * picked with the keyboard (↑ ↓ Enter, Escape) or the mouse. The field stays
 * free: Enter with nothing chosen keeps the typed text.
 */

export interface PickerItem {
  key: string
  /** Shown beside the key, muted. */
  title?: string
}

let seq = 0

/** The items for a typed text: those starting with it first, then those containing it (case ignored). */
export function filterItems(items: PickerItem[], typed: string): PickerItem[] {
  const q = typed.trim().toLowerCase()
  if (!q) return items
  const starts = items.filter((i) => i.key.toLowerCase().startsWith(q))
  const contains = items.filter((i) => !i.key.toLowerCase().startsWith(q) && i.key.toLowerCase().includes(q))
  return [...starts, ...contains]
}

/**
 * Attach the list to an input, in `host` (positioned under the input). `pick`
 * is called with the chosen key. Register before the input's own Enter
 * handler: a chosen item's Enter goes no further.
 */
export function attachKeyPicker(input: HTMLInputElement, host: HTMLElement, items: PickerItem[], pick: (key: string) => void): void {
  const id = `vye-picker-${++seq}`
  const list = document.createElement('ul')
  list.className = 'vye-picker'
  list.id = id
  list.setAttribute('role', 'listbox')
  list.hidden = true
  host.appendChild(list)
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', id)
  input.setAttribute('aria-expanded', 'false')
  input.autocomplete = 'off'

  let shown: PickerItem[] = []
  let active = -1

  const mark = (text: string, typed: string): Node[] => {
    const q = typed.trim().toLowerCase()
    const at = q ? text.toLowerCase().indexOf(q) : -1
    if (at < 0) return [document.createTextNode(text)]
    const hit = document.createElement('span')
    hit.className = 'vye-picker-match'
    hit.textContent = text.slice(at, at + q.length)
    return [document.createTextNode(text.slice(0, at)), hit, document.createTextNode(text.slice(at + q.length))]
  }

  function setActive(next: number) {
    active = next
    list.querySelectorAll<HTMLElement>('[role="option"]').forEach((li, i) => {
      li.setAttribute('aria-selected', String(i === active))
      li.classList.toggle('vye-picker-active', i === active)
      if (i === active) li.scrollIntoView?.({ block: 'nearest' })
    })
    if (active >= 0) input.setAttribute('aria-activedescendant', `${id}-${active}`)
    else input.removeAttribute('aria-activedescendant')
  }

  function open() {
    shown = filterItems(items, input.value)
    list.replaceChildren(
      ...shown.map((item, i) => {
        const li = document.createElement('li')
        li.id = `${id}-${i}`
        li.className = 'vye-picker-item'
        li.setAttribute('role', 'option')
        li.dataset.key = item.key
        const key = document.createElement('span')
        key.className = 'vye-picker-key'
        key.append(...mark(item.key, input.value))
        li.appendChild(key)
        if (item.title && item.title !== item.key) {
          const title = document.createElement('span')
          title.className = 'vye-picker-title'
          title.textContent = item.title
          li.appendChild(title)
        }
        // Keep the focus in the input; the click picks
        li.addEventListener('mousedown', (e) => e.preventDefault())
        li.addEventListener('click', () => choose(i))
        return li
      }),
    )
    list.hidden = !shown.length
    input.setAttribute('aria-expanded', String(!list.hidden))
    setActive(-1)
  }

  function close() {
    list.hidden = true
    input.setAttribute('aria-expanded', 'false')
    setActive(-1)
  }

  function choose(i: number) {
    const item = shown[i]
    if (!item) return
    close()
    input.value = item.key
    pick(item.key)
  }

  input.addEventListener('focus', open)
  input.addEventListener('click', () => list.hidden && open())
  input.addEventListener('input', open)
  input.addEventListener('blur', close)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (list.hidden) open()
      if (!shown.length) return
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive(active < 0 ? (step > 0 ? 0 : shown.length - 1) : (active + step + shown.length) % shown.length)
    } else if (e.key === 'Enter' && !list.hidden && active >= 0) {
      e.preventDefault()
      e.stopImmediatePropagation()
      choose(active)
    } else if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') close()
  })
}
