interface ReadState {
  data: unknown
  isError: boolean
  isPaused: boolean
}

/**
 * Nothing to show: the read failed, or is waiting for a connection. React Query
 * holds a read back while offline, and then it is neither loading nor an error.
 */
export const isUnread = (query: ReadState) =>
  query.data === undefined && (query.isError || query.isPaused)

/** Read before, but not again just now, so what is shown may be old. */
export const isOutOfDate = (query: ReadState) =>
  query.data !== undefined && (query.isError || query.isPaused)
