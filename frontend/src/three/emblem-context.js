import { createContext, useContext } from 'react';

/** Section emblem registry: { register(slot) → unregister, live } (see EmblemLayer.jsx). */
export const EmblemContext = createContext(null);
export const useEmblems = () => useContext(EmblemContext);
