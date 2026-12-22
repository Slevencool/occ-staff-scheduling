const PATHS: Record<string, string> = {
  calendar:
    '<rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 3v3M16 3v3"/>',
  clock: '<circle cx="12" cy="12" r="8.25"/><path d="M12 8v4.5l3 2"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.2 1.8H4.8z"/><path d="M10 19.2a2 2 0 0 0 4 0"/>',
  shield: '<path d="M12 3.5 5 6.2v5.3c0 4.1 2.8 6.8 7 8.5 4.2-1.7 7-4.4 7-8.5V6.2z"/>',
  alert:
    '<path d="M12 4.2 3.8 19h16.4z"/><path d="M12 10v4.2"/><path d="M12 16.6h.01" stroke-width="2.4"/>',
  pin: '<path d="M12 21s6.5-5.2 6.5-10.2A6.5 6.5 0 0 0 5.5 10.8C5.5 15.8 12 21 12 21z"/><circle cx="12" cy="10.8" r="2.2"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  check: '<path d="M5 12.5 9.2 17 19 7"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  send: '<path d="M4 12 20 4.5 14 20l-2.2-6.2z"/><path d="M11.8 13.8 20 4.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="2"/><path d="M5 15V6.5A1.5 1.5 0 0 1 6.5 5H14"/>',
  user: '<circle cx="12" cy="8.5" r="3.2"/><path d="M5.5 19.2c1.2-3 3.4-4.5 6.5-4.5s5.3 1.5 6.5 4.5"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.2-5.5"/><path d="M20 4.5V9h-4.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  share: '<circle cx="6.5" cy="12" r="2.2"/><circle cx="17" cy="7" r="2.2"/><circle cx="17" cy="17" r="2.2"/><path d="M8.5 11.2 14.8 8.2M8.5 12.8l6.3 3"/>',
  home: '<path d="M4 11.5 12 4.5l8 7"/><path d="M6.5 10.5V19h11v-8.5"/>',
}

export function Icon({ name, className = '' }: { name: keyof typeof PATHS | string; className?: string }) {
  return <svg className={`i ${className}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: PATHS[name] || '' }} />
}
