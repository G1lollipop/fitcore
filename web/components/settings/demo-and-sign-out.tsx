import { useQuery } from '@tanstack/react-query'
import { signOut } from '@/app/actions/auth'
import { getDemoStatus, type DemoStatus } from '@/app/actions/demo'
import { DemoSignUp } from '@/components/demo/sign-up'
import { useT } from '@/lib/i18n/provider'
import { mayLeaveMeals } from '@/lib/utils/unsaved-meals'

/** Read on each open, so the AI count is current after using the coach. */
export function useDemoStatus(open: boolean): DemoStatus | undefined {
  return useQuery({
    queryKey: ['demo-status'],
    queryFn: () => getDemoStatus(),
    enabled: open,
    staleTime: 0,
  }).data
}

/**
 * Signing out, and what a guest has to know first: there is no way back into a guest
 * account. While `demo` is not known (`undefined`: still read, or the read failed) the
 * user may be one, so it is said to everybody.
 */
export function DemoAndSignOut({ demo }: { demo: DemoStatus | undefined }) {
  const t = useT()
  const mayLeave = () => {
    if (demo?.isGuest) {
      return window.confirm(
        'Sign out of the demo? This guest account and everything logged in it will be lost.'
      )
    }
    const sure =
      demo !== undefined ||
      window.confirm(
        'Sign out? If you are using the demo, its guest account and everything logged in it will be lost.'
      )
    return sure && mayLeaveMeals(t.logForm.photo.leave)
  }

  return (
    <>
      {demo?.isGuest && (
        <>
          <p className="px-3 py-3 text-sm text-muted-foreground">
            You&apos;re using the demo.{' '}
            {demo.ai === 'used-up' ? (
              <strong className="text-foreground">Its AI allowance for today is used up. </strong>
            ) : (
              demo.ai && (
                <>
                  AI actions left:{' '}
                  <strong className="text-foreground">
                    {demo.ai.left} of {demo.ai.limit}
                  </strong>
                  .{' '}
                </>
              )
            )}
            This guest account and its data are deleted after three days, or when you sign out.
          </p>
          <DemoSignUp className="flex h-13 w-full items-center rounded-2xl px-3 text-base font-bold transition-colors hover:bg-accent disabled:opacity-50" />
        </>
      )}
      <form
        action={signOut}
        onSubmit={(e) => {
          if (!mayLeave()) e.preventDefault()
        }}
      >
        <button
          type="submit"
          className="flex h-13 w-full items-center rounded-2xl px-3 text-base font-bold text-destructive transition-colors hover:bg-accent"
        >
          {demo?.isGuest ? 'End demo' : t.settings.signOut}
        </button>
      </form>
    </>
  )
}
