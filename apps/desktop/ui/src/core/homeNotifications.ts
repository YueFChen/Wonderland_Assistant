export interface HomeNotification {
  id: string
  title: string
  message: string
  href?: string
  createdAt: number
}

export const MAX_HOME_NOTICES = 8

/** A source may withdraw an offer and later restore it. Only explicit dismissals persist for the session. */
export function syncHomeNotifications(
  current: HomeNotification[],
  prefix: string,
  offer: HomeNotification | null,
  dismissed: ReadonlySet<string>,
) {
  const visible = offer && !dismissed.has(offer.id) ? offer : null
  const others = current.filter(item => !item.id.startsWith(prefix))
  if (!visible) return others.length === current.length ? current : others
  const existing = current.find(item => item.id === visible.id)
  if (others.length === current.length - 1 && existing && existing.title === visible.title
    && existing.message === visible.message && existing.href === visible.href) return current
  return [visible, ...others].slice(0, MAX_HOME_NOTICES)
}
