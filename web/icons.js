const icons = {
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  create: 'M13 3H5v18h14v-9 M13 3l6 6h-6z M9 14h6m-3-3v6',
  cursor: 'm5 3 15 9-7 1-3 7z',
  home: 'm3 11 9-8 9 8M5 10v11h5v-6h4v6h5V10',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
  more: 'M12 5h.01M12 12h.01M12 19h.01',
  file: 'M7 3h7l5 5v13H5V3z M14 3v6h5 M8 13h8m-8 4h6',
  folder: 'M3 6h7l2 2h9v11H3z', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
  download: 'M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4', upload: 'M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4',
  back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', undo: 'M8 5l-5 5 5 5m-5-5h11a5 5 0 0 1 0 10',
  search: 'M15 15l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  grid: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  highlight: 'm4 16 10-10 4 4L8 20H4z M12 8l4 4M4 22h16',
  draw: 'M3 20c3 0 4-11 8-11 3 0-1 9 2 9 2 0 2-4 4-4l4 2M16 6l3-3 2 2-3 3',
  edit: 'm5 15-1 5 5-1L20 8l-4-4z M13 7l4 4',
  crop: 'M7 2v15h15M2 7h15v15',
  pages: 'M8 3h12v14H8z M4 7v14h12', merge: 'M5 4v7l7 6m7-13v7l-7 6m0 0v4',
  pen: 'M3 19h18M4 15c2-2 3-6 5-8s4-1 3 2-3 5-1 6c1 1 3-3 5-2l3 2',
  shield: 'M12 2l8 4v5c0 5-4 8-8 11-4-3-8-6-8-11V6z',
  scan: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M7 12h10',
  comment: 'M3 4h18v13H9l-6 4z M7 9h10m-10 4h6',
  form: 'M5 3h14v18H5z M8 8h8m-8 4h8m-8 4h5',
  share: 'M12 15V3m-4 4 4-4 4 4M5 12H3v9h18v-9h-2',
  image: 'M3 4h18v16H3z M3 17l5-5 4 4 3-4 6 6 M15 8h.02',
  close: 'M6 6l12 12M18 6 6 18', spark: 'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
  ruler: 'M3 15L15 3l6 6L9 21z M8 11l2 2m1-5 2 2m1-5 2 2',
  stamp: 'M8 14v-3l2-2V5h4v4l2 2v3m-10 0h12v4H6zm1 7h10',
  print: 'M7 8V3h10v5M7 16H3V8h18v8h-4M7 13h10v8H7z',
};
export function icon(name) {
  if (name === 'brand') {
    return '<svg viewBox="22 22 64 64" aria-hidden="true">' +
      '<path fill="#a8c2ff" d="M32 38 54 25l22 13-22 13Z"/>' +
      '<path fill="#edf3ff" d="M32 38v31l22 13 22-13V53L64 46v16l-10 6-10-6V45Z"/>' +
      '<path fill="#8aabff" d="M54 51v17l10-6V46Z"/>' +
      '</svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + icons[name] + '"/></svg>';
}
