// Site-wide details.
export const SITE = {
  name: 'Okeat',
  /** the public address of the site once it's online, e.g. https://okeat.co.il */
  url: process.env.NEXT_PUBLIC_SITE_URL ?? (process.env.NODE_ENV === 'production' ? 'https://okeat.vercel.app' : 'http://localhost:3000'),
  /** date the legal pages were last updated */
  updated: '19.12.2026',
  /** public contact email for privacy and accessibility requests (the law asks for a direct way to reach you). Leave '' to hide it. */
  email: 'okeat.site@gmail.com',
};

/** Where Okeat was featured. Each text is [Hebrew, English]. */
export const PRESS = [
  {
    id: 'r13',
    outlet: ['רשת 13', 'Reshet 13'],
    kind: ['📺 ראיון חי בטלוויזיה', '📺 Live TV interview'],
    title: ['ב״פותחים יום״ עם אלעד זוהר: מה זה Okeat, איך נולד הרעיון ולימודים בתקופת ה־AI', 'On "Potchim Yom" with Elad Zohar: what Okeat is, how the idea started and studying in the AI era'],
    cta: ['לצפייה בראיון', 'Watch the interview'],
    href: 'https://noyaadivi.github.io/noya-website/#press',
  },
  {
    id: 'kan',
    outlet: ['כאן 11', 'Kan 11'],
    kind: ['📺 ראיון חי בטלוויזיה', '📺 Live TV interview'],
    title: ['בתוכנית של שרון ואורי: איך נולד Okeat ואיך הוא נבנה', "On Sharon and Ori's show: how Okeat started and how it was built"],
    cta: ['לצפייה בראיון', 'Watch the interview'],
    href: 'https://noyaadivi.github.io/noya-website/#press',
  },
  {
    id: 'mako',
    outlet: ['mako', 'mako'],
    kind: ['📰 כתבה', '📰 Article'],
    title: ['נויה רוצה לפתור את הבעיה הכי גדולה כשיוצאים למסעדות', 'Noya wants to solve the biggest problem of eating out'],
    cta: ['לקריאת הכתבה', 'Read the article'],
    href: 'https://www.mako.co.il/nexter-news/Article-8ef77a1ce2712a1027.htm',
  },
  {
    id: 'ih',
    outlet: ['ישראל היום', 'Israel Hayom'],
    kind: ['📰 כתבה', '📰 Article'],
    title: ['הווייז של המסעדות: האתר הישראלי החדש שיחסוך לכם כאב ראש', 'The Waze of restaurants: the new Israeli site that will save you a headache'],
    cta: ['לקריאת הכתבה', 'Read the article'],
    href: 'https://www.israelhayom.co.il/food/food-news/article/22078734',
  },
] as const;
