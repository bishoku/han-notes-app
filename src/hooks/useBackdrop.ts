import { useRef } from 'react';
import type { HTMLAttributes } from 'react';

// A click can be retargeted to the backdrop when a selection ends outside.
export function useBackdrop(close?: () => void): HTMLAttributes<HTMLDivElement> {
  const start = useRef<{id:number; x:number; y:number} | null>(null);
  const ready = useRef(false);
  return {
    onPointerDown(e) {
      ready.current = false;
      start.current = e.target === e.currentTarget && e.isPrimary && e.button === 0
        ? {id:e.pointerId, x:e.clientX, y:e.clientY} : null;
    },
    onPointerMove(e) {
      const p = start.current;
      if (p && Math.hypot(e.clientX-p.x,e.clientY-p.y) >= 5) start.current = null;
    },
    onPointerCancel() { start.current = null; ready.current = false; },
    onPointerUp(e) {
      const p = start.current;
      start.current = null;
      ready.current = p?.id === e.pointerId && e.target === e.currentTarget &&
        Math.hypot(e.clientX-p.x,e.clientY-p.y) < 5;
    },
    onClick(e) {
      if (ready.current && e.target === e.currentTarget) close?.();
      ready.current = false;
    },
  };
}
