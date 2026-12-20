import { useEffect, useState } from 'react';
import { useUiStore } from '@/store/uiStore';
import { cards, subscribeHome } from './cache';
import type { Summary } from './summary';
export function useLabel() {
  const tr = useUiStore((s) => s.language) === 'tr';
  return (a: string, b: string) => (tr ? a : b);
}
export function useCards(id?: string) {
  const [data, set] = useState<Summary[]>([]);
  const [error, fail] = useState(false);
  useEffect(() => {
    let token = 0;
    const failed = () => fail(true);
    const load = () => {
      const n = ++token;
      cards(id).then((all) => {
        if (token === n) set(all);
      }, failed);
    };
    load();
    const off = subscribeHome(load);
    window.addEventListener('han:summary-error', failed);
    return () => {
      token++;
      off();
      window.removeEventListener('han:summary-error', failed);
    };
  }, [id]);
  return { data, error };
}
