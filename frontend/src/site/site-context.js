import { createContext, useContext } from 'react';

export const SiteContext = createContext({ site: null, loading: false, error: null, retry: () => {} });

/** Public site information from GET /api/v1/public/site (may be null). */
export function useSite() {
  return useContext(SiteContext);
}
