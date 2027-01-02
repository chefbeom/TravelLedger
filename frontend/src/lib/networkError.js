export const NETWORK_ERROR_MESSAGE = '서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.'
export const SECURITY_CHECK_ERROR_MESSAGE = '보안 확인을 마치지 못했습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.'

// Browsers describe a lost connection in their own English words ("Failed to fetch", "Load failed").
// It stays a TypeError, so callers that already look for a network failure keep working.
export function createNetworkError(cause) {
  const error = new TypeError(NETWORK_ERROR_MESSAGE)
  error.cause = cause
  error.isNetworkError = true
  return error
}

export async function fetchWithReadableError(url, options) {
  try {
    return await fetch(url, options)
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause
    throw createNetworkError(cause)
  }
}
