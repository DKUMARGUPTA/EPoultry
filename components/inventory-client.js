'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/toast';

const KINDS = [
  { value: 'FEED', label: 'Feed', unit: 'GRAM' },
  { value: 'MEDICINE', label: 'Medicine', unit: 'TABLET' },
  { value: 'VACCINE', label: 'Vaccine', unit: 'DOSE' },
];
const UNITS = ['GRAM', 'DOSE', 'TABLET', 'PIECE'];

export function PurchaseForm() {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ kind: 'FEED', itemCode: '', itemName: '', unit: 'GRAM', qty: '', totalCost: '', supplierName: '', lotNo: '', expiryDate: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const needsExpiry = form.kind === 'MEDICINE' || form.kind === 'VACCINE';

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(''); setOkMsg('');
    // FEED is weighed in kg on the farm but stored in grams (base units) — the
    // ×1000 conversion happens ONCE here, at the UI boundary.
    const isFeed = form.kind === 'FEED';
    const qtyBase = isFeed ? Math.round(parseFloat(form.qty || '0') * 1000) : parseInt(form.qty, 10);
    const payload = { ...form, qty: qtyBase };
    const res = await fetch('/api/inventory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to save');
    setForm({ ...form, itemCode: '', itemName: '', qty: '', totalCost: '', supplierName: '', lotNo: '', expiryDate: '' });
    setOkMsg(data.posted === false ? 'Stock recorded (nil cost — no ledger posting)' : 'Purchase recorded and posted to the ledger');
    show('Purchase recorded');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field">
          <label>Kind</label>
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, unit: KINDS.find((k) => k.value === e.target.value)?.unit || form.unit })}>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>
        <div className="field"><label>Item code</label><input value={form.itemCode} onChange={set('itemCode')} placeholder="e.g. FEED-STARTER" required /></div>
        <div className="field"><label>Item name</label><input value={form.itemName} onChange={set('itemName')} placeholder="e.g. Starter crumbles" required /></div>
      </div>
      <div className="row mt8">
        <div className="field">
          <label>Unit</label>
          <select value={form.unit} onChange={set('unit')}>
            {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
        <div className="field"><label>{form.kind === 'FEED' ? 'Quantity (kg)' : 'Quantity (base units)'}</label><input type="number" min="0" step={form.kind === 'FEED' ? '0.01' : '1'} value={form.qty} onChange={set('qty')} placeholder={form.kind === 'FEED' ? 'e.g. 25 (kg)' : 'doses / tablets / pieces'} required /></div>
        <div className="field"><label>Total cost (₹, this lot)</label><input value={form.totalCost} onChange={set('totalCost')} placeholder="e.g. 812.50 — blank = nil cost" /></div>
      </div>
      <div className="row mt8">
        <div className="field"><label>Supplier</label><input value={form.supplierName} onChange={set('supplierName')} placeholder="optional" /></div>
        <div className="field"><label>Lot / batch no.</label><input value={form.lotNo} onChange={set('lotNo')} placeholder="optional" /></div>
        <div className="field"><label>Expiry {needsExpiry ? '(required)' : '(optional)'}</label><input type="date" value={form.expiryDate} onChange={set('expiryDate')} required={needsExpiry} /></div>
      </div>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Saving…' : 'Record Purchase'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {okMsg && !err && <p className="muted" style={{ color: '#188038', marginTop: 8 }}>{okMsg}</p>}
      {toast}
    </form>
  );
}

export function MoveForm({ lots }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ lotId: '', kind: 'OUT', qty: '', memo: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/inventory/moves', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, lotId: parseInt(form.lotId, 10) }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to record move');
    setForm({ ...form, qty: '', memo: '' });
    show(`${form.kind} recorded`);
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field" style={{ flex: 2 }}>
          <label>Lot</label>
          <select value={form.lotId} onChange={set('lotId')} required>
            <option value="">Select a lot with stock…</option>
            {lots.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Move type</label>
          <select value={form.kind} onChange={set('kind')}>
            <option value="OUT">OUT — used / consumed</option>
            <option value="WASTE">WASTE — expired / spoiled / broken</option>
            <option value="ADJUST">ADJUST — physical-count correction</option>
          </select>
        </div>
      </div>
      <div className="row mt8">
        <div className="field">
          <label>Quantity {form.kind === 'ADJUST' ? '(+ found / − missing)' : ''}</label>
          <input type="number" value={form.qty} onChange={set('qty')} placeholder={form.kind === 'ADJUST' ? 'e.g. -200 or 200' : 'e.g. 500'} required />
        </div>
        <div className="field" style={{ flex: 2 }}>
          <label>Reason / memo (required)</label>
          <input value={form.memo} onChange={set('memo')} placeholder={form.kind === 'WASTE' ? 'e.g. 2 expired vials discarded' : form.kind === 'ADJUST' ? 'e.g. physical count 12 Oct' : 'e.g. brooder A top-up'} required />
        </div>
      </div>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Saving…' : `Record ${form.kind}`}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}
