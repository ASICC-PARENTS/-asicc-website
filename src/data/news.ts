export const CATS = {
  notice: { ko: '공지', fr: 'Annonce', pill: 'pill-navy' },
  event: { ko: '행사', fr: 'Événement', pill: 'pill-accent' },
  school: { ko: '소식', fr: 'Vie de la section', pill: 'pill-olive' },
  relations: { ko: '대외협력', fr: 'Partenariat', pill: 'pill-olive' },
  // Keep legacy press articles and their original badges; group them under Partnerships.
  press: { ko: '언론·기고', fr: 'Presse', pill: 'pill-gray' },
} as const;

export const NEWS_TABS = {
  notice: { ko: '공지', fr: 'Annonces' },
  event: { ko: '행사', fr: 'Événements' },
  school: { ko: '소식', fr: 'Vie de la section' },
  relations: { ko: '대외협력', fr: 'Partenariats' },
} as const;

export type NewsCategory = keyof typeof CATS;
export type NewsTab = keyof typeof NEWS_TABS;
export function newsTab(category: NewsCategory): NewsTab {
  return category === 'press' ? 'relations' : category;
}

const parisClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// CMS deadline is a Paris wall-clock time: YYYY-MM-DD HH:mm. Invalid values
// fail closed (never show an incorrectly configured perpetual highlight).
export function isNewsPinActive(pinned: boolean, pinUntil?: string, now = new Date()): boolean {
  if (!pinned) return false;
  const end = pinUntil?.trim();
  if (!end) return true;
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(end)) return false;
  const parsed = new Date(end.replace(' ', 'T') + ':00Z');
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 16).replace('T', ' ') !== end) return false;
  return parisClock.format(now).replace(',', '') < end;
}
