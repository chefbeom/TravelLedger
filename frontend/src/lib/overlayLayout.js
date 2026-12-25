// 떠 있는 도우미(금액 표시 컨트롤, 펫)에게 화면 배치가 바뀌었음을 알린다.
export const OVERLAY_LAYOUT_EVENT = 'calen-overlay-layout-change'

export function notifyOverlayLayout() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(OVERLAY_LAYOUT_EVENT))
}
