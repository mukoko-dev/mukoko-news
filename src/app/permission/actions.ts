'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { ANSWERS, savePermission, type PermissionAnswer } from '@/lib/publisher/permission'
import { checkRateLimit } from '@/lib/rate-limit'

/**
 * Save what a publisher pressed on `/permission`. The link's secret is all that
 * shows who they are, so nothing here says whether another one exists.
 */
export async function answerPermission(form: FormData): Promise<void> {
  const link = form.get('t')
  const answer = form.get('answer')
  if (typeof link !== 'string' || typeof answer !== 'string' || !Object.hasOwn(ANSWERS, answer)) {
    redirect('/permission')
  }
  const ip = ((await headers()).get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
  const saved =
    (await checkRateLimit(`permission:${ip}`, 20, 10 * 60_000)) &&
    (await savePermission(link, answer as PermissionAnswer))
  redirect(`/permission?${new URLSearchParams({ t: link.slice(0, 200), ...(saved ? {} : { failed: '1' }) })}`)
}
