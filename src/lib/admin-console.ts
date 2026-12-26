/**
 * News is run from the Mukoko admin console, not from this site. Old `/admin`
 * addresses lead there, so staff bookmarks keep working.
 */
export const NEWS_ADMIN_URL = 'https://admin.mukoko.com/news';

export function adminRedirects() {
  return [
    ...['sources', 'articles', 'publishers'].map((page) => ({
      source: `/admin/${page}`,
      destination: `${NEWS_ADMIN_URL}/${page}`,
      permanent: false,
    })),
    { source: '/admin/:path*', destination: NEWS_ADMIN_URL, permanent: false },
  ];
}
