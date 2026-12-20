<script>
// Display-only layer behind the diary textarea that paints the linked ranges. It copies the
// textarea's computed text metrics so the highlighted glyphs sit exactly under the real ones.
// It is a render function on purpose: template whitespace would show up as characters in
// `white-space: pre-wrap` and shift every highlight.
import { defineComponent, h, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, watch } from 'vue'
import { diaryHighlightSegments } from '../../lib/calendarDiary.js'

const COPY = ['boxSizing', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch', 'fontFeatureSettings', 'fontKerning',
  'lineHeight', 'letterSpacing', 'wordSpacing', 'textIndent', 'textTransform', 'textRendering', 'tabSize', 'wordBreak', 'overflowWrap', 'whiteSpace', 'hyphens',
  'direction', 'textAlign', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle']

export default defineComponent({
  name: 'DiaryEditorMirror',
  props: {
    target: { type: Object, default: null },
    text: { type: String, default: '' },
    links: { type: Array, default: () => [] },
    activeKey: { type: String, default: null },
    pending: { type: Object, default: null },
  },
  setup(props) {
    const root = ref(null)
    let resizeObserver = null, mutationObserver = null, attached = null
    const px = value => parseFloat(value) || 0

    function syncScroll() {
      const el = root.value, target = props.target
      if (!el || !target) return
      el.scrollTop = target.scrollTop
      el.scrollLeft = target.scrollLeft
    }
    function syncBox() {
      const el = root.value, target = props.target
      if (!el || !target) return
      const computed = getComputedStyle(target)
      for (const name of COPY) el.style[name] = computed[name]
      el.style.top = `${target.offsetTop}px`
      el.style.left = `${target.offsetLeft}px`
      el.style.width = `${target.clientWidth + px(computed.borderLeftWidth) + px(computed.borderRightWidth)}px`
      el.style.height = `${target.clientHeight + px(computed.borderTopWidth) + px(computed.borderBottomWidth)}px`
      syncScroll()
    }
    function detach() {
      attached?.removeEventListener('scroll', syncScroll)
      resizeObserver?.disconnect()
      attached = null
    }
    function attach(target) {
      detach()
      if (!target) return
      attached = target
      target.addEventListener('scroll', syncScroll)
      if (typeof ResizeObserver === 'function') { resizeObserver = new ResizeObserver(syncBox); resizeObserver.observe(target) }
      syncBox()
      nextTick(syncBox)
    }
    watch(() => props.target, attach)
    onMounted(() => {
      attach(props.target)
      document.fonts?.ready?.then(syncBox)
      document.fonts?.addEventListener?.('loadingdone', syncBox)
      if (typeof MutationObserver === 'function') {
        mutationObserver = new MutationObserver(syncBox)
        mutationObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] })
      }
    })
    onUpdated(syncScroll)
    onBeforeUnmount(() => {
      detach()
      mutationObserver?.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', syncBox)
    })

    return () => {
      const children = diaryHighlightSegments(props.text, props.links, { pending: props.pending }).map(segment => {
        if (segment.pending) return h('mark', { class: 'diary-mirror__pending' }, segment.text)
        if (segment.link) return h('mark', { class: 'diary-mirror__link', 'data-key': segment.key, 'data-active': segment.key === props.activeKey ? 'true' : undefined }, segment.text)
        return segment.text
      })
      return h('div', { ref: root, class: 'diary-editor__mirror', 'aria-hidden': 'true' }, children)
    }
  },
})
</script>

<style scoped>
.diary-editor__mirror { position: absolute; top: 0; left: 0; margin: 0; overflow: hidden; pointer-events: none; user-select: none; white-space: pre-wrap; z-index: 0; }
html body .app-shell .integrated-calendar .diary-editor__mirror:not(#ic-diary-boost) {
  color: transparent !important; -webkit-text-fill-color: transparent !important; border-color: transparent !important; background: transparent !important;
}
html body .app-shell .integrated-calendar .diary-mirror__link:not(#ic-diary-boost) {
  background: var(--ic-accent-soft) !important; color: transparent !important; -webkit-text-fill-color: transparent !important;
  border-radius: .2rem !important; box-shadow: inset 0 -2px 0 var(--ic-accent);
}
html body .app-shell .integrated-calendar .diary-mirror__link[data-active]:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); }
html body .app-shell .integrated-calendar .diary-mirror__pending:not(#ic-diary-boost) {
  background: transparent !important; color: transparent !important; -webkit-text-fill-color: transparent !important;
  border-radius: .2rem !important; outline: 1px dashed var(--ic-accent);
}
</style>
