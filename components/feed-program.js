'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/toast';
import { FEED_PRESETS, FEED_TYPES } from '@/lib/feed';

/**
 * Feed program editor — preset buttons + custom phase builder.
 * The farmer's own practice (PS 10 vs 14 days, 3-phase economy…) is fully editable.
 */
export function FeedProgramEditor({ flockId, programIsPreset }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [rows, setRows] = useState(null); // null = use preset buttons

  const defaultRows = [
    { feedType: 'Pre-Starter', days: 10, name: '', note: '', last: false },
    { feedType: 'Starter', days: 14, name: '', note: '', last: false },
    { feedType: 'Grower', days: 11, name: '', note: '', last: false },
    { feedType: 'Finisher', days: null, name: '', note: '', last: true },
  ];

  async function save(body) {
    setBusy(true); setErr('');
    const res = await fetch(`/api/flocks/${flockId}/feed-program`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to save feed program');
    setRows(null);
    show('Feed program updated');
    router.refresh();
  }

  function startCustom() {
    if (rows == null) setRows(defaultRows.map((r) => ({ ...r })));
  }

  const upd = (i, k, v) => setRows(rows.map((r, x) => (x === i ? { ...r, [k]: v } : r)));

  function markLast(i) {
    setRows(rows.map((r, x) => ({ ...r, last: x === i, days: x === i ? null : r.days })));
  }

  // computed day windows for preview
  function windows(rs) {
    let s = 1;
    return rs.map((r) => {
      const startDay = s;
      const endDay = r.last || r.days == null ? null : s + Math.max(1, parseInt(r.days) || 1) - 1;
      if (endDay != null) s = endDay + 1;
      return { ...r, startDay, endDay };
    });
  }

  return (
    <div className="no-print" style={{ marginTop: 10 }}>
      {!rows && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span className="muted" style={{ fontSize: 12 }}>Change program:</span>
          {FEED_PRESETS.map((p) => (
            <button key={p.id} className="btn b-ghost sm" title={p.desc} disabled={busy} onClick={() => save({ preset: p.id })}>{p.label}</button>
          ))}
          <button className="btn b-blue sm" disabled={busy} onClick={startCustom}>Custom program…</button>
        </div>
      )}

      {rows && (
        <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px', background: '#f8f9fa' }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
            Set how many days each feed is used — day windows are calculated automatically. The last phase runs until sale.
          </div>
          {windows(rows).map((r, i) => (
            <div key={i} className="row" style={{ alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
              <select value={r.feedType} onChange={(e) => upd(i, 'feedType', e.target.value)} style={{ width: 150 }}>
                {FEED_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <input type="text" placeholder="Brand / label (optional)" value={r.name || ''} onChange={(e) => upd(i, 'name', e.target.value)} style={{ width: 160 }} />
              {r.last
                ? <span className="chip green">till sale (day {r.startDay}+)</span>
                : (
                  <>
                    <label className="muted" style={{ fontSize: 11 }}>days:</label>
                    <input type="number" min="1" max="60" value={r.days ?? ''} onChange={(e) => upd(i, 'days', e.target.value)} style={{ width: 70 }} />
                    <span className="chip grey">day {r.startDay}–{r.endDay}</span>
                  </>
                )}
              <input type="text" placeholder="note (optional)" value={r.note || ''} onChange={(e) => upd(i, 'note', e.target.value)} style={{ flex: 1, minWidth: 120 }} />
              {!r.last && <button className="btn b-ghost sm" onClick={() => markLast(i)} title="End the program here — this feed runs till sale">Till sale</button>}
              {rows.length > 1 && <button className="btn b-ghost sm" onClick={() => setRows(rows.filter((_, x) => x !== i))}>✕</button>}
            </div>
          ))}
          {rows.length < 6 && <button className="btn b-ghost sm" onClick={() => setRows([...rows.slice(0, -1).map((r, i) => ({ ...r, last: false, days: r.days ?? 10 })), { feedType: 'Finisher', days: null, name: '', note: '', last: true }])}>+ Add phase</button>}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn b-green sm" disabled={busy} onClick={() => save({ phases: rows })}>{busy ? 'Saving…' : 'Save Program'}</button>
            <button className="btn b-ghost sm" disabled={busy} onClick={() => setRows(null)}>Cancel</button>
            {err && <span className="muted" style={{ color: '#d93025' }}>{err}</span>}
          </div>
        </div>
      )}
      {toast}
    </div>
  );
}
