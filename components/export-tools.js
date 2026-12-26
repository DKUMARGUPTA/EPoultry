'use client';

import { useState } from 'react';

/** Build + download a CSV from an array of row objects (client-side, zero backend). */
export function ExportCsv({ filename = 'export.csv', rows = [], label = 'Export CSV' }) {
  function download() {
    if (!rows.length) return;
    const headers = Object.keys(rows[0]);
    const esc = (v) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <button className="btn b-ghost sm no-print" onClick={download} disabled={!rows.length}>
      {label}
    </button>
  );
}

/** Trigger the browser print dialog (client component). */
export function PrintButton({ label = 'Print / Save PDF' }) {
  return (
    <button className="btn b-blue sm no-print" onClick={() => window.print()}>
      {label}
    </button>
  );
}

/** Share a text summary via WhatsApp (mobile deep-link) or clipboard fallback. */
export function ShareWhatsApp({ text, label = 'Share via WhatsApp' }) {
  const [msg, setMsg] = useState('');
  function share() {
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    const win = window.open(url, '_blank');
    if (!win) {
      navigator.clipboard?.writeText(text).then(
        () => setMsg('Copied to clipboard — paste it in WhatsApp.'),
        () => setMsg('Could not open WhatsApp — copy the text from the report.')
      );
      setTimeout(() => setMsg(''), 4000);
    }
  }
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      <button className="btn b-green sm no-print" onClick={share}>{label}</button>
      {msg && <span className="muted">{msg}</span>}
    </span>
  );
}
