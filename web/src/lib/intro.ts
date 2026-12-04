const INTRO_KEY = 'macro-intro'

export function introPending() {
  const flag = new URLSearchParams(window.location.search).get('intro')
  if (flag === '0') return false
  if (flag === '1') return true
  try {
    return sessionStorage.getItem(INTRO_KEY) !== '1'
  } catch {
    return true
  }
}

export function introSeen() {
  if (new URLSearchParams(window.location.search).get('intro') === '1') return
  try {
    sessionStorage.setItem(INTRO_KEY, '1')
  } catch {
    /* private mode */
  }
}
