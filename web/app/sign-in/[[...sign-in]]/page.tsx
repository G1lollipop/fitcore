import { AuthTabs } from '@/app/auth-tabs'
import { AuthForm } from '@/app/auth-form'

export default function SignInPage() {
  return (
    <div className="flex min-h-dvh flex-col px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <AuthTabs active="sign-in" />

      <div className="flex flex-1 items-center justify-center py-4">
        <div className="w-full max-w-md">
          <AuthForm mode="sign-in" />
        </div>
      </div>
    </div>
  )
}
