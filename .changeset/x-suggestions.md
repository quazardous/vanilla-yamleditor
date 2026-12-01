---
'@quazardous/vanilla-yamleditor': minor
---

`x-suggestions` on a text or number field: its values are offered while typing (a native datalist), in the form and the tree; the input stays free, unlike `enum`. `examples` is still only the placeholder.

```js
channel: { type: 'string', examples: ['market.amazon'], 'x-suggestions': ['market.amazon', 'supplier.price', 'supplier.*'] }
```
