import { createContext, useContext } from 'react';

export const ToastContext = createContext(null);

const noop = () => {};
/** Returns `toast({ title, description, tone })`; a no-op outside the provider. */
export function useToast() {
  return useContext(ToastContext) || noop;
}
