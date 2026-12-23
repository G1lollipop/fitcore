'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { gymUnitOf, METRIC, type GymUnit, type UnitChoice } from '@/lib/units'

const UnitsContext = createContext<UnitChoice>(METRIC)

/**
 * The units come with the dashboard payload, so the first paint, also the one
 * from the server, already has them.
 */
export function UnitsProvider({
  choice,
  children,
}: {
  choice: UnitChoice | undefined
  children: ReactNode
}) {
  return <UnitsContext.Provider value={choice ?? METRIC}>{children}</UnitsContext.Provider>
}

/** The unit of every weight that is lifted. */
export const useGymUnit = (): GymUnit => gymUnitOf(useContext(UnitsContext))
