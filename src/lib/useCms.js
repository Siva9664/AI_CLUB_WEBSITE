import { useEffect, useState } from 'react';
import { get } from './api';

export function usePublishedContent({ page,type } = {}) {
  const [items,setItems] = useState([]);
  const [loading,setLoading] = useState(true);
  useEffect(() => {
    const params = new URLSearchParams();
    if (page) params.set('page',page);
    if (type) params.set('type',type);
    let active = true;
    get('/api/public/content?'+params)
      .then(data => { if (active) setItems(data.items); })
      .catch(() => { if (active) setItems([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  },[page,type]);
  return { items,loading };
}

export function usePublicSettings() {
  const [settings,setSettings] = useState({});
  useEffect(() => {
    let active = true;
    get('/api/public/settings').then(data => { if (active) setSettings(data.settings); }).catch(() => {});
    return () => { active = false; };
  },[]);
  return settings;
}

const allowedPublicPaths = new Set(['/','/gallery','/news','/about','/events','/achievements','/guests','/contact','/chat','/login']);

export function safeInternalLinks(value, fallback=[]) {
  if (!Array.isArray(value)) return fallback;
  const items=value.filter(item=>item&&typeof item.label==='string'&&item.label.trim()&&typeof item.to==='string'&&allowedPublicPaths.has(item.to));
  return items.length ? items.slice(0,12).map(item=>({label:item.label.trim().slice(0,40),to:item.to})) : fallback;
}

export function safeExternalLinks(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(item=>item&&typeof item.label==='string'&&typeof item.url==='string')
    .map(item=>({label:item.label.trim().slice(0,40),url:item.url.trim()}))
    .filter(item=>{try{return new URL(item.url).protocol==='https:';}catch{return false;}}).slice(0,8);
}
