import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { StatusPage } from '@/components/ui/status-page'
import { DEFAULT_LANGUAGE, getDictionary } from '@/lib/i18n'

export default function NotFound() {
  const { resilience: text } = getDictionary(DEFAULT_LANGUAGE)
  return (
    <StatusPage title={text.notFoundTitle} description={text.notFoundBody}>
      <Button asChild>
        <Link href="/">{text.backToToday}</Link>
      </Button>
    </StatusPage>
  )
}
