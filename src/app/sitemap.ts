import { MetadataRoute } from 'next'
import {
  BASE_URL,
  getArticleUrl,
} from '@/lib/constants';
import { getArticles } from '@/lib/mongodb/articles';

// Revalidate sitemap every hour to pick up new articles
export const revalidate = 3600;

// Static pages
const STATIC_PAGES = [
  '',           // home
  '/about',
  '/discover',
  '/newsbytes',
  '/search',
  '/sources',
  '/sources/suggest',
  '/categories',
  '/insights',
  '/analytics',
  '/publishers/claim',
  '/help',
  '/privacy',
  '/terms',
  '/embed',
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date().toISOString();

  // Static pages
  const staticUrls: MetadataRoute.Sitemap = STATIC_PAGES.map((path) => ({
    url: `${BASE_URL}${path}`,
    lastModified: now,
    changeFrequency: path === '' ? 'hourly' : 'daily',
    priority: path === '' ? 1.0 : 0.8,
  }));

  // Discover category/country query variants are browsing filters, not
  // separate canonical pages. Submit only /discover, which declares itself
  // canonical; the filtered URLs remain available to readers.

  // Fetch recent articles for the sitemap
  let articleUrls: MetadataRoute.Sitemap = [];
  try {
    const data = await getArticles({ limit: 200, sort: 'latest' });
    articleUrls = (data.articles || []).map((article) => ({
      url: getArticleUrl(article.id),
      lastModified: article.published_at || now,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    }));
  } catch (error) {
    console.error('[Sitemap] Failed to fetch articles:', error);
  }

  return [...staticUrls, ...articleUrls];
}
