import { AuthTabs } from '@/app/auth-tabs'
import { AuthForm } from '@/app/auth-form'

export default function SignUpPage() {
  return (
    <div className="flex min-h-dvh flex-col px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <AuthTabs active="sign-up" />

      <div className="flex flex-1 items-center justify-center py-4">
        <div className="w-full max-w-md">
          <AuthForm mode="sign-up" />
        </div>
      </div>
    </div>
  )
}
