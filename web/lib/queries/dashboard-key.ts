/**
 * Single cache key for the home dashboard payload (always "today" scoped).
 * Mutations elsewhere patch this entry directly so the rings/totals update
 * instantly without a 6-query server round-trip.
 */
export const DASHBOARD_KEY = ['dashboard', 'today'] as const
