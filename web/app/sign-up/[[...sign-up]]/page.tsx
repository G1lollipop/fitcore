import { AuthTabs } from '@/app/auth-tabs'
import { AuthForm } from '@/app/auth-form'

export default function SignUpPage() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 pt-[env(safe-area-inset-top)] md:px-8 pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <AuthTabs active="sign-up" />

      <div className="flex flex-1 justify-center pt-3 pb-6 short-phone:pb-2 md:items-center">
        <div className="w-full max-w-md lg:max-w-4xl">
          <AuthForm mode="sign-up" />
        </div>
      </div>
    </div>
  )
}
