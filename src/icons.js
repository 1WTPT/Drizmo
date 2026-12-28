'use strict';
const paths = {
  spray:
    '<rect x="5" y="9" width="12" height="13" rx="1.4"/><path d="M6 9c0-2 1.6-3 3-3h4c1.4 0 3 1 3 3M9 6V2h4v4M5 12h12"/><path d="M16 4h.12M19 2h.1M19 6h.1M22 4h.1" stroke-width="2"/>',
  squeeze:
    '<g transform="rotate(35 12 12)"><path d="M9 6V3c0-1.2 6-1.2 6 0v3M8 6h8v3H8zM9 9c0 1-2 1-2 3v8a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-8c0-2-2-2-2-3M7 13h10"/></g><path d="M20 10c-.2.9-1.6 2.2-1.6 3.1a1.6 1.6 0 1 0 3.2 0c0-.9-1.4-2.2-1.6-3.1Z" stroke="none" fill="currentColor"/>',
  marker: 'M5 13 15.7 2.3c.6-.6 1.4-.6 2 0l4 4c.6.6.6 1.4 0 2L11 19l-6-6Zm2-2 6 6m-7-3-3 3v4l5-1 2-2M2 22h10',
  brush:
    'M9 14C10 11 18 2 21 2c2.7 0-4.8 11-10 13.5M14.5 12l-3-3M10.7 15.2c1.4 3.6-2.3 7.4-8.7 5.5 3.7-1.5 1.2-5.9 5-6.9 1.2-.3 2.9 0 3.7 1.4Z',
  pen: '<path d="m3 21 4-13 8-2 4 4-2 8-14 3zm0 0 7-7m4-9 3-3 5 5-3 3"/><circle cx="11.7" cy="12.4" r="2.2"/>',
  fill: '<path d="M3.3 12.2 11.5 4l8 8-8.2 8.2a2 2 0 0 1-2.8 0L3.3 15a2 2 0 0 1 0-2.8ZM5.2 2.4l7.6 7.5M3.5 12h15.3"/><path d="M19.8 14.2c-.4 1.5-2.6 3.4-2.6 5a2.6 2.6 0 0 0 5.2 0c0-1.6-2.2-3.5-2.6-5Z" fill="currentColor" stroke="none"/>',
  eraser:
    'M3 13.5 13 3.4a2 2 0 0 1 2.9 0l5 5a2 2 0 0 1 0 2.8L11 21H8l-5-4.8a2 2 0 0 1 0-2.7Zm4.3-4.2 7.6 7.6M10 21h12',
  picker:
    'M15 5.9l3.1-3.1a2.3 2.3 0 1 1 3.2 3.3l-3.1 3.1 1.7 1.7-2.1 2.1L11 6.3l2.2-2.2L15 5.9Zm-2.9 1.8-8 8c-1.6 1.6.2 3.3-2 5.5l.7.7c2.2-2.2 4-.4 5.5-2l8-8',
  hand: 'M7 13V5.3a1.7 1.7 0 0 1 3.4 0v5.4-7.2a1.7 1.7 0 1 1 3.4 0v7.2-6a1.7 1.7 0 1 1 3.4 0v6.7-3.6a1.7 1.7 0 1 1 3.4 0v6.7c0 4.3-2.8 7.5-7.3 7.5H12c-3 0-4.5-1.7-6-4l-3.2-5.2c-1.5-2.7 1.1-4 2.6-2.1L7 13Z',
  straight: '<circle cx="4" cy="20" r="2"/><path d="M5.5 18.5L18.5 5.5"/><circle cx="20" cy="4" r="2"/>',
  clock: '<path d="M3.4 10a9 9 0 1 1 2 8M3 5v5h5m4-3v5l3 2"/>',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  up: 'm6 15 6-6 6 6',
  saved: 'M7 18H6a4.5 4.5 0 0 1-1.2-8.85A7 7 0 0 1 18.4 8a5.3 5.3 0 0 1 .6 10h-1M8.5 14l2.3 2.5 5-5.3',
  undo: 'M4 10h10.5a6 6 0 0 1 6 6v2M9 5l-5 5 5 5',
  redo: 'M20 10H9.5a6 6 0 0 0-6 6v2M15 5l5 5-5 5',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  fit: 'M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M7 8h10v8H7z',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9a2.8 2.8 0 0 1 5.6 0c0 2.2-2.8 2.3-2.8 4.4M12 17h.01" stroke-width="2"/>',
  full: 'M3 9V4a1 1 0 0 1 1-1h5m6 0h5a1 1 0 0 1 1 1v5M3 15v5a1 1 0 0 0 1 1h5m6 0h5a1 1 0 0 0 1-1v-5',
  exit: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
  download: 'M12 3v12m-4.7-4.6L12 15l4.7-4.6M4 15v4a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-4',
  layers: 'm12 2 10 5-10 5L2 7l10-5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  tune: 'M3 6h4m4 0h10M7 4h4v4H7zM3 17h10m4 0h4m-8-2h4v4h-4z',
  reset: 'M4 4v5h5M4 9a8.5 8.5 0 1 1 0 6',
  eye: '<path d="M1.6 12S5.5 5 12 5s10.4 7 10.4 7S18.5 19 12 19 1.6 12 1.6 12Z"/><circle cx="12" cy="12" r="3.1"/>',
  eyeOff:
    'M2 2l20 20M9 5.6C16 3 22 12 22 12s-1 1.7-3 3.4M6 7C3.5 9 2 12 2 12s5.5 10 14 6M9.6 10c-2.6 3.3 1 7 4.4 4.4',
  dots: '<path d="M4 12h.1M12 12h.1M20 12h.1" stroke-width="3.2"/>',
  newFile: 'M14 3H5a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9l-6-6Zm0 0v6h6M9 14h6m-3-3v6',
  curve: '<path d="M4 16c5-16 11 8 16-8"/><circle cx="4" cy="18" r="2"/><circle cx="20" cy="6" r="2"/>',
  close: 'M6 6l12 12M6 18 18 6',
  check: 'm5 12 4.4 4.5L19 7',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 5v5m4-5v5',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  edit: 'M4 16 17 3l4 4L8 20l-5 1 1-5Zm10-10 4 4',
  top: 'M12 20V4m-7 7 7-7 7 7',
  bottom: 'M12 4v16m-7-7 7 7 7-7',
  merge: 'M4 3v5h16V3H4Zm8 8v8m-3-3 3 3 3-3M4 18v3h16v-3',
  folder: 'M3 19h15l4-10H7L3 19V5h7l2 2h7v2',
  save: 'M3 3h14l4 4v14H3V3Zm5 0v6h8V3M7 21v-8h10v8',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m3 17 4-3 4 3 5-6 5 6"/>',
  warning: 'M12 3 2 21h20L12 3Zm0 6v5m0 3v.1',
};
function icon(id, size = 20) {
  const d = paths[id] || '';
  return (
    '<svg width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (d.startsWith('<') ? d : '<path d="' + d + '"/>') +
    '</svg>'
  );
}
document.querySelectorAll('i[data-icon]').forEach((el) => (el.outerHTML = icon(el.dataset.icon)));
