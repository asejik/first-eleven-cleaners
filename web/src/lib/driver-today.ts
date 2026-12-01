/** The driver screen shows today's stops unless the driver asks for every date (client 2026-12-01). */
export function todaysStops<T>(stops: T[], dateOf: (stop: T) => string | null | undefined, today: string, allDates: boolean) {
  const shown = allDates ? stops : stops.filter((s) => dateOf(s) === today);
  const hidden = stops.filter((s) => !shown.includes(s));
  return { shown, hidden: hidden.length, overdue: hidden.filter((s) => (dateOf(s) || '') < today).length };
}
