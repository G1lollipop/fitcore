import type { ReactNode } from 'react'

interface StatusPageProps {
  title: string
  description: string
  /** What to do next. The way back comes last. */
  children: ReactNode
}

/** A whole page that has nothing to show but what happened and the way out. */
export function StatusPage({ title, description, children }: StatusPageProps) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-5 pt-[env(safe-area-inset-top)] pb-[calc(1rem+env(safe-area-inset-bottom))] md:justify-center">
      <p className="font-display flex h-14 items-center text-xl font-black">FitCore</p>
      <div className="border-t-2 border-foreground pt-6 pb-8 max-md:flex-1">
        <h1 className="font-display text-[2rem] leading-[1.08] font-extrabold text-balance md:text-[2.5rem]">
          {title}
        </h1>
        <p className="mt-3 text-[15px] text-muted-foreground">{description}</p>
      </div>
      <div className="flex flex-col gap-2 md:flex-row [&>*]:h-12 [&>*]:text-base [&>*]:font-bold md:[&>*]:flex-1">
        {children}
      </div>
    </main>
  )
}
