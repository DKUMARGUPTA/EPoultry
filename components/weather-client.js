'use client';

import { useCallback, useEffect, useState } from 'react';

const SEV = {
  emergency: { border: '#d93025', bg: '#fce8e6', label: 'EMERGENCY', color: '#d93025' },
  urgent: { border: '#e37400', bg: '#fef7e0', label: 'ACT NOW', color: '#b26a00' },
  warn: { border: '#f9ab00', bg: '#fffdf3', label: 'WATCH', color: '#8a6d00' },
  info: { border: '#1a73e8', bg: '#f4f8fe', label: 'GOOD PRACTICE', color: '#1a73e8' },
};

const RISK = {
  comfort: { bg: '#1e8e3e', label: 'Comfort' },
  alert: { bg: '#f9ab00', label: 'Alert' },
  danger: { bg: '#e37400', label: 'Danger' },
  emergency: { bg: '#d93025', label: 'Emergency' },
};

function RiskChip({ risk }) {
  const r = RISK[risk] || RISK.comfort;
  return (
    <span style={{ background: r.bg, color: '#fff', fontSize: 10.5, fontWeight: 800, padding: '3px 9px', borderRadius: 999, letterSpacing: 0.4, whiteSpace: 'nowrap' }}>
      {r.label.toUpperCase()}
    </span>
  );
}

function AdvisoryBox({ a }) {
  const s = SEV[a.severity] || SEV.info;
  return (
    <div style={{ borderLeft: `4px solid ${s.border}`, background: s.bg, borderRadius: 8, padding: '10px 14px', marginBottom: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.6, color: s.color }}>{s.label}</span>
        <b style={{ fontSize: 13.5, lineHeight: 1.4 }}>{a.title}</b>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.55 }}>{a.why}</div>
      <ul style={{ margin: '8px 0 0', paddingLeft: 20, fontSize: 12.5, lineHeight: 1.65 }}>
        {a.actions.map((x, i) => <li key={i} style={{ marginBottom: 3 }}>{x}</li>)}
      </ul>
    </div>
  );
}

function THIGauge({ thi, risk }) {
  const r = RISK[risk] || RISK.comfort;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ textAlign: 'center', background: r.bg, color: '#fff', borderRadius: 14, padding: '10px 18px', minWidth: 118 }}>
        <div style={{ fontSize: 32, fontWeight: 900, lineHeight: 1 }}>{thi ?? '—'}</div>
        <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 0.5, marginTop: 4 }}>THI · {r.label.toUpperCase()}</div>
      </div>
      <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.6, flex: 1 }}>
        THI = Temperature-Humidity Index — what heat <i>feels like</i> to a bird. Birds cannot sweat: above
        the comfort band they pant, eat less and drink more. Bands used: Comfort &lt;~70 · Alert ~70–75 · Danger ~76–82 ·
        Emergency &gt;82 — market-weight broilers tip into stress a few points earlier than layers or young birds.
      </div>
    </div>
  );
}

export default function WeatherClient() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [geoMsg, setGeoMsg] = useState('');
  const [manual, setManual] = useState({ lat: '', lon: '' });

  const load = useCallback(async (latLon) => {
    setLoading(true); setError('');
    try {
      const q = latLon ? `?lat=${latLon.lat}&lon=${latLon.lon}` : '';
      const res = await fetch(`/api/weather${q}`);
      const j = await res.json();
      if (!res.ok) setError(j.error || 'Could not load weather.');
      else if (j.needsLocation) setData({ needsLocation: true, message: j.message });
      else setData(j);
    } catch {
      setError('Network error — could not reach the weather service.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(null); }, [load]);

  function useMyLocation() {
    if (!navigator.geolocation) { setGeoMsg('Geolocation is not available in this browser.'); return; }
    setGeoMsg('Detecting…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoMsg('');
        load({ lat: pos.coords.latitude.toFixed(3), lon: pos.coords.longitude.toFixed(3) });
      },
      () => setGeoMsg('Location permission denied — enter latitude/longitude below instead.'),
      { timeout: 10000 },
    );
  }

  function applyManual() {
    const lat = parseFloat(manual.lat), lon = parseFloat(manual.lon);
    if (Number.isNaN(lat) || Number.isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      setGeoMsg('Enter valid latitude (−90…90) and longitude (−180…180).');
      return;
    }
    load({ lat, lon });
  }

  const fmtDay = (dateStr, i) => {
    const d = new Date(`${dateStr}T12:00:00`);
    return i === 0 ? 'Today' : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  };

  return (
    <>
      {error && <div className="card" style={{ borderLeft: '4px solid #d93025' }}><b>{error}</b></div>}
      {loading && !data && <div className="card"><span className="muted">Loading weather…</span></div>}

      {data?.needsLocation && (
        <div className="card">
          <h3>Set your farm location</h3>
          <p className="muted" style={{ fontSize: 12.5 }}>{data.message}</p>
          <div className="row mt8">
            <button className="btn b-blue" onClick={useMyLocation}>Use my location</button>
            <div className="field"><label>Latitude</label><input style={{ width: 110 }} value={manual.lat} onChange={(e) => setManual({ ...manual, lat: e.target.value })} placeholder="17.38" /></div>
            <div className="field"><label>Longitude</label><input style={{ width: 110 }} value={manual.lon} onChange={(e) => setManual({ ...manual, lon: e.target.value })} placeholder="78.48" /></div>
            <button className="btn b-ghost" onClick={applyManual}>Apply</button>
          </div>
          {geoMsg && <div className="muted mt8" style={{ fontSize: 12 }}>{geoMsg}</div>}
          <p className="muted mt8" style={{ fontSize: 11.5 }}>
            To store the location permanently, save the farm city or coordinates in <b>Settings → Farm Location</b> (farm admin).
          </p>
        </div>
      )}

      {data && !data.needsLocation && (
        <>
          {/* Location + current conditions */}
          <div className="card">
            <div className="flex-between" style={{ alignItems: 'center' }}>
              <div>
                <h3 style={{ marginBottom: 2 }}>{data.location.label || 'Farm location'}</h3>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  Updated {new Date(data.fetchedAt).toLocaleTimeString('en-IN')}{data.cached ? ' · cached' : ''} · Open-Meteo
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn b-ghost" onClick={() => load(null)} disabled={loading}>{loading ? '…' : 'Refresh'}</button>
                <button className="btn b-ghost" onClick={useMyLocation}>Use my location</button>
              </div>
            </div>
            {geoMsg && <div className="muted mt8" style={{ fontSize: 12 }}>{geoMsg}</div>}

            <div className="stats mt12">
              <div className="stat"><div className="v">{data.current.tempC != null ? Math.round(data.current.tempC) + '°C' : '—'}</div><div className="l">Temperature</div></div>
              <div className="stat"><div className="v">{data.current.apparentC != null ? Math.round(data.current.apparentC) + '°C' : '—'}</div><div className="l">Feels like</div></div>
              <div className="stat"><div className="v">{data.current.rh != null ? Math.round(data.current.rh) + '%' : '—'}</div><div className="l">Humidity</div></div>
              <div className="stat"><div className="v">{data.current.windKmh != null ? Math.round(data.current.windKmh) : '—'}</div><div className="l">Wind km/h</div></div>
              <div className="stat"><div className="v">{data.current.label}</div><div className="l">Now</div></div>
            </div>

            <div className="mt12">
              <THIGauge thi={data.today?.thi != null ? Math.round(data.today.thi) : null} risk={data.overallRisk} />
              {data.today?.peakHour && (
                <div className="muted mt8" style={{ fontSize: 11.5 }}>
                  Peak heat stress expected around <b>{data.today.peakHour}</b> (max THI of today's hours). Night low: {Math.round(data.today.tmin)}°C
                  {data.today.tmin >= 26 ? ' — warm night, no recovery window for the birds.' : ' — birds get night relief.'}
                </div>
              )}
            </div>
          </div>

          {/* Per-flock advisories */}
          {data.flocks.length === 0 ? (
            <div className="card"><span className="muted">No active flocks — weather advisories appear here once a batch is running.</span></div>
          ) : (
            data.flocks.map((f) => (
              <div className="card" key={f.id}>
                <div className="flex-between" style={{ alignItems: 'center', marginBottom: 10 }}>
                  <h3 style={{ marginBottom: 0 }}>
                    {f.code} <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>· {f.breed} · day {f.ageDays}{f.feedType ? ` · ${f.feedType}` : ''}{f.vaccinationMode === 'NONE' ? ' · unvaccinated' : ''}</span>
                  </h3>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span className="muted" style={{ fontSize: 11.5 }}>peak THI {f.peakTHI}</span>
                    <RiskChip risk={f.heatRisk} />
                  </div>
                </div>
                {f.advisories.map((a, i) => <AdvisoryBox key={i} a={a} />)}
              </div>
            ))
          )}

          {/* 7-day outlook */}
          <div className="card">
            <h3>7-Day Outlook — plan the batch around the weather</h3>
            <div className="tblwrap">
              <table className="tbl">
                <thead>
                  <tr><th>Day</th><th>Sky</th><th>Min / Max</th><th>Rain</th><th>Wind</th><th>Peak THI</th><th>Risk</th><th>Focus</th></tr>
                </thead>
                <tbody>
                  {data.week.map((d, i) => (
                    <tr key={d.date} style={i === 0 ? { background: '#f4f8fe' } : undefined}>
                      <td><b>{fmtDay(d.date, i)}</b></td>
                      <td className="muted">{d.label}</td>
                      <td className="num">{Math.round(d.tmin)}° / <b>{Math.round(d.tmax)}°</b></td>
                      <td className="num">{d.precipProb}%{d.precipSum >= 1 ? ` · ${d.precipSum} mm` : ''}</td>
                      <td className="num">{Math.round(d.windMax)}</td>
                      <td className="num"><b>{d.thi != null ? Math.round(d.thi) : '—'}</b></td>
                      <td><RiskChip risk={d.risk} /></td>
                      <td className="muted" style={{ fontSize: 12 }}>{d.risk === 'comfort' ? 'Routine work day' : d.risk === 'alert' ? 'Fans on · feed in cool hours' : d.risk === 'danger' ? 'Electrolytes · feed shift · max air speed' : 'Emergency cooling · no handling'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted mt8" style={{ fontSize: 11.5 }}>
              THI per day uses that day's hourly temperature × humidity (the true peak, not an average) — a worst-case
              planning number for mature birds. Risk bands: Comfort &lt;~70 · Alert ~70–75 · Danger ~76–82 · Emergency &gt;82.
            </p>
          </div>

          {/* Science / sources */}
          <div className="card">
            <h3>The science behind these advisories</h3>
            <div className="grid2" style={{ gap: 12 }}>
              <div className="note" style={{ marginBottom: 0 }}>
                <b>Why THI, not just temperature</b>
                <p className="muted mt8" style={{ fontSize: 12 }}>
                  Birds have no sweat glands — they cool by panting, which fails as humidity rises. At the same temperature,
                  60% RH is far deadlier than 30%. The index blends both: THI = 0.8·T + (RH/100)·(T − 14.4) + 46.4.
                  Under sustained heat, mortality odds rise ~3.7× and FCR worsens (~+0.17) — Liu 2020 meta-analysis.
                </p>
              </div>
              <div className="note" style={{ marginBottom: 0 }}>
                <b>Heat playbook (danger days)</b>
                <p className="muted mt8" style={{ fontSize: 12 }}>
                  Feed 63–67% of the growth loss comes from reduced intake — so the main levers are cool-hour feeding
                  (no feed 11:00–16:00 in emergencies), vitamin C 1 g/L + electrolytes (NaHCO₃, KCl) in water, ~25% extra
                  drinker space, water flushed &lt;20 °C, air speed 2.5–3 m/s (≈3 °C wind-chill), roof wetting only when RH &lt;70%.
                  Sources: Daghir/LOHMANN Information, Poultria emergency protocol.
                </p>
              </div>
              <div className="note" style={{ marginBottom: 0 }}>
                <b>Humid heat vs dry heat</b>
                <p className="muted mt8" style={{ fontSize: 12 }}>
                  RH ≥70%: panting efficiency collapses and each 1 °C from cooling pads adds ~2.5% RH — put energy into
                  air speed, not sprays. RH &lt;60%: evaporative pads genuinely pull 3–5 °C — run them. MSU Extension.
                </p>
              </div>
              <div className="note" style={{ marginBottom: 0 }}>
                <b>Monsoon & cold quick rules</b>
                <p className="muted mt8" style={{ fontSize: 12 }}>
                  Rain: litter ~3 in, rake 2×/day, lime 1 kg + bleaching powder 150 g per 100 ft², feed on dunnage ≥1 ft with
                  FIFO + 4–5 day stock, water pH 5.0–5.5, mycotoxin binder, coccidiosis watch. Cold: keep minimum ventilation
                  on even in winter — ammonia must stay &lt;25 ppm (&lt;10 ppm ideal) or growth and FCR suffer.
                </p>
              </div>
            </div>
            <p className="muted mt12" style={{ fontSize: 11 }}>
              Advisories are research-based general guidance and are adjusted per flock age (brooding vs finisher), species
              (broiler/layer) and your vaccination practice. Always follow your veterinarian for medical decisions.
            </p>
          </div>
        </>
      )}
    </>
  );
}
