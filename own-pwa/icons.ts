/** Собственные inline-SVG иконки Lava Own (без библиотек и внешних ассетов). */
const svg = (body: string) => `<svg class="ic" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const icons = {
  /** Левая панель (файлы). */
  sidebar: svg('<rect x="3" y="4" width="18" height="16" rx="4"/><path d="M9 4v16"/>'),
  dots: svg('<circle cx="12" cy="5.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="18.5" r="1.5" fill="currentColor" stroke="none"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20.2 20.2-3.7-3.7"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  check: svg('<path d="m5 12.5 4.6 4.6L19 7.2"/>'),
  pencil: svg('<path d="M4 20h4.2L20 8.2a2.2 2.2 0 0 0-3.1-3.1L5.1 16.9 4 20Z"/><path d="m15.6 6.4 3 3"/>'),
  book: svg('<path d="M12 6.2C10.1 4.8 7.6 4.2 4.5 4.2v13.6c3.1 0 5.6.6 7.5 2 1.9-1.4 4.4-2 7.5-2V4.2c-3.1 0-5.6.6-7.5 2Z"/><path d="M12 6.2v13.6"/>'),
  trash: svg('<path d="M4 7h16M9 7V4.5h6V7M6.5 7l.9 13h9.2l.9-13M10 11v5.5M14 11v5.5"/>'),
  folder: svg('<path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.6l2 2.2h8A2.2 2.2 0 0 1 21 9.4v7.4a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 16.8Z"/>'),
  chevrons: svg('<path d="m8 9.2 4-4 4 4M8 14.8l4 4 4-4"/>'),
  chevronRight: svg('<path d="m9 6 6 6-6 6"/>'),
  folderOpen: svg('<path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.6l2 2.2h8A2.2 2.2 0 0 1 21 9.4v.6"/><path d="M3 9.4h18.2l-1.55 8a2 2 0 0 1-1.97 1.6H6.5a2 2 0 0 1-1.97-1.6Z"/>'),
  folderPlus: svg('<path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.6l2 2.2h8A2.2 2.2 0 0 1 21 9.4v8.4a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 17.8Z"/><path d="M12 11v6M9 14h6"/>'),
  notePlus: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M12 12v6M9 15h6"/>'),
  move: svg('<path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.6l2 2.2h8A2.2 2.2 0 0 1 21 9.4v8.4a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 17.8Z"/><path d="M10 13.5h7M14.5 11 17 13.5 14.5 16"/>'),
  arrowLeft: svg('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  paperclip: svg('<path d="M20.5 11.5 12 20a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>'),
  x: svg('<path d="m6 6 12 12M18 6 6 18"/>'),
  file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/>'),
  notes: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h5"/>'),
  audio: svg('<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'),
  images: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L6 20"/>'),
  videos: svg('<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="m16 10 5-3v10l-5-3"/>'),
};
