'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/toast';

const post = async (url, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
};

// ---------- Parties ----------
export function PartyForm() {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ kind: 'VENDOR', name: '', phone: '', gstin: '', address: '', openingBalance: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const { ok, data } = await post('/api/parties', form);
    setBusy(false);
    if (!ok) return setErr(data.error || 'Failed to save party');
    setForm({ kind: form.kind, name: '', phone: '', gstin: '', address: '', openingBalance: '', notes: '' });
    show('Party added');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field">
          <label>Kind</label>
          <select value={form.kind} onChange={set('kind')}>
            <option value="VENDOR">Vendor — we buy from them</option>
            <option value="FARMER">Farmer — settlement payable</option>
            <option value="OTHER">Other — no ledger postings yet</option>
          </select>
        </div>
        <div className="field"><label>Name</label><input value={form.name} onChange={set('name')} placeholder="e.g. Sri Sai Feeds" required /></div>
        <div className="field"><label>Phone</label><input value={form.phone} onChange={set('phone')} placeholder="optional" /></div>
      </div>
      <div className="row mt8">
        <div className="field"><label>GSTIN</label><input value={form.gstin} onChange={set('gstin')} placeholder="optional — 15 chars" /></div>
        <div className="field" style={{ flex: 2 }}><label>Opening balance (₹)</label><input value={form.openingBalance} onChange={set('openingBalance')} placeholder="positive = we owe them · negative = they owe us (explicit advance)" /></div>
      </div>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Saving…' : 'Add Party'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}

// ---------- Bills ----------
export function BillForm({ parties }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ partyId: '', billNo: '', date: '', dueDate: '', description: '', qty: '1', unitPrice: '', tax: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const { ok, data } = await post('/api/bills', {
      partyId: parseInt(form.partyId, 10),
      billNo: form.billNo,
      date: form.date || undefined,
      dueDate: form.dueDate || undefined,
      lines: [{ description: form.description, qty: Number(form.qty || '1'), unitPrice: form.unitPrice, tax: form.tax }],
      notes: form.notes,
    });
    setBusy(false);
    if (!ok) return setErr(data.error || 'Failed to save bill');
    setForm({ ...form, billNo: '', description: '', qty: '1', unitPrice: '', tax: '', notes: '' });
    show('Bill recorded');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field" style={{ flex: 2 }}>
          <label>Party</label>
          <select value={form.partyId} onChange={set('partyId')} required>
            <option value="">Select a party…</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.kind})</option>)}
          </select>
        </div>
        <div className="field"><label>Vendor bill no.</label><input value={form.billNo} onChange={set('billNo')} placeholder="their invoice number" /></div>
      </div>
      <div className="row mt8">
        <div className="field" style={{ flex: 2 }}><label>Description</label><input value={form.description} onChange={set('description')} placeholder="e.g. Starter feed 25 kg bag" required /></div>
        <div className="field"><label>Qty</label><input type="number" min="0" step="any" value={form.qty} onChange={set('qty')} required /></div>
        <div className="field"><label>Unit price (₹)</label><input value={form.unitPrice} onChange={set('unitPrice')} placeholder="e.g. 1250.00" required /></div>
        <div className="field"><label>Tax (₹)</label><input value={form.tax} onChange={set('tax')} placeholder="GST if any" /></div>
      </div>
      <div className="row mt8">
        <div className="field"><label>Bill date</label><input type="date" value={form.date} onChange={set('date')} /></div>
        <div className="field"><label>Due date</label><input type="date" value={form.dueDate} onChange={set('dueDate')} /></div>
        <div className="field" style={{ flex: 2 }}><label>Notes</label><input value={form.notes} onChange={set('notes')} placeholder="optional" /></div>
      </div>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Saving…' : 'Record Bill'}</button>
      <p className="muted mt8">Bills track what is owed. The ledger posting for goods happens at stock-in; service bills reach the ledger through a voucher in Books.</p>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}

// ---------- Payments (with per-bill allocation) ----------
export function PaymentForm({ parties }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ partyId: '', direction: 'OUT', amount: '', mode: 'UPI', refNo: '', date: '', notes: '' });
  const [openBills, setOpenBills] = useState([]);
  const [allocs, setAllocs] = useState({}); // billId -> rupee string
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    if (!form.partyId) { setOpenBills([]); setAllocs({}); return; }
    let live = true;
    fetch(`/api/bills?partyId=${form.partyId}`)
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        const open = (d.bills || []).filter((b) => b.outstandingPaise > 0);
        setOpenBills(open);
        setAllocs({});
      })
      .catch(() => {});
    return () => { live = false; };
  }, [form.partyId]);

  function autoFill() {
    // Oldest-first fill suggestion (client convenience — the API re-validates).
    let left = Math.round(parseFloat(form.amount || '0') * 100);
    const next = {};
    for (const b of openBills) {
      if (left <= 0) break;
      const use = Math.min(b.outstandingPaise, left);
      next[b.id] = (use / 100).toFixed(2);
      left -= use;
    }
    setAllocs(next);
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const allocations = Object.entries(allocs)
      .filter(([, v]) => v !== '' && Number(v) > 0)
      .map(([billId, v]) => ({ billId: parseInt(billId, 10), amountPaise: Math.round(Number(v) * 100) }));
    const { ok, data } = await post('/api/payments', {
      partyId: parseInt(form.partyId, 10),
      direction: form.direction,
      amount: form.amount,
      mode: form.mode,
      refNo: form.refNo,
      date: form.date || undefined,
      notes: form.notes,
      allocations,
    });
    setBusy(false);
    if (!ok) return setErr(data.error || 'Failed to record payment');
    setForm({ ...form, amount: '', refNo: '', notes: '' });
    setAllocs({});
    show('Payment recorded');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field" style={{ flex: 2 }}>
          <label>Party</label>
          <select value={form.partyId} onChange={set('partyId')} required>
            <option value="">Select a party…</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.kind})</option>)}
          </select>
        </div>
        <div className="field">
          <label>Direction</label>
          <select value={form.direction} onChange={set('direction')}>
            <option value="OUT">OUT — we pay them</option>
            <option value="IN">IN — we receive (recovery)</option>
          </select>
        </div>
        <div className="field"><label>Amount (₹)</label><input value={form.amount} onChange={set('amount')} required /></div>
        <div className="field">
          <label>Mode</label>
          <select value={form.mode} onChange={set('mode')}>
            <option value="UPI">UPI</option><option value="CASH">Cash</option><option value="BANK">Bank</option><option value="CHEQUE">Cheque</option>
          </select>
        </div>
        <div className="field"><label>Ref no.</label><input value={form.refNo} onChange={set('refNo')} placeholder="txn / cheque no." /></div>
      </div>
      {form.partyId && (
        <div className="mt8" style={{ background: '#f8f9fa', border: '1px solid var(--border)', borderRadius: 10, padding: 12 }}>
          <div className="flex-between"><b style={{ fontSize: 12.5 }}>Allocate against open bills</b><button type="button" className="btn b-grey sm" onClick={autoFill}>Auto-fill oldest first</button></div>
          {openBills.length === 0 && <p className="muted mt8" style={{ fontSize: 12 }}>No open bills for this party — a payment must settle specific bills (advances are explicit opening balances on the party).</p>}
          {openBills.map((b) => (
            <div key={b.id} className="row mt8" style={{ alignItems: 'center' }}>
              <span style={{ fontSize: 12, flex: 2 }}>#{b.id} {b.billNo || ''} · {new Date(b.date).toLocaleDateString('en-IN')} · total ₹{(b.totalPaise / 100).toFixed(2)} · outstanding <b>₹{(b.outstandingPaise / 100).toFixed(2)}</b></span>
              <input style={{ maxWidth: 140 }} value={allocs[b.id] || ''} onChange={(e) => setAllocs({ ...allocs, [b.id]: e.target.value })} placeholder="₹ to settle" />
            </div>
          ))}
        </div>
      )}
      <button className="btn b-green mt8" disabled={busy || !form.partyId}>{busy ? 'Saving…' : 'Record Payment'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}

// ---------- Farmer settlement ----------
export function SettlementForm({ flocks, farmers }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ flockId: '', partyId: '' });
  const [components, setComponents] = useState([{ side: 'CREDIT', accountCode: '', description: '', amount: '' }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setComp = (i, k) => (e) => setComponents(components.map((c, j) => (j === i ? { ...c, [k]: e.target.value } : c)));

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(''); setOkMsg('');
    const { ok, data } = await post('/api/settlements', {
      flockId: parseInt(form.flockId, 10),
      partyId: parseInt(form.partyId, 10),
      components: components.filter((c) => c.accountCode && c.amount).map((c) => ({ ...c, amount: c.amount })),
    });
    setBusy(false);
    if (!ok) return setErr(data.error || 'Settlement failed');
    setOkMsg(`Settlement posted — journal entry #${data.entryId}. Payment to the farmer flows through Parties → record a payment.`);
    show('Settlement posted');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field" style={{ flex: 2 }}>
          <label>Flock (settlement at close)</label>
          <select value={form.flockId} onChange={set('flockId')} required>
            <option value="">Select a flock…</option>
            {flocks.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: 2 }}>
          <label>Farmer</label>
          <select value={form.partyId} onChange={set('partyId')} required>
            <option value="">Select a FARMER party…</option>
            {farmers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
      <p className="muted mt8" style={{ fontSize: 12 }}>
        Every day of the flock must have a daily entry — missing days block the settlement (absent ≠ zero). Components: <b>DEBIT</b> = charge recoverable from the settlement (integration cost, recoveries); <b>CREDIT</b> = payable to the farmer (bird share, incentive). Accounts come from the chart of accounts — the settlement formula itself is yours.
      </p>
      {components.map((c, i) => (
        <div className="row mt8" key={i}>
          <div className="field">
            <label>Side</label>
            <select value={c.side} onChange={setComp(i, 'side')}>
              <option value="CREDIT">CREDIT — payable to farmer</option>
              <option value="DEBIT">DEBIT — charge / recovery</option>
            </select>
          </div>
          <div className="field" style={{ flex: 2 }}>
            <label>Account</label>
            <select value={c.accountCode} onChange={setComp(i, 'accountCode')} required>
              <option value="">Chart of accounts…</option>
              {(c.side === 'DEBIT'
                ? [['5010', '5010 Chick Cost'], ['5020', '5020 Feed Cost'], ['5030', '5030 Medicine Cost'], ['5040', '5040 Vaccine Cost'], ['5050', '5050 Labour'], ['5060', '5060 Litter & Utilities'], ['5070', '5070 Mortality Loss'], ['5900', '5900 Other Expense']]
                : [['4010', '4010 Egg Sales'], ['4020', '4020 Bird Sales (live)'], ['4030', '4030 Manure Sales'], ['4900', '4900 Other Income']]
              ).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="field" style={{ flex: 2 }}><label>Description</label><input value={c.description} onChange={setComp(i, 'description')} placeholder="e.g. bird share @ ₹8.50/kg" /></div>
          <div className="field"><label>Amount (₹)</label><input value={c.amount} onChange={setComp(i, 'amount')} placeholder="e.g. 48500.00" /></div>
        </div>
      ))}
      <button type="button" className="btn b-grey sm mt8" onClick={() => setComponents([...components, { side: 'CREDIT', accountCode: '', description: '', amount: '' }])}>+ Add component</button>
      <button className="btn b-green mt8" disabled={busy || !form.flockId || !form.partyId}>{busy ? 'Posting…' : 'Post Settlement'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {okMsg && !err && <p className="muted" style={{ color: '#188038', marginTop: 8 }}>{okMsg}</p>}
      {toast}
    </form>
  );
}

// ---------- Voucher (manual journal entry, Books page) ----------
const VOUCHER_ACCOUNTS = [
  ['1010', '1010 Cash-in-hand'], ['1020', '1020 Bank'], ['1100', '1100 Feed Inventory'], ['1110', '1110 Medicine Inventory'],
  ['1120', '1120 Vaccine Inventory'], ['1130', '1130 Eggs Inventory'], ['1200', '1200 Farmer Receivable (advance)'],
  ['2010', '2010 Farmer Payable'], ['2020', '2020 Vendor Payable'], ['2100', '2100 GST Output'], ['2200', '2200 Owner Capital Drawings'],
  ['3010', '3010 Owner Capital'], ['4010', '4010 Egg Sales'], ['4020', '4020 Bird Sales (live)'], ['4030', '4030 Manure Sales'], ['4900', '4900 Other Income'],
  ['5010', '5010 Chick Cost'], ['5020', '5020 Feed Cost'], ['5030', '5030 Medicine Cost'], ['5040', '5040 Vaccine Cost'],
  ['5050', '5050 Labour'], ['5060', '5060 Litter & Utilities'], ['5070', '5070 Mortality Loss'], ['5900', '5900 Other Expense'],
];

export function VoucherForm() {
  const router = useRouter();
  const { show, toast } = useToast();
  const [memo, setMemo] = useState('');
  const [date, setDate] = useState('');
  const [lines, setLines] = useState([
    { accountCode: '', debit: '', credit: '', memo: '' },
    { accountCode: '', debit: '', credit: '', memo: '' },
  ]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const setLine = (i, k) => (e) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: e.target.value } : l)));

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const { ok, data } = await post('/api/ledger/vouchers', { memo, date: date || undefined, lines: lines.filter((l) => l.accountCode) });
    setBusy(false);
    if (!ok) return setErr(data.error || 'Voucher failed');
    setMemo(''); setDate('');
    setLines([{ accountCode: '', debit: '', credit: '', memo: '' }, { accountCode: '', debit: '', credit: '', memo: '' }]);
    show(`Voucher posted — entry #${data.entryId}`);
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field" style={{ flex: 3 }}><label>Memo — what happened</label><input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="e.g. Labour paid in cash for shed 2" required /></div>
        <div className="field"><label>Date</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      {lines.map((l, i) => (
        <div className="row mt8" key={i}>
          <div className="field" style={{ flex: 2 }}>
            <label>Account</label>
            <select value={l.accountCode} onChange={setLine(i, 'accountCode')}>
              <option value="">Chart of accounts…</option>
              {VOUCHER_ACCOUNTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
          <div className="field"><label>Debit ₹</label><input value={l.debit} onChange={setLine(i, 'debit')} placeholder="0.00" /></div>
          <div className="field"><label>Credit ₹</label><input value={l.credit} onChange={setLine(i, 'credit')} placeholder="0.00" /></div>
          <div className="field" style={{ flex: 2 }}><label>Line memo</label><input value={l.memo} onChange={setLine(i, 'memo')} /></div>
        </div>
      ))}
      <button type="button" className="btn b-grey sm mt8" onClick={() => setLines([...lines, { accountCode: '', debit: '', credit: '', memo: '' }])}>+ Add leg</button>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Posting…' : 'Post Voucher'}</button>
      <p className="muted mt8">Σdebit must equal Σcredit — the API rejects anything else. Posted entries are immutable; fix mistakes with a reversal (Books → Day book).</p>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}

// ---------- TaxRate (Settings) ----------
export function TaxRateForm({ isSuperAdmin }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ code: 'BIRD_SALE', name: '', ratePct: '', hsnCode: '', effectiveFrom: '', platformDefault: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const { ok, data } = await post('/api/taxrates', form);
    setBusy(false);
    if (!ok) return setErr(data.error || 'Failed to save rate');
    setForm({ ...form, name: '', ratePct: '', hsnCode: '', effectiveFrom: '' });
    show('Tax rate saved');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field"><label>Code</label><input value={form.code} onChange={set('code')} placeholder="BIRD_SALE" required /></div>
        <div className="field" style={{ flex: 2 }}><label>Rate %</label><input value={form.ratePct} onChange={set('ratePct')} placeholder="e.g. 0 or 5" required /></div>
        <div className="field"><label>HSN</label><input value={form.hsnCode} onChange={set('hsnCode')} placeholder="e.g. 0105" /></div>
        <div className="field"><label>Effective from</label><input type="date" value={form.effectiveFrom} onChange={set('effectiveFrom')} /></div>
      </div>
      <div className="row mt8">
        <div className="field" style={{ flex: 3 }}><label>Name / CA verification note</label><input value={form.name} onChange={set('name')} placeholder="e.g. Live birds nil-rated — CA verified vs CBIC notif. on 2026-12-29" required /></div>
        {isSuperAdmin && (
          <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, marginTop: 18 }}>
            <input type="checkbox" checked={form.platformDefault} onChange={set('platformDefault')} /> platform default (all farms)
          </label>
        )}
      </div>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Saving…' : 'Save Rate'}</button>
      <p className="muted mt8">Rates are entered ONLY after your CA verifies them against the current CBIC notification — the app never guesses tax law, and invoices stay off until a rate exists.</p>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}

// ---------- Invoice create (bird sale) ----------
export function InvoiceForm({ gstReady, gstRate, parties }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ partyId: '', buyerName: '', buyerPhone: '', buyerGstin: '', placeOfSupply: '', taxStream: 'CGST_SGST', description: 'Live birds', qty: '', unitPrice: '', date: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  if (!gstReady) {
    return (
      <div>
        <p className="muted" style={{ fontSize: 12.5 }}>
          Invoicing is off — no GST rate is configured for bird sales. Enter your CA-verified rate on <b>Settings → Tax rates</b> first.
          The app never guesses tax law: a wrong rate produces illegal invoices.
        </p>
        {toast}
      </div>
    );
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr(''); setOkMsg('');
    const { ok, data } = await post('/api/invoices', {
      partyId: form.partyId ? parseInt(form.partyId, 10) : undefined,
      buyerName: form.buyerName,
      buyerPhone: form.buyerPhone,
      buyerGstin: form.buyerGstin,
      placeOfSupply: form.placeOfSupply,
      taxStream: form.taxStream,
      date: form.date || undefined,
      notes: form.notes,
      items: [{ description: form.description, qty: parseInt(form.qty, 10), unitPrice: form.unitPrice, unit: 'NOS' }],
    });
    setBusy(false);
    if (!ok) return setErr(data.error || 'Invoice failed');
    setOkMsg(`${data.invoiceNo} created — open it from the list to print.`);
    setForm({ ...form, buyerName: '', buyerPhone: '', buyerGstin: '', qty: '', unitPrice: '', notes: '' });
    show('Invoice created');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field" style={{ flex: 2 }}>
          <label>Buyer (registered party — optional)</label>
          <select value={form.partyId} onChange={set('partyId')}>
            <option value="">Walk-in buyer</option>
            {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: 2 }}><label>Buyer name</label><input value={form.buyerName} onChange={set('buyerName')} required /></div>
        <div className="field"><label>Phone</label><input value={form.buyerPhone} onChange={set('buyerPhone')} /></div>
      </div>
      <div className="row mt8">
        <div className="field"><label>GSTIN (if registered)</label><input value={form.buyerGstin} onChange={set('buyerGstin')} /></div>
        <div className="field"><label>Place of supply</label><input value={form.placeOfSupply} onChange={set('placeOfSupply')} placeholder="state" /></div>
        <div className="field">
          <label>Tax stream (explicit — never inferred)</label>
          <select value={form.taxStream} onChange={set('taxStream')}>
            <option value="CGST_SGST">CGST + SGST (intra-state)</option>
            <option value="IGST">IGST (inter-state)</option>
          </select>
        </div>
        <div className="field"><label>Date</label><input type="date" value={form.date} onChange={set('date')} /></div>
      </div>
      <div className="row mt8">
        <div className="field" style={{ flex: 3 }}><label>Description</label><input value={form.description} onChange={set('description')} required /></div>
        <div className="field"><label>Qty (birds)</label><input type="number" min="1" step="1" value={form.qty} onChange={set('qty')} required /></div>
        <div className="field"><label>Unit price (₹/bird)</label><input value={form.unitPrice} onChange={set('unitPrice')} required /></div>
      </div>
      <p className="muted mt8" style={{ fontSize: 12 }}>Rate {gstRate?.ratePct}% ({gstRate?.farmScoped ? 'farm-verified' : 'platform default'}) · HSN {gstRate?.hsnCode || '—'} — from the TaxRate table, never hardcoded. Cash sale posts Cash debit / Bird Sales + GST Output credit.</p>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Creating…' : 'Create Invoice'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {okMsg && !err && <p className="muted" style={{ color: '#188038', marginTop: 8 }}>{okMsg}</p>}
      {toast}
    </form>
  );
}

// ---------- Print (invoice view) ----------
export function PrintButton() {
  return (
    <button type="button" className="btn b-blue sm" onClick={() => window.print()}>Print</button>
  );
}

// ---------- Close controls (Books page header) ----------
export function CloseControls({ ym, periodStatus }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function act(action) {
    setBusy(true); setErr('');
    const { ok, data } = await post('/api/close', { ym, action });
    setBusy(false);
    if (!ok) return setErr(data.error || 'Close action failed');
    show(`${ym} ${action === 'CLOSE' ? 'locked' : 'reopened'}`);
    router.refresh();
  }

  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      {periodStatus === 'OPEN'
        ? <button type="button" className="btn b-red sm" disabled={busy} onClick={() => act('CLOSE')}>Lock {ym}</button>
        : <button type="button" className="btn b-grey sm" disabled={busy} onClick={() => act('REOPEN')}>Reopen {ym}</button>}
      {err && <span style={{ color: '#d93025', fontSize: 12 }}>{err}</span>}
      {toast}
    </span>
  );
}
