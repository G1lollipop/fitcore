'use client'

import { ThemeProvider } from '@/components/theme-provider'
import { ErrorPage, type ErrorPageProps } from '@/components/ui/error-page'
import './fonts.css'
import './globals.css'

/** The root layout itself failed, so this brings its own document, styles and theme. */
export default function GlobalError(props: ErrorPageProps) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <title>FitCore</title>
          <ErrorPage {...props} />
        </ThemeProvider>
      </body>
    </html>
  )
}
