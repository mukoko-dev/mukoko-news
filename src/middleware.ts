import { authkitMiddleware } from '@workos-inc/authkit-nextjs'
import { NextRequest, NextResponse, type NextFetchEvent } from 'next/server'

// WorkOS AuthKit middleware — session refresh only.
//
// Sign-in uses the WorkOS-HOSTED AuthKit page: /sign-in redirects there via
// getSignInUrl(), and users return through /auth/callback. `middlewareAuth` is
// NOT enabled, deliberately: almost every route (/, /article/*, /discover,
// /search, /embed/*, /api/health, the engagement APIs) must stay publicly
// readable. Private pages check the verified session themselves; cookie
// *presence* is spoofable, so nothing here counts as an auth check.
const redirectUri = 'https://news.mukoko.com/auth/callback'
const authkit = authkitMiddleware({ redirectUri })

// The access token handed to the Mukoko account site (/auth/account) is all
// that site has until it asks again, so it gets at least four of a token's
// five minutes. Every other path keeps AuthKit's own refresh buffer.
const ACCOUNT_PATH = '/auth/account'
const authkitForAccount = authkitMiddleware({ redirectUri, refreshBufferSeconds: 240 })

// Markdown for Agents: an agent that sends `Accept: text/markdown` gets a clean
// markdown representation of `/` and `/article/[id]`, while browsers keep the
// HTML page. We rewrite to the /api/agent-md responder (which sets
// Content-Type: text/markdown). Runs BEFORE AuthKit so these responses stay
// cookie-free and cacheable.
const MARKDOWN_PATHS = /^\/(?:article\/[^/]+\/?)?$/

export default function middleware(req: NextRequest, event: NextFetchEvent) {
  if (req.method === 'GET') {
    const accept = req.headers.get('accept') || ''
    // Prefer markdown only when it's explicitly acceptable and HTML isn't (a
    // browser sends `text/html,...`; an agent sends `text/markdown`).
    if (/text\/markdown/i.test(accept) && !/text\/html/i.test(accept)) {
      const { pathname } = req.nextUrl
      if (MARKDOWN_PATHS.test(pathname)) {
        const url = req.nextUrl.clone()
        url.pathname = '/api/agent-md'
        url.search = ''
        url.searchParams.set('path', pathname)
        return NextResponse.rewrite(url)
      }
    }
  }
  return req.nextUrl.pathname === ACCOUNT_PATH ? authkitForAccount(req, event) : authkit(req, event)
}

export const config = {
  matcher: [
    // Static assets + the public agent-discovery documents are excluded: they
    // carry no session and must stay cookie-free / cacheable for agents
    // (.well-known/* = MCP server card + OAuth metadata; auth.md = auth guide).
    '/((?!_next/static|_next/image|favicon.ico|embed|robots.txt|sitemap.xml|sw.js|manifest.webmanifest|\\.well-known|auth\\.md).*)',
  ],
}
