export type DataSource = 'mock' | 'api';

/** `mock` (padrão) enquanto o backend não existe; `api` usa o backend real. */
export const DATA_SOURCE: DataSource =
  process.env.NEXT_PUBLIC_DATA_SOURCE === 'api' ? 'api' : 'mock';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3101';

/** Só desenvolvimento local: entra sozinho como o dono fictício (backend precisa estar em development). */
export const DEV_AUTOLOGIN = process.env.NEXT_PUBLIC_DEV_AUTOLOGIN === 'true';

export const GOOGLE_MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? '';
export const GOOGLE_MAPS_MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID ?? '';

export const isMock = () => DATA_SOURCE === 'mock';

/** Só modo mock: `maps_scraper` liga o cenário da coleta do Google Maps na Prospecção (lido no build). */
export const MOCK_PROSPECTING_SOURCE =
  process.env.NEXT_PUBLIC_MOCK_PROSPECTING_SOURCE === 'maps_scraper' ? 'maps_scraper' : null;
