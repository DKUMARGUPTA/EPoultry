import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { SectionCard, Empty } from '@/components/charts';
import FecalClient from '@/components/fecal-client';
import { fmtDate } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function ScanFecalPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const flockWhere = user?.farmId ? { farmId: user.farmId, status: 'ACTIVE' } : { status: 'ACTIVE' };
  const scanWhere = user?.farmId ? { farmId: user.farmId } : {};

  const [flocks, scans] = await Promise.all([
    db.flock.findMany({ where: flockWhere, orderBy: { startDate: 'asc' }, select: { id: true, code: true, breed: true } }),
    db.diseaseScan.findMany({ where: scanWhere, orderBy: { createdAt: 'desc' }, take: 20, include: { flock: true } }),
  ]);

  return (
    <>
      <div className="page-title">Poop Scan — Disease Screening</div>
      <div className="page-sub">
        Photo-based fecal screening for Coccidiosis, Salmonella and Newcastle disease — trained on PCR-verified farm data
        (HF fecal-health taxonomy). Screen today&apos;s droppings in seconds, catch outbreaks early.
      </div>

      <FecalClient flocks={flocks} />

      <SectionCard title="Recent screenings" right={<span className="muted">last 20</span>}>
        {scans.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>When</th><th>Flock</th><th>Result</th><th>Confidence</th><th>Severity</th><th>Engine</th></tr></thead>
              <tbody>
                {scans.map((s) => {
                  const chip = s.severity === 'High' ? 'red' : s.severity === 'Medium' ? 'amber' : 'green';
                  return (
                    <tr key={s.id}>
                      <td className="muted">{fmtDate(s.createdAt)}</td>
                      <td>{s.flock ? <Link className="link" href={`/flocks/${s.flockId}`}>{s.flock.code}</Link> : '—'}</td>
                      <td><b>{s.prediction}</b></td>
                      <td className="num">{Math.round(s.confidence)}%</td>
                      <td><span className={`chip ${chip}`}>{s.severity}</span></td>
                      <td className="mono muted">{s.engine}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No screenings yet — analyze your first dropping photo above.</Empty>}
      </SectionCard>

      <SectionCard title="What the AI looks for">
        <div className="grid2">
          <div>
            <table className="tbl">
              <thead><tr><th>Class</th><th>Visual signature</th></tr></thead>
              <tbody>
                <tr><td><b style={{ color: '#34a853' }}>Healthy</b></td><td className="muted">Firm brown pellets, low red/green content, mild white urate tip</td></tr>
                <tr><td><b style={{ color: '#ea4335' }}>Coccidiosis</b></td><td className="muted">Blood tinge (red ratios), watery dark brown, gut lining flecks</td></tr>
                <tr><td><b style={{ color: '#e37400' }}>Salmonella</b></td><td className="muted">Whitish-creamy or pale yellow-green, frothy surface</td></tr>
                <tr><td><b style={{ color: '#7c3aed' }}>Newcastle</b></td><td className="muted">Bright green-yellow watery droppings, high urate content</td></tr>
              </tbody>
            </table>
          </div>
          <div className="note">
            <b>Dataset lineage:</b> class definitions follow the open <b>Dianyo/fecal-health</b> PCR-verified dataset (1,255 images, Tanzania)
            and Nigeria poultry-health corpus (14,618 images). The built-in engine (<code className="inline">builtin-fecal-v1</code>) is a
            colour-statistics screener; plug a CNN endpoint in Settings (Fecal endpoint) for hospital-grade accuracy.
            <b> Not a diagnosis</b> — always confirm with your vet.
          </div>
        </div>
      </SectionCard>
    </>
  );
}
