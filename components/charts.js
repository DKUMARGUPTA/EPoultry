import Link from 'next/link';

// Server-safe SVG chart components (no client JS — print friendly).

function niceCeil(v) {
  const pow = Math.pow(10, Math.floor(Math.log10(v || 1)));
  return Math.ceil(v / pow) * pow;
}

export function LineChart({ series, width = 760, height = 300, xLabel = 'Day', yLabel = 'kg', yMaxTo = null }) {
  const all = series.flatMap((s) => s.points);
  if (!all.length) return <div className="empty">No data yet</div>;
  const xMax = Math.max(...all.map((p) => p.x));
  const yMax = niceCeil(yMaxTo ?? Math.max(...all.map((p) => p.y)) * 1.15) || 1;
  const padL = 46, padR = 14, padT = 14, padB = 34;
  const iw = width - padL - padR, ih = height - padT - padB;
  const X = (x) => padL + (x / xMax) * iw;
  const Y = (y) => padT + ih - (y / yMax) * ih;
  const yTicks = 5;
  const xStep = xMax <= 21 ? 3 : xMax <= 42 ? 7 : 14;

  return (
    <div className="chart-wrap">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        <rect x={padL} y={padT} width={iw} height={ih} fill="#fafafa" stroke="#e0e3e7" />
        {Array.from({ length: yTicks + 1 }, (_, i) => {
          const v = (yMax / yTicks) * i;
          return (
            <g key={i}>
              <line x1={padL} y1={Y(v)} x2={padL + iw} y2={Y(v)} stroke="#eceff1" />
              <text x={padL - 7} y={Y(v) + 3.5} fontSize="10" fill="#5f6368" textAnchor="end">{v.toFixed(v < 10 ? 1 : 0)}</text>
            </g>
          );
        })}
        {Array.from({ length: Math.floor(xMax / xStep) + 1 }, (_, i) => {
          const v = i * xStep;
          return (
            <g key={i}>
              <line x1={X(v)} y1={padT} x2={X(v)} y2={padT + ih} stroke="#eceff1" />
              <text x={X(v)} y={padT + ih + 15} fontSize="10" fill="#5f6368" textAnchor="middle">{v}</text>
            </g>
          );
        })}
        {series.map((s, si) => {
          const pts = [...s.points].sort((a, b) => a.x - b.x);
          const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
          return (
            <g key={si}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={s.thin ? 1.6 : 2.6}
                strokeDasharray={s.dash === 'dot' ? '2 4' : s.dash ? '7 5' : 'none'} opacity={s.thin ? 0.85 : 1} />
              {s.dots && pts.map((p, i) => <circle key={i} cx={X(p.x)} cy={Y(p.y)} r="3.2" fill="#fff" stroke={s.color} strokeWidth="2" />)}
            </g>
          );
        })}
        <text x={padL + iw / 2} y={height - 4} fontSize="10.5" fill="#5f6368" textAnchor="middle">{xLabel}</text>
        <text x={12} y={padT + ih / 2} fontSize="10.5" fill="#5f6368" textAnchor="middle" transform={`rotate(-90 12 ${padT + ih / 2})`}>{yLabel}</text>
      </svg>
      <div className="chart-legend">
        {series.map((s, i) => (
          <span key={i}><span className="sw" style={{ background: s.color, opacity: s.thin ? 0.7 : 1 }} />{s.name}</span>
        ))}
      </div>
    </div>
  );
}

export function BarChart({ data, color = '#ea4335', width = 760, height = 220, yLabel = '' }) {
  if (!data.length) return <div className="empty">No data yet</div>;
  const max = Math.max(...data.map((d) => d.value), 1);
  const padL = 34, padR = 10, padT = 12, padB = 30;
  const iw = width - padL - padR, ih = height - padT - padB;
  const bw = iw / data.length;
  const labelEvery = Math.ceil(data.length / 14);

  return (
    <div className="chart-wrap">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        <rect x={padL} y={padT} width={iw} height={ih} fill="#fafafa" stroke="#e0e3e7" />
        {Array.from({ length: 4 }, (_, i) => {
          const v = (max / 3) * i;
          const y = padT + ih - (v / max) * ih;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={padL + iw} y2={y} stroke="#eceff1" />
              <text x={padL - 6} y={y + 3.5} fontSize="10" fill="#5f6368" textAnchor="end">{Math.round(v)}</text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const h = (d.value / max) * ih;
          const x = padL + i * bw + bw * 0.15;
          const w = bw * 0.7;
          return (
            <g key={i}>
              <rect x={x} y={padT + ih - h} width={w} height={Math.max(h, d.value > 0 ? 2 : 0)} fill={d.color || color} rx="2.5" opacity={d.value ? 1 : 0.25} />
              {i % labelEvery === 0 && (
                <text x={x + w / 2} y={padT + ih + 14} fontSize="9.5" fill="#5f6368" textAnchor="middle">{d.label}</text>
              )}
            </g>
          );
        })}
        {yLabel && <text x={10} y={padT + ih / 2} fontSize="10.5" fill="#5f6368" textAnchor="middle" transform={`rotate(-90 10 ${padT + ih / 2})`}>{yLabel}</text>}
      </svg>
    </div>
  );
}

export function Gauge({ value, max = 100, label = '', color = '#1a73e8', size = 120 }) {
  const v = Math.max(0, Math.min(1, value / max));
  const r = size / 2 - 10;
  const c = Math.PI * r * 2;
  return (
    <svg width={size} height={size} style={{ display: 'block', margin: '0 auto' }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e8eaed" strokeWidth="9" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round"
        strokeDasharray={`${c * v} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x={size / 2} y={size / 2 + 5} textAnchor="middle" fontSize="20" fontWeight="800" fill={color}>{label}</text>
    </svg>
  );
}

export function SectionCard({ title, right, children, className = '' }) {
  return (
    <div className={`card ${className}`}>
      <h3>{title}{right && <span className="hright">{right}</span>}</h3>
      {children}
    </div>
  );
}

export function Chip({ kind = 'grey', children }) {
  return <span className={`chip ${kind}`}>{children}</span>;
}

export function RiskChip({ level }) {
  const kind = level === 'High' ? 'red' : level === 'Medium' ? 'amber' : level === 'Low' ? 'green' : 'grey';
  return <Chip kind={kind}>{level || '—'} risk</Chip>;
}

export function StatusChip({ status }) {
  const map = { ACTIVE: 'green', COMPLETED: 'grey', PENDING: 'amber', DONE: 'green', SKIPPED: 'grey' };
  return <Chip kind={map[status] || 'grey'}>{status}</Chip>;
}

export function Empty({ children = 'Nothing here yet' }) {
  return <div className="empty">{children}</div>;
}

export function BreedListLink({ id, children }) {
  return <Link className="link" href={`/flocks/${id}`}>{children}</Link>;
}
