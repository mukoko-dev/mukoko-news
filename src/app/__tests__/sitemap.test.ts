import { describe, it, expect, vi, beforeEach } from "vitest";
import { BASE_URL, getArticleUrl } from "@/lib/constants";
import { metadata as discoverMetadata } from "../discover/layout";

const { mockGetArticles } = vi.hoisted(() => ({ mockGetArticles: vi.fn() }));
vi.mock("@/lib/mongodb/articles", () => ({ getArticles: mockGetArticles }));

// The filtered Discover URLs declare /discover as their canonical URL.
// Sitemap membership must agree with that metadata, even if the filter has
// live content; publishing a query variant asks search engines to index a
// URL the page itself says is not canonical.
describe("sitemap canonical URLs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetArticles.mockResolvedValue({ articles: [], total: 0 });
  });

  async function entries() {
    const sitemap = (await import("../sitemap")).default;
    return sitemap();
  }

  it("submits /discover exactly once without category or country variants", async () => {
    const urls = (await entries()).map((entry) => entry.url);
    expect(
      urls.filter((url) => url.startsWith(`${BASE_URL}/discover`)),
    ).toEqual([`${BASE_URL}/discover`]);
    expect(urls).toContain(discoverMetadata.alternates?.canonical);
    expect(urls).toContain(`${BASE_URL}/categories`);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("preserves article URLs and publication timestamps", async () => {
    const published_at = "2026-12-27T08:00:00.000Z";
    mockGetArticles.mockResolvedValue({
      articles: [{ id: "article-1", published_at }],
      total: 1,
    });
    expect(await entries()).toContainEqual(
      expect.objectContaining({
        url: getArticleUrl("article-1"),
        lastModified: published_at,
      }),
    );
    expect(mockGetArticles).toHaveBeenCalledWith({
      limit: 200,
      sort: "latest",
    });
  });

  it("still returns canonical static pages when the article read fails", async () => {
    mockGetArticles.mockRejectedValue(new Error("mongo down"));
    const urls = (await entries()).map((entry) => entry.url);
    expect(urls).toContain(BASE_URL);
    expect(
      urls.filter((url) => url.startsWith(`${BASE_URL}/discover`)),
    ).toEqual([`${BASE_URL}/discover`]);
    expect(urls).toContain(`${BASE_URL}/categories`);
  });
});
