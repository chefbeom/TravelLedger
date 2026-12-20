// Offsets are JavaScript UTF-16 offsets, matching textarea.selectionStart/End.
// Editing inside a link removes that link rather than silently changing its meaning.
export function adjustDiaryLinks(before, after, links, edit = null) {
  if (before === after) return links
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = before.length, newEnd = after.length
  while (end > start && newEnd > start && before[end - 1] === after[newEnd - 1]) { end--; newEnd-- }
  if (edit && Number.isInteger(edit.start) && Number.isInteger(edit.end)) {
    let a = edit.start, b = edit.end
    if (a === b && edit.type === 'deleteContentBackward' && a > 0) { a--; if (a > 0 && /[\uDC00-\uDFFF]/.test(before[a]) && /[\uD800-\uDBFF]/.test(before[a - 1])) a-- }
    if (a === b && edit.type === 'deleteContentForward' && b < before.length) { b++; if (b < before.length && /[\uD800-\uDBFF]/.test(before[b - 1]) && /[\uDC00-\uDFFF]/.test(before[b])) b++ }
    const n = after.length - (before.length - b)
    if (a >= 0 && b >= a && n >= a && before.slice(0, a) === after.slice(0, a) && before.slice(b) === after.slice(n)) { start = a; end = b; newEnd = n }
  }
  const delta = newEnd - end
  return links.flatMap(link => {
    if (link.end <= start) return [link]
    if (link.start >= end) return [{ ...link, start: link.start + delta, end: link.end + delta }]
    return []
  })
}

export function diarySegments(text, links) {
  const out = []; let offset = 0
  for (const link of [...links].sort((a, b) => a.start - b.start)) {
    if (!Number.isInteger(link.start) || !Number.isInteger(link.end) || link.start < offset || link.end <= link.start || link.end > text.length) continue
    if (link.start > offset) out.push({ text: text.slice(offset, link.start) })
    out.push({ text: text.slice(link.start, link.end), link })
    offset = link.end
  }
  if (offset < text.length) out.push({ text: text.slice(offset) })
  return out
}

export function diaryDraftPrefix(userId, date) { return `calen:diary-draft:${encodeURIComponent(String(userId))}:${date}:` }
