'use client';

import { useRouter } from 'next/navigation';
import { IcPrint } from './icons';

export default function ReportPicker({ flocks, selected }) {
  const router = useRouter();
  return (
    <div className="flex-between no-print" style={{ marginBottom: 14 }}>
      <div className="row" style={{ flex: 1 }}>
        <div className="field" style={{ maxWidth: 340 }}>
          <label>Select flock</label>
          <select value={String(selected || '')} onChange={(e) => e.target.value && router.push(`/reports?flockId=${e.target.value}`)}>
            <option value="">— choose a flock —</option>
            {flocks.map((f) => <option key={f.id} value={f.id}>{f.code} · {f.breed === 'Cobb430Y' ? 'Cobb 430 Y' : 'Ross 308'} · {f.status}</option>)}
          </select>
        </div>
      </div>
      {selected && (
        <button className="btn b-blue" onClick={() => window.print()}>
          <IcPrint /> Print / Save as PDF
        </button>
      )}
    </div>
  );
}
