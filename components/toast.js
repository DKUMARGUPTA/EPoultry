'use client';

import { useCallback, useRef, useState } from 'react';

/** Minimal Material-style toast hook — reuses the global .toast CSS. */
export function useToast() {
  const [msg, setMsg] = useState('');
  const [shown, setShown] = useState(false);
  const timer = useRef(null);

  const show = useCallback((text, ms = 2600) => {
    setMsg(text);
    setShown(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(false), ms);
  }, []);

  const node = <div className={`toast ${shown ? 'show' : ''}`}>{msg}</div>;
  return { show, toast: node };
}
