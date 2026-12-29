// Android shows the same illustration while the local engine starts.
;(() => {
  const spread = document.getElementById('arrival')
  if (
    window.WeiwanFiles ||
    sessionStorage.getItem('weiwan.opened') ||
    (location.hash && location.hash !== '#/')
  ) {
    spread.remove()
    return
  }
  sessionStorage.setItem('weiwan.opened', '1')
  const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches
  const started = performance.now()
  spread.querySelector('img').src = quiet ? '/still.webp' : '/opening.webp'
  spread.hidden = false
  let closing = false
  let timer
  function dismiss() {
    if (closing) return
    closing = true
    clearTimeout(timer)
    watcher.disconnect()
    window.removeEventListener('keydown', dismiss)
    window.removeEventListener('pointerdown', dismiss)
    window.removeEventListener('wheel', dismiss)
    spread.classList.add('done')
    setTimeout(() => spread.remove(), quiet ? 0 : 295)
  }
  const watcher = new MutationObserver(() => {
    if (!document.querySelector('.library[aria-busy=false], #root [role=alert]')) return
    watcher.disconnect()
    clearTimeout(timer)
    timer = setTimeout(dismiss, quiet ? 0 : Math.max(0, 1410 - (performance.now() - started)))
  })
  watcher.observe(document.getElementById('root'), {
    childList: true,
    subtree: true,
    attributeFilter: ['aria-busy'],
  })
  window.addEventListener('keydown', dismiss)
  window.addEventListener('pointerdown', dismiss)
  window.addEventListener('wheel', dismiss, { passive: true })
  timer = setTimeout(dismiss, 12000)
})()
