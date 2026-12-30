export type Lang = 'en' | 'it';

// Mappa delle pagine: chiave -> URL per lingua (piano §5)
export const routes = {
  home: { en: '/', it: '/it' },
  wine: { en: '/wine-tasting', it: '/it/degustazione-vini' },
  menu: { en: '/menu', it: '/it/menu' },
  table: { en: '/book-a-table', it: '/it/prenota-un-tavolo' },
  findUs: { en: '/find-us', it: '/it/dove-siamo' },
  events: { en: '/private-events', it: '/it/eventi-privati' },
  privacy: { en: '/privacy', it: '/it/privacy' },
  terms: { en: '/booking-terms', it: '/it/condizioni' },
  confirmed: { en: '/booking-confirmed', it: '/it/booking-confirmed' },
  manage: { en: '/manage-booking', it: '/it/gestisci-prenotazione' },
  gift: { en: '/gift', it: '/it/regala' },
  giftCard: { en: '/gift-card', it: '/it/regalo-card' },
  fortFitness: { en: '/fort-fitness', it: '/fort-fitness' }, // pagina riservata agli iscritti Fort Fitness, solo in inglese
  giftTerms: { en: '/gift-terms', it: '/it/condizioni-regalo' },
} as const;
export type RouteKey = keyof typeof routes;

export const t = {
  en: {
    nav: { experiences: 'Experiences', menu: 'Menu', findUs: 'Find us', events: 'Private events', book: 'Book a table' },
    switchLang: 'Italiano',
    tagline: 'Wine, aperitivo and Italian table on St Lucy Street, Valletta.',
    heroTitle: 'From City Gate to St Lucy Street',
    heroText: 'Walk in through City Gate, turn onto one of Valletta\'s oldest streets and you are at our table. Koccio is a small Italian place for wine, aperitivo and long evenings.',
    ctaExperiences: 'See the experiences',
    ctaTable: 'Book a table',
    experiencesTitle: 'Experiences',
    perPerson: 'per person',
    findUsTitle: 'Find us',
    closedSunday: 'Closed on Sunday',
    date: 'Date', time: 'Time', where: 'Where', duration: 'Duration', price: 'Price',
    book: 'Book now',
    footerRights: 'Koccio Limited. All rights reserved.',
  },
  it: {
    nav: { experiences: 'Esperienze', menu: 'Menu', findUs: 'Dove siamo', events: 'Eventi privati', book: 'Prenota un tavolo' },
    switchLang: 'English',
    tagline: 'Vino, aperitivo e tavola italiana in St Lucy Street, La Valletta.',
    heroTitle: 'Da City Gate a St Lucy Street',
    heroText: 'Entri da City Gate, giri in una delle strade più antiche di La Valletta e sei al nostro tavolo. Koccio è un piccolo locale italiano per vino, aperitivo e serate lunghe.',
    ctaExperiences: 'Scopri le esperienze',
    ctaTable: 'Prenota un tavolo',
    experiencesTitle: 'Esperienze',
    perPerson: 'a persona',
    findUsTitle: 'Dove siamo',
    closedSunday: 'Chiuso la domenica',
    date: 'Data', time: 'Orario', where: 'Dove', duration: 'Durata', price: 'Prezzo',
    book: 'Prenota ora',
    footerRights: 'Koccio Limited. Tutti i diritti riservati.',
  },
} as const;
