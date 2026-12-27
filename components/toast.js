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

  // Render nothing while hidden — keeps the DOM free of orphan dark pills
  // (an always-mounted .toast paints as a stray black box in screenshots
  // and on odd window sizes because it is only hidden via transform).
  const node = shown ? <div className="toast show" role="status" aria-live="polite">{msg}</div> : null;
  return { show, toast: node };
}
