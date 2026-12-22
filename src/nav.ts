import { useEffect, useState } from 'react'

export function usePath(): string {
  const [path, setPath] = useState(() => location.pathname + location.search)
  useEffect(() => {
    const on = () => setPath(location.pathname + location.search)
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])
  return path
}

export function navigate(to: string) {
  if (location.pathname + location.search === to) return
  history.pushState({}, '', to)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
