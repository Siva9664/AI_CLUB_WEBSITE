import { useMemo } from 'react';
import { useResource } from '../lib/useResource';
import { SiteContext } from './site-context';

export function SiteProvider({ children }) {
  const { data, error, loading, retry } = useResource('/public/site');
  const value = useMemo(() => ({ site: data, error, loading, retry }), [data, error, loading, retry]);
  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>;
}
