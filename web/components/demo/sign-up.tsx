'use client'

import { useTransition } from 'react'
import { signUpFromDemo } from '@/app/actions/auth'
import { useT } from '@/lib/i18n/provider'

/** Leaves the demo for the sign-up page. It says first that nothing logged here comes along. */
export function useSignUpFromDemo() {
  const t = useT()
  const [leaving, startLeaving] = useTransition()
  const signUp = () => {
    if (!window.confirm(t.demo.leave)) return
    startLeaving(() => signUpFromDemo())
  }
  return { signUp, leaving }
}

/** Beside what a guest is told when the demo's AI actions are used up. */
export function DemoSignUp({ className }: { className?: string }) {
  const t = useT()
  const { signUp, leaving } = useSignUpFromDemo()
  return (
    <button type="button" onClick={signUp} disabled={leaving} className={className}>
      {t.demo.signUp}
    </button>
  )
}
