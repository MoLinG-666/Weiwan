// Session storage is per window and survives a normal reload. Never forward the
// local app's launch ticket to a model endpoint, another host or a file picker.
;(() => {
  const launch = /^#open=([0-9a-f]{64})$/.exec(location.hash)
  const key = 'weiwan.launch'
  if (launch) {
    sessionStorage.setItem(key, launch[1])
    history.replaceState({}, '', '/#/')
  }
  const ticket = sessionStorage.getItem(key)
  if (!ticket) {
    location.replace('/closed')
    return
  }
  const fetchLocal = window.fetch.bind(window)
  window.fetch = (resource, init) => {
    const url = new URL(resource instanceof Request ? resource.url : resource, location.href)
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return fetchLocal(resource, init)
    const headers = new Headers(init?.headers ?? (resource instanceof Request ? resource.headers : undefined))
    headers.set('X-Weiwan-Window', ticket)
    return fetchLocal(resource, { ...init, headers, redirect: 'error' })
  }
  // Android WebView may return to the same screen after the native activity was recreated.
  const previous = sessionStorage.getItem('weiwan.lastRoute')
  if (launch && previous && /^#\/(settings|book|new)(\/|$)/.test(previous))
    history.replaceState({}, '', '/' + previous)
  window.addEventListener('hashchange', () => sessionStorage.setItem('weiwan.lastRoute', location.hash))
})()
