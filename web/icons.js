// UI icons as inline SVG strings (no icon fonts, nothing loaded from elsewhere). 24-unit grid, drawn with currentColor.
// ic('name') gives a decorative icon (aria-hidden); the button or label around it carries the words.
const P = {
  pause: '<rect x="6.5" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  city: '<path d="M3 21h18M5 21V9.5l5-3V21M10 21V4l9 3.5V21"/><path d="M13 10h3M13 13.5h3M13 17h3"/>',
  behind: '<circle cx="13" cy="4.5" r="2"/><path d="M9.5 21l2.2-6.5L14.5 17v4M8 12.5l2.8-4 3.4.6 2 3.3M11.7 9.2l-1 5.3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  paper: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h10A1.5 1.5 0 0 1 17 5.5V19a2 2 0 0 0 2 2H6a2 2 0 0 1-2-2z"/><path d="M17 9h2.5a.5.5 0 0 1 .5.5V19a2 2 0 0 1-2 2M7.5 8h6M7.5 11.5h6M7.5 15h4"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15.5 4.8a3.2 3.2 0 0 1 0 6.4M18 14.4c1.8.8 3 2.9 3 5.6"/>',
  look: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="10" r="2.6"/><path d="M7.8 17c.9-2 2.4-3 4.2-3s3.3 1 4.2 3"/>',
  you: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 21c0-4.1 3.4-7.5 7.5-7.5s7.5 3.4 7.5 7.5"/>',
  hand: '<path d="M12 3l1.7 5.1L19 10l-5.3 1.9L12 17l-1.7-5.1L5 10l5.3-1.9z"/><path d="M18.5 15l.8 2.1 2.2.9-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.9z"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M14.5 4v16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  star: '<path d="M12 3.6l2.6 5.2 5.8.9-4.2 4.1 1 5.7L12 16.8l-5.2 2.7 1-5.7-4.2-4.1 5.8-.9z"/>',
  starf: '<path fill="currentColor" d="M12 3.6l2.6 5.2 5.8.9-4.2 4.1 1 5.7L12 16.8l-5.2 2.7 1-5.7-4.2-4.1 5.8-.9z"/>',
  more: '<circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  down: '<path d="M6.5 9.5l5.5 5.5 5.5-5.5"/>',
  right: '<path d="M9.5 6l6 6-6 6"/>',
  ride: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  book: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3"/>',
  give: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>',
  take: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12h8"/>',
  good: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-5 4v-4.2A1.5 1.5 0 0 1 4 14.5z"/><path d="M9 10l2 2 4-4"/>',
  bad: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-5 4v-4.2A1.5 1.5 0 0 1 4 14.5z"/><path d="M9.5 7.5l5 5M14.5 7.5l-5 5"/>',
  fire: '<path d="M12 3c.6 3.6 5 5.4 5 10.2A5 5 0 0 1 7 13.2c0-2.3 1.3-3.6 2-5 .8 1.4 1.8 2 1.8 2S10.3 6.3 12 3z"/>',
  boom: '<path d="M3.5 17l6-6 4 4L20.5 8"/><path d="M15 8h5.5v5.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  share: '<path d="M12 3v12M7.5 7.5L12 3l4.5 4.5M5 13v5.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V13"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8"/>',
  reset: '<path d="M4 4v5.5h5.5"/><path d="M4.6 9.5A8 8 0 1 1 4 13"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
  out: '<path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14M10 16.5L5.5 12 10 7.5M5.5 12H15"/>',
  pin: '<path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  flag: '<path d="M5.5 21V4M5.5 4.5h11l-2 4 2 4h-11"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5v1.5A3.5 3.5 0 0 0 8 11M16 6h3.5v1.5A3.5 3.5 0 0 1 16 11M12 13v4M8.5 20.5h7M9.5 17h5v3.5h-5z"/>',
  play: '<path d="M7.5 5v14l11-7z" fill="currentColor" stroke="none"/>',
  bolt: '<path d="M13 3L5 13.5h6L10.5 21 19 10h-6z"/>',
  home: '<path d="M4 11l8-6.5 8 6.5M6 9.5V20h12V9.5"/>',
  building: '<path d="M5 21V5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5V21M3 21h18M9 8h2M13 8h2M9 12h2M13 12h2M10 21v-4h4v4"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  wallsup: '<path d="M3.5 20.5h17M5 20.5V9l7-5 7 5v11.5"/><path d="M9.5 20.5v-6h5v6"/>',
  wallscut: '<path d="M3.5 20.5h17M5 20.5V9l7-5"/><path d="M19 20.5v-3.5M12 20.5v-3.5" /><path d="M15.5 9.5l3.5 2.5v3" stroke-dasharray="1.6 2"/>',
  wallsdown: '<path d="M3.5 20.5h17M5 20.5v-3h14v3"/><path d="M12 4l7 5M12 4L5 9" stroke-dasharray="1.6 2"/><circle cx="9" cy="14" r="1.3"/><circle cx="15" cy="14" r="1.3"/>',
  wave: '<path d="M7 11.5V6.8a1.4 1.4 0 0 1 2.8 0V11M9.8 10.5V5.4a1.4 1.4 0 0 1 2.8 0v5.1M12.6 10.5V6.2a1.4 1.4 0 0 1 2.8 0v5.3M15.4 11.5V9a1.4 1.4 0 0 1 2.8 0v4.5a6.5 6.5 0 0 1-6.5 6.5h-.6a6 6 0 0 1-4.7-2.3L4 14.2a1.4 1.4 0 0 1 2.1-1.8L7 13.4"/>',
};

/** A decorative inline icon. `cls` adds classes (e.g. "sm"). */
export function ic(name, cls = '') {
  const d = P[name] ?? P.more;
  return `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
}
export const ICON_NAMES = Object.keys(P);
