/**
 * `/permission`: where a publisher says whether Mukoko News may keep their
 * stories and write once more. Both buttons of the permission email lead here.
 * Opening the page saves nothing, because mail scanners open links too: only a
 * press on it does. It works without scripts and without an account.
 */

import type { Metadata } from 'next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { ANSWERS, findPermission, type PermissionAnswer } from '@/lib/publisher/permission'
import { answerPermission } from './actions'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Your stories on Mukoko News',
  robots: { index: false, follow: false },
  // The address holds the link's secret.
  referrer: 'no-referrer',
}

/** One answer. Yes and no look the same wherever both are offered. */
function AnswerButton({
  link,
  answer,
  quiet = false,
}: {
  link: string
  answer: PermissionAnswer
  quiet?: boolean
}) {
  return (
    <form action={answerPermission}>
      <input type="hidden" name="t" value={link} />
      <Button
        type="submit"
        name="answer"
        value={answer}
        variant={quiet ? 'ghost' : 'outline'}
        className={quiet ? 'w-full text-muted-foreground' : 'w-full border-primary text-primary'}
      >
        {ANSWERS[answer]}
      </Button>
    </form>
  )
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <CardHeader>
        <CardTitle className="text-xl">
          <h1>{title}</h1>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </>
  )
}

/** "The Herald, H-Metro and NewsDay", or "your outlet" when we have no name. */
function named(outlets: string[]): string {
  if (outlets.length === 0) return 'your outlet'
  return new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(outlets)
}

export default async function PermissionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { t, answer, failed } = await searchParams
  const link = typeof t === 'string' ? t.slice(0, 200) : ''
  const request = link ? await findPermission(link) : null
  const who = named(request?.outlets ?? [])

  return (
    <div className="mx-auto w-full max-w-[var(--width-form)] px-[var(--page-gutter)] sm:px-[var(--page-gutter-sm)] py-[var(--page-block-reading)]">
      <Card>
        {failed && (
          <div role="alert" className="p-6 pb-0 text-sm text-destructive">
            Your answer wasn&apos;t saved. Please try again in a minute, or reply to our email.
          </div>
        )}
        {!request ? (
          <Message title="We couldn't open this link">
            <p>
              Try it again from our email in a few minutes, or reply to that email with “
              {ANSWERS.yes}” or “{ANSWERS.no}”.
            </p>
          </Message>
        ) : request.permission === 'waiting' ? (
          <>
            <Message title="Please confirm your answer">
              <p>May Mukoko News keep carrying stories from {who}, and email you once more?</p>
              {(answer === 'yes' || answer === 'no') && (
                <p>
                  In the email you chose “{ANSWERS[answer]}”. Nothing is saved until you press a
                  button here.
                </p>
              )}
              <p>
                <strong>{ANSWERS.yes}:</strong> people can keep finding your stories, and we&apos;ll
                send you one more email about claiming your outlet for free.
              </p>
              <p>
                <strong>{ANSWERS.no}:</strong> we&apos;ll stop collecting your stories, take down the
                ones we carry, and won&apos;t write to you again.
              </p>
            </Message>
            <CardContent className="space-y-3">
              <AnswerButton link={link} answer="yes" />
              <AnswerButton link={link} answer="no" />
              <AnswerButton link={link} answer="stop" quiet />
            </CardContent>
            <CardFooter className="text-sm text-muted-foreground">
              You don&apos;t need an account.
            </CardFooter>
          </>
        ) : request.permission === 'yes' ? (
          <>
            <Message title="Thank you. Your stories stay up.">
              <p>We&apos;ll send you one more email about claiming {who} for free.</p>
              <p>Changed your mind? You can still choose:</p>
            </Message>
            <CardContent className="space-y-3">
              <AnswerButton link={link} answer="no" />
              <AnswerButton link={link} answer="stop" quiet />
            </CardContent>
          </>
        ) : (
          <Message title="Thank you. We won't email you again.">
            {request.answer === 'no' && (
              <p>
                We&apos;ve stopped collecting stories from {who}, and the ones we carry are coming
                down. That can take a few hours.
              </p>
            )}
            {request.answer === 'stop' && <p>Your stories stay on Mukoko News.</p>}
            <p>Changed your mind? Just reply to our email.</p>
          </Message>
        )}
      </Card>
    </div>
  )
}
