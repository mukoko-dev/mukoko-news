import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adminRedirects } from '../admin-console';

const SRC = join(process.cwd(), 'src');

describe('news admin lives in the Mukoko admin console', () => {
  it('has no admin pages here', () => {
    expect(existsSync(join(SRC, 'app', 'admin'))).toBe(false);
  });

  it('sends each old address to its page in the console', () => {
    const rules = adminRedirects();
    const to = (source: string) => rules.find((r) => r.source === source)?.destination;
    expect(to('/admin/sources')).toBe('https://admin.mukoko.com/news/sources');
    expect(to('/admin/articles')).toBe('https://admin.mukoko.com/news/articles');
    expect(to('/admin/publishers')).toBe('https://admin.mukoko.com/news/publishers');
    // Next.js takes the first match, so the catch-all has to be last.
    expect(rules.at(-1)).toMatchObject({
      source: '/admin/:path*',
      destination: 'https://admin.mukoko.com/news',
    });
  });

  it('never makes a redirect permanent, so browsers do not keep it', () => {
    expect(adminRedirects().every((r) => r.permanent === false)).toBe(true);
  });
});

describe('the profile admin link is not an access gate', () => {
  const action = readFileSync(join(SRC, 'lib', 'actions', 'admin-access.ts'), 'utf8');

  it('derives the tier from the verified session, not from an argument', () => {
    // A caller-supplied tier would let anyone name their own. The claims come
    // from withAuth(), and the exported action takes no parameters.
    expect(action).toContain('withAuth()');
    expect(action).toMatch(/export async function getMyAdminAccessAction\(\)/);
  });

  it('fails soft to no access', () => {
    expect(action).toContain('return DENIED');
    expect(action).toMatch(/canAccessAdmin:\s*false/);
  });
});
