'use client'

import { useSyncExternalStore } from 'react'
import { useToast } from '@/hooks/use-toast'
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from '@/components/ui/toast'

const noop = () => () => {}

/** On phones only a message higher than its Undo gets space above and below: a title with one line fits without. */
function markTall(text: HTMLDivElement | null) {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  text?.toggleAttribute('data-tall', text.offsetHeight > 2.75 * rem)
}

function useIsClient() {
  return useSyncExternalStore(noop, () => true, () => false)
}

export function Toaster() {
  const { toasts } = useToast()
  const isClient = useIsClient()

  // The viewport is client-only UI. Rendering it only after hydration avoids
  // hydration mismatches caused by browser extensions (e.g. Trae) injecting
  // attributes like `data-trae-ref` into the server-rendered DOM.
  if (!isClient) return null

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, ...props }) {
        return (
          <Toast key={id} {...props}>
            <div ref={markTall} className="grid sm:gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}
