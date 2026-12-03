import type { ReactNode } from 'react';

interface UiIconProps {
  name: 'menu' | 'select' | 'export' | 'collection' | 'order' | 'quantity' | 'visibility' | 'type' | 'explanation' | 'settings' | 'audio-generate' | 'play' | 'pause' | 'replay' | 'trash' | 'loading' | 'collocations' | 'references' | 'layers' | 'tutor' | 'mission' | 'chevron' | 'chat' | 'copy' | 'review';
}

const paths: Record<UiIconProps['name'], ReactNode> = {
  menu: <><path d="M4 6h16M4 12h16M4 18h16"/></>,
  chevron: <path d="m6 9 6 6 6-6"/>,
  select: <><path d="M5 8V5h3M16 5h3v3M19 16v3h-3M8 19H5v-3"/><path d="m9 9 8 3-3 1.5 2 4-2 1-2-4-3 2V9Z"/></>,
  export: <><path d="M12 15V4m-4 4 4-4 4 4"/><path d="M5 14v5h14v-5"/></>,
  collection: <><path d="M4 7h16M6 12h12M8 17h8"/><path d="M3 4h18v16H3z" opacity=".25"/></>,
  order: <><path d="M8 6h12M8 12h8M8 18h4"/><path d="m3 8 2-2 2 2M5 6v12m-2-2 2 2 2-2"/></>,
  quantity: <><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/></>,
  visibility: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
  type: <><path d="M4 5h16M8 5v14m8-14v14M5 19h6m2 0h6"/><path d="m10 14 2-5 2 5"/></>,
  explanation: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v14H6.5A2.5 2.5 0 0 0 4 19.5v-14Z"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M8 7h8M8 10h6"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 9 19.37a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.63 15a1.7 1.7 0 0 0-1.55-1H3v-4h.08A1.7 1.7 0 0 0 4.63 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.63a1.7 1.7 0 0 0 1-1.55V3h4v.08A1.7 1.7 0 0 0 15 4.63a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.37 9a1.7 1.7 0 0 0 1.55 1H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z"/></>,
  'audio-generate': <><path d="M5 9v6h3l4 3V6L8 9H5Z"/><path d="M15 9.5c.7.7 1 1.5 1 2.5s-.3 1.8-1 2.5"/><path d="m18.5 4 .45 1.05L20 5.5l-1.05.45L18.5 7l-.45-1.05L17 5.5l1.05-.45L18.5 4Z"/><path d="m20 16 .55 1.45L22 18l-1.45.55L20 20l-.55-1.45L18 18l1.45-.55L20 16Z"/></>,
  collocations: <><circle cx="7.5" cy="12" r="3.4"/><circle cx="16.5" cy="12" r="3.4"/><path d="M10.9 12h2.2"/></>,
  references: <><path d="M4 5h16v11H9l-4 4v-4H4V5Z"/><path d="M8 9h8M8 12h5"/></>,
  layers: <><path d="m12 4 8 4-8 4-8-4 8-4Z"/><path d="m4 12 8 4 8-4"/><path d="m4 16 8 4 8-4"/></>,
  tutor: <><path d="M22 10v6M2 10l10-5 10 5-10 5-10-5Z"/><path d="M6 12.5v4.5c0 2 3 3.5 6 3.5s6-1.5 6-3.5v-4.5"/></>,
  mission: <><path d="M6 21V4"/><path d="M6 4h11l-1.6 3.5L17 11H6"/><path d="m17.5 15 .7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z"/></>,
  chat: <><path d="M21 12a8 8 0 0 1-8 8H4l2.4-2.9A8 8 0 1 1 21 12Z"/><path d="M8.5 11h7M8.5 14.5h4.5"/></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/></>,
  play: <path d="m8 5 11 7-11 7V5Z"/>,
  pause: <><path d="M9 5v14M15 5v14"/></>,
  replay: <><path d="M20 11a8 8 0 1 0-2.35 5.65"/><path d="M20 5v6h-6"/></>,
  review: <><rect x="4" y="8" width="12" height="13" rx="2"/><path d="M8 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M8 12h4M8 16h3"/></>,
  trash: <><path d="M4 7h16M10 11v5M14 11v5"/><path d="m6 7 1 14h10l1-14M9 7V4h6v3"/></>,
  loading: <><path d="M12 3a9 9 0 0 1 9 9"/><path d="M12 21a9 9 0 0 1-9-9"/></>,
};

export function UiIcon({ name }: UiIconProps) {
  return <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
