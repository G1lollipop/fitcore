import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import OnboardingForm from './onboarding-form'
import { resolveDisplayName } from '@/lib/auth/display-name'
import { pageUser } from '@/lib/auth/require-user'

export default async function OnboardingPage() {
  const user = await pageUser()
  if (!user) {
    redirect('/sign-in')
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-dvh flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-foreground" />
        </div>
      }
    >
      <OnboardingForm userName={resolveDisplayName(user)} />
    </Suspense>
  )
}
