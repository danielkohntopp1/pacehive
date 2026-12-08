import type { Notification } from '@/types'

// Fora dos componentes de propósito: usam o relógio (impuro) e por isso não
// podem ser chamadas direto no corpo do render (regra react-hooks/purity).

export function minutesSince(dateStr: string): number {
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / 60000)
}

export function bucketNotificationsByDay(list: Notification[]) {
  const today = new Date().toDateString()
  const yesterday = new Date(Date.now() - 86400000).toDateString()
  const day = (n: Notification) => new Date(n.created_at).toDateString()
  return {
    todayItems: list.filter((n) => day(n) === today),
    yestItems: list.filter((n) => day(n) === yesterday),
    olderItems: list.filter((n) => day(n) !== today && day(n) !== yesterday),
  }
}
