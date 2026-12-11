/**
 * Is this request plainly automated, going by its User-Agent alone?
 *
 * Used to keep crawlers, link unfurlers, uptime checks and scripts out of the
 * view counter. It is a filter for the obvious, not a defence: a bot that sends
 * a browser User-Agent is counted, and that is what the per-IP rate limit on
 * the view route is for. A missing or empty User-Agent counts as a bot, since
 * every real browser sends one.
 *
 * Crawlers are welcome on the site (see `app/robots.txt/route.ts`); this only
 * decides whether their page load is a reader's view.
 */
const BOT_UA_RE = new RegExp(
  [
    'bot\\b',
    'bot/',
    'crawl',
    'spider',
    'slurp',
    'mediapartners',
    'facebookexternalhit',
    'facebookcatalog',
    'embedly',
    'quora link preview',
    'whatsapp',
    'telegrambot',
    'skypeuripreview',
    'vkshare',
    'pinterest',
    'bitlybot',
    'preview',
    'headless',
    'phantomjs',
    'puppeteer',
    'playwright',
    'selenium',
    'lighthouse',
    'pagespeed',
    'gtmetrix',
    'pingdom',
    'uptime',
    'monitor',
    'curl/',
    'wget/',
    'python-requests',
    'python-urllib',
    'aiohttp',
    'httpx',
    'go-http-client',
    'okhttp',
    'java/',
    'apache-httpclient',
    'node-fetch',
    'undici',
    'axios/',
    'libwww',
    'scrapy',
    'feedfetcher',
    'rss',
  ].join('|'),
  'i'
)

export function isLikelyBot(userAgent: string | null | undefined): boolean {
  if (!userAgent || userAgent.trim().length === 0) return true
  return BOT_UA_RE.test(userAgent)
}
