import { formatDayHeading } from './integratedCalendarView.js'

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

// ---- Presentation helpers (display only; nothing here changes what is saved) ----

export const DIARY_MAX_LENGTH = 16000
export const DIARY_MAX_LINKS = 100

export function diaryTitle(date, todayIso) { return `${formatDayHeading(date, todayIso)} · 일기` }

// The server sends a KST wall-clock string, so it is sliced rather than parsed as a Date.
export function formatDiarySavedAt(updatedAt, todayIso) {
  const match = typeof updatedAt === 'string' ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(updatedAt) : null
  if (!match) return ''
  const [, year, month, day, hour, minute] = match
  const clock = `${hour}:${minute}`
  if (todayIso && `${year}-${month}-${day}` === todayIso) return clock
  const monthDay = `${Number(month)}월 ${Number(day)}일 ${clock}`
  return todayIso && todayIso.slice(0, 4) === year ? monthDay : `${year}년 ${monthDay}`
}

export function formatClockTime(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function diaryStatusLabel(state, { savedAt = '', isNew = false, online = true } = {}) {
  switch (state) {
    case 'loading': return '불러오는 중…'
    case 'idle': return isNew ? '자동 저장' : savedAt ? `마지막 저장 ${savedAt}` : '저장됨'
    case 'pending': return '저장 대기…'
    case 'saving': return '저장 중…'
    case 'saved': return savedAt ? `저장됨 ${savedAt}` : '저장됨'
    case 'failed': return online ? '저장 실패 · 이 기기에 임시 보관' : '오프라인 · 이 기기에 임시 보관'
    case 'conflict': return '버전 충돌 · 확인 필요'
    case 'recovered': return '초안 복구됨 · 확인 필요'
    case 'reloaded': return '서버 내용으로 되돌림'
    default: return ''
  }
}

export function shouldAnnounceDiaryStatus(next, previousAnnounced) {
  if (['failed', 'conflict', 'recovered', 'reloaded'].includes(next)) return true
  return next === 'saved' && ['failed', 'conflict', 'recovered'].includes(previousAnnounced)
}

export function diaryInitialMode({ loaded, version, text, restored = false }) {
  return loaded && version != null && typeof text === 'string' && text.trim() !== '' && !restored ? 'read' : 'edit'
}

const KIND_META = {
  LEDGER_ENTRY: { kindLabel: '가계부', icon: 'ledger' },
  TRAVEL_RECORD: { kindLabel: '여행', icon: 'travel' },
  PLACE_VISIT: { kindLabel: '위치', icon: 'places' },
  DIARY_PIN: { kindLabel: '핀', icon: 'places' },
}
export function diaryKindMeta(kind) { return KIND_META[kind] || { kindLabel: '기록', icon: 'events' } }

export function diaryLinkOptions(daySources, { hideAmounts = false } = {}) {
  const src = daySources || {}
  const clock = value => typeof value === 'string' ? value.slice(0, 5) : ''
  const make = (kind, id, fields) => ({ kind, id, key: `${kind}:${id}`, ...KIND_META[kind], ...fields })
  const options = [
    ...(src.ledger || []).map(x => make('LEDGER_ENTRY', x.id, {
      title: x.title || '가계부 거래',
      meta: [clock(x.entryTime), x.paymentMethodName].filter(Boolean).join(' · '),
      amountText: hideAmounts ? '금액 숨김' : x.amount == null ? '' : `${new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(Number(x.amount))}원`,
    })),
    ...(src['travel-records'] || []).map(x => make('TRAVEL_RECORD', x.id, { title: x.title || '여행 기록', meta: x.planName || '', amountText: '' })),
    ...(src.places || []).filter(x => x.sourceKind === 'VISIT').map(x => make('PLACE_VISIT', x.id, {
      title: [x.placeName, x.title].filter(Boolean).join(' · ') || '위치 기록', meta: clock(x.time), amountText: '',
    })),
  ].filter(x => x.id != null)
  return { options, sourcesReady: ['ledger', 'travel-records', 'places'].every(key => Array.isArray(src[key])) }
}

// Returns null when the link may be added, 'invalid' when it should be ignored silently,
// otherwise the user-facing message.
export function validateDiaryLink(text, links, range, option) {
  if (!option || !range || range.end > text.length) return 'invalid'
  const splitsSurrogate = index => index > 0 && index < text.length && /[\uD800-\uDBFF]/.test(text[index - 1]) && /[\uDC00-\uDFFF]/.test(text[index])
  if (splitsSurrogate(range.start) || splitsSurrogate(range.end)) return '이모지 등 문자를 나누지 않도록 전체 문자를 선택해 주세요.'
  if (links.length >= DIARY_MAX_LINKS || links.some(link => link.kind === option.kind && String(link.id) === String(option.id))) return '같은 기록은 한 번만 연결할 수 있으며 최대 100개까지 연결할 수 있습니다.'
  if (links.some(link => range.start < link.end && range.end > link.start)) return '이미 연결된 텍스트와 겹칠 수 없습니다.'
  return null
}

export function diaryHighlightSegments(text, links, { pending = null } = {}) {
  const out = []
  let offset = 0, linkIndex = 0
  const base = diarySegments(text, links).map(segment => {
    const start = offset
    offset += segment.text.length
    return { ...segment, start, end: offset }
  })
  const valid = pending && Number.isInteger(pending.start) && Number.isInteger(pending.end) && pending.start < pending.end && pending.end <= text.length
    && !base.some(segment => segment.link && pending.start < segment.end && pending.end > segment.start)
  for (const segment of base) {
    if (segment.link) { out.push({ text: segment.text, link: segment.link, linkIndex: linkIndex++, key: `${segment.link.kind}:${segment.link.id}` }); continue }
    if (valid && pending.start >= segment.start && pending.end <= segment.end) {
      const a = pending.start - segment.start, b = pending.end - segment.start
      if (a > 0) out.push({ text: segment.text.slice(0, a) })
      out.push({ text: segment.text.slice(a, b), pending: true })
      if (b < segment.text.length) out.push({ text: segment.text.slice(b) })
    } else out.push({ text: segment.text })
  }
  if (text === '' || text.endsWith('\n')) out.push({ text: '\u200b' })
  return out
}

export function diaryExcerpt(text, max = 140) {
  const chars = Array.from(String(text ?? '').replace(/\s+/g, ' ').trim())
  return chars.length > max ? `${chars.slice(0, max).join('').trimEnd()}…` : chars.join('')
}
