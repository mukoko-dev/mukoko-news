/**
 * The interests a reader can pick, the same 40 in every Mukoko app.
 *
 * The one list is `engagement.interestCategories`, served by the Servers API at
 * `/v1/news/categories`. This copy is what the picker shows until that answers,
 * and for good when it does not (the same role `STATIC_COUNTRIES` has): a
 * reader must always be able to choose. Its slugs are what
 * `identity.persons.interests` and an article's
 * `engagement.interest_categories` hold, so they are never renamed here.
 *
 * Not to be confused with `getCategories()`, which is what the newsroom
 * published in the last month. That is right for the navigation and wrong for a
 * picker: it held 24 of the 40, so an interest picked in Mukoko Events could be
 * saved on a reader's account and missing from this app's list.
 */
export interface Interest {
  slug: string
  name: string
  group: string | null
}

export const STATIC_INTERESTS: Interest[] = [
  { slug: 'technology', name: 'Technology', group: 'Technology & Innovation' },
  { slug: 'ai-machine-learning', name: 'AI & Machine Learning', group: 'Technology & Innovation' },
  { slug: 'crypto-web3', name: 'Crypto & Web3', group: 'Technology & Innovation' },
  { slug: 'business', name: 'Business', group: 'Business & Economy' },
  { slug: 'fintech-mobile-money', name: 'Fintech & Mobile Money', group: 'Business & Economy' },
  { slug: 'agriculture', name: 'Agriculture', group: 'Business & Economy' },
  { slug: 'investment', name: 'Investment', group: 'Business & Economy' },
  { slug: 'real-estate', name: 'Real Estate', group: 'Business & Economy' },
  { slug: 'music', name: 'Music', group: 'Entertainment & Media' },
  { slug: 'film-tv', name: 'Film & TV', group: 'Entertainment & Media' },
  { slug: 'gaming-esports', name: 'Gaming & Esports', group: 'Entertainment & Media' },
  { slug: 'celebrity-pop-culture', name: 'Celebrity & Pop Culture', group: 'Entertainment & Media' },
  { slug: 'football', name: 'Football', group: 'Sports' },
  { slug: 'other-sports', name: 'Other Sports', group: 'Sports' },
  { slug: 'fitness-wellness', name: 'Fitness & Wellness', group: 'Sports' },
  { slug: 'african-culture', name: 'African Culture', group: 'Culture & Society' },
  { slug: 'fashion-style', name: 'Fashion & Style', group: 'Culture & Society' },
  { slug: 'food-cuisine', name: 'Food & Cuisine', group: 'Culture & Society' },
  { slug: 'travel-tourism', name: 'Travel & Tourism', group: 'Culture & Society' },
  { slug: 'politics-governance', name: 'Politics & Governance', group: 'News & Current Affairs' },
  { slug: 'world-news', name: 'World News', group: 'News & Current Affairs' },
  { slug: 'local-news', name: 'Local News', group: 'News & Current Affairs' },
  { slug: 'education', name: 'Education', group: 'Education & Knowledge' },
  { slug: 'science-research', name: 'Science & Research', group: 'Education & Knowledge' },
  { slug: 'history', name: 'History', group: 'Education & Knowledge' },
  { slug: 'languages-learning', name: 'Languages & Learning', group: 'Education & Knowledge' },
  { slug: 'relationships-family', name: 'Relationships & Family', group: 'Lifestyle' },
  { slug: 'parenting', name: 'Parenting', group: 'Lifestyle' },
  { slug: 'spirituality-faith', name: 'Spirituality & Faith', group: 'Lifestyle' },
  { slug: 'visual-arts', name: 'Visual Arts', group: 'Creative Arts' },
  { slug: 'literature-books', name: 'Literature & Books', group: 'Creative Arts' },
  { slug: 'comedy-humour', name: 'Comedy & Humour', group: 'Creative Arts' },
  { slug: 'environment-climate', name: 'Environment & Climate', group: 'Environment' },
  { slug: 'diaspora-migration', name: 'Diaspora & Migration', group: 'Culture & Society' },
  { slug: 'housing-urban-development', name: 'Housing & Urban Development', group: 'Business & Economy' },
  { slug: 'wildlife-conservation', name: 'Wildlife & Conservation', group: 'Environment' },
  { slug: 'automotive-transport', name: 'Automotive & Transport', group: 'Lifestyle' },
  { slug: 'mental-health-wellness', name: 'Mental Health & Wellness', group: 'Lifestyle' },
  { slug: 'african-identity', name: 'African Identity', group: 'Culture & Society' },
  { slug: 'maker-culture-diy', name: 'Maker Culture & DIY', group: 'Creative Arts' },
]

const NAMES = new Map(STATIC_INTERESTS.map((i) => [i.slug, i.name]))

/** The interest's own name (`Politics & Governance`), or null for a slug that is not one. */
export function interestName(slug: string): string | null {
  return NAMES.get(slug) ?? null
}
