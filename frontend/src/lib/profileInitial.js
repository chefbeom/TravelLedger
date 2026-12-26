const graphemes = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null

// First visible character of the first usable name; whole emoji and decomposed Hangul stay in one piece.
export function profileInitial(...names) {
  for (const name of names) {
    const text = String(name ?? '').normalize('NFC').replace(/^[\s\p{Cc}\p{Default_Ignorable_Code_Point}]+/u, '')
    if (!text) continue
    const first = graphemes ? graphemes.segment(text)[Symbol.iterator]().next().value.segment : Array.from(text)[0]
    return first.toUpperCase()
  }
  return '?'
}
