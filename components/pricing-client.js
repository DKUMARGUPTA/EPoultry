'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PLANS, BETA_FREE } from '@/lib/plans';

const ORDER = ['FREE', 'PRO', 'ENTERPRISE'];

export default function PricingClient({ currentPlan, isAdmin }) {
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  async function choose(planKey) {
    if (!isAdmin) return setMsg('Ask your Farm Admin to change the plan.');
    if (planKey === currentPlan) return;
    setBusy(planKey); setMsg('');
    const res = await fetch('/api/farm/plan', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan: planKey }) });
    setBusy('');
    if (res.ok) {
      setMsg(`Plan switched to ${PLANS[planKey].name} — all module locks updated.`);
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setMsg(data.error || 'Plan change failed');
    }
  }

  return (
    <>
      <div className="note" style={{ marginBottom: 16 }}>
        <b>100% FREE while we build.</b> EPoultry is in active development — every module (Poop Scan, Audio, Eggs, unlimited flocks
        and scans) is free for all farms. Paid tiers will only arrive at public launch, and farms that join during beta will keep
        a generous free tier. No credit card, no limits now.
      </div>
      <div className="grid2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
        {ORDER.map((key) => {
          const p = PLANS[key];
          const current = key === currentPlan;
          const highlight = key === 'FREE';
          return (
            <div key={key} className="card" style={current ? { border: '2px solid var(--primary)' } : highlight ? { border: '2px solid var(--green)' } : {}}>
              <div className="flex-between">
                <h3 style={{ marginBottom: 0 }}>{p.name}</h3>
                {current && <span className="chip blue">Current plan</span>}
              </div>
              <div style={{ fontSize: 26, fontWeight: 900, margin: '10px 0 2px' }}>
                {p.priceInr === 0 || BETA_FREE ? 'Free' : `₹${p.priceInr.toLocaleString('en-IN')}`}
                {p.priceInr > 0 && !BETA_FREE && <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text2)' }}>/farm/month</span>}
              </div>
              <div className="muted" style={{ minHeight: 32 }}>{p.tagline}</div>
              <ul style={{ margin: '12px 0 16px', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.9, color: 'var(--text)' }}>
                <li>Unlimited flocks · unlimited sheds (beta)</li>
                <li>Unlimited AI scans (beta)</li>
                <li>Weight photo analysis + growth curves</li>
                <li>Poop Scan disease screening</li>
                <li>Audio health monitoring</li>
                <li>Egg production module</li>
                <li>Breed suggestion AI</li>
                <li>Up to 25 team members</li>
                <li>External AI engine / API access</li>
              </ul>
              <button
                className={`btn ${current ? 'b-ghost' : highlight ? 'b-green' : 'b-blue'}`}
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => choose(key)}
                disabled={current || busy === key || BETA_FREE}
                title={BETA_FREE ? 'All plans are identical (free) during beta' : undefined}
              >
                {busy === key ? 'Switching…' : current ? 'Active' : BETA_FREE ? 'Included free in beta' : `Choose ${p.name}`}
              </button>
            </div>
          );
        })}
      </div>
      {msg && (
        <div className={msg.includes('switched') ? 'successbox mt8' : 'warning mt8'}>{msg}</div>
      )}
    </>
  );
}
