import { createNetworkError } from './networkError.js'

/**
 * Works like fetch(url, options) but reports how much of the body has been sent, which fetch cannot do.
 * onProgress receives 0-100 while sending and null once the server has everything.
 */
export function createUploadTransport(onProgress) {
  return (url, { method = 'POST', headers = {}, body, signal, credentials } = {}) => new Promise((resolve, reject) => {
    const abortError = () => new DOMException('Aborted', 'AbortError')
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const xhr = new XMLHttpRequest()
    const onAbort = () => xhr.abort()
    const settle = (finish, value) => {
      signal?.removeEventListener('abort', onAbort)
      finish(value)
    }
    xhr.open(method, url, true)
    xhr.withCredentials = credentials === 'include'
    Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value))
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total) onProgress(Math.min(100, Math.floor(event.loaded / event.total * 100)))
    }
    xhr.upload.onload = () => onProgress(null)
    xhr.onload = () => {
      onProgress(null)
      const empty = [204, 205, 304].includes(xhr.status)
      settle(resolve, new Response(empty ? null : xhr.responseText, { status: xhr.status }))
    }
    xhr.onerror = () => settle(reject, createNetworkError())
    xhr.onabort = () => settle(reject, abortError())
    signal?.addEventListener('abort', onAbort)
    onProgress(0)
    xhr.send(body)
  })
}
