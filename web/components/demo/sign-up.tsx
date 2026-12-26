'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { signUpFromDemo } from '@/app/actions/auth'
import { useToast } from '@/hooks/use-toast'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { settle } from '@/lib/utils/settle'

/** Leaves the demo for the sign-up page. It says first that nothing logged here comes along. */
export function useSignUpFromDemo() {
  const t = useT()
  const router = useRouter()
  const { toast } = useToast()
  const [leaving, setLeaving] = useState(false)
  const signUp = async () => {
    if (!window.confirm(t.demo.leave)) return
    setLeaving(true)
    const result = await settle(signUpFromDemo())
    // Stays busy until the other page is there.
    if (result.success) return router.push('/sign-up')
    setLeaving(false)
    toast({
      variant: 'destructive',
      title: t.demo.leaveFailed,
      description: tError(t, result.error),
    })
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
