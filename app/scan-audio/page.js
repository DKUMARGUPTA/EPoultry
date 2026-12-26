import { db } from '@/lib/db';
import { getSessionUser } from '@/lib/auth';
import { SectionCard, Empty } from '@/components/charts';
import AudioClient from '@/components/audio-client';
import { fmtDate, timeAgo } from '@/lib/format';
import Link from 'next/link';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function ScanAudioPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const flockWhere = user?.farmId ? { farmId: user.farmId, status: 'ACTIVE' } : { status: 'ACTIVE' };
  const scanWhere = user?.farmId ? { farmId: user.farmId } : {};

  const [flocks, scans] = await Promise.all([
    db.flock.findMany({ where: flockWhere, orderBy: { startDate: 'asc' }, select: { id: true, code: true, breed: true } }),
    db.audioScan.findMany({ where: scanWhere, orderBy: { createdAt: 'desc' }, take: 20, include: { flock: true } }),
  ]);

  return (
    <>
      <div className="page-title">Audio Health Scan</div>
      <div className="page-sub">
        Sound-based early warning — measure flock stress from squawks, panic bursts and respiratory rattling, straight from your phone mic.
      </div>

      <AudioClient flocks={flocks} />

      <SectionCard title="Recent audio scans" right={<span className="muted">last 20</span>}>
        {scans.length ? (
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>When</th><th>Flock</th><th>Stress</th><th>Alert</th><th>Peaks/min</th><th>Engine</th></tr></thead>
              <tbody>
                {scans.map((s) => {
                  let peakRate = '—';
                  try { peakRate = JSON.parse(s.stats || '{}').peakRate ?? '—'; } catch {}
                  const chip = s.alertLevel === 'High' ? 'red' : s.alertLevel === 'Medium' ? 'amber' : 'green';
                  return (
                    <tr key={s.id}>
                      <td className="muted">{timeAgo(s.createdAt)}</td>
                      <td>{s.flock ? <Link className="link" href={`/flocks/${s.flockId}`}>{s.flock.code}</Link> : '—'}</td>
                      <td className="num"><b style={{ color: s.alertLevel === 'High' ? '#d93025' : s.alertLevel === 'Medium' ? '#e37400' : '#137333' }}>{Math.round(s.stressScore)}</b>/100</td>
                      <td><span className={`chip ${chip}`}>{s.alertLevel}</span></td>
                      <td className="num">{peakRate}</td>
                      <td className="mono muted">{s.engine}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty>No audio scans yet — record 20 seconds inside a shed above.</Empty>}
      </SectionCard>

      <SectionCard title="How to read the stress score">
        <div className="grid2">
          <div>
            <table className="tbl">
              <thead><tr><th>Range</th><th>Meaning</th></tr></thead>
              <tbody>
                <tr><td><b style={{ color: '#137333' }}>0-37 Low</b></td><td className="muted">Calm, even sound profile — comfortable birds</td></tr>
                <tr><td><b style={{ color: '#e37400' }}>38-64 Medium</b></td><td className="muted">Elevated activity — check temperature, feeders, water pressure</td></tr>
                <tr><td><b style={{ color: '#d93025' }}>65+ High</b></td><td className="muted">Frequent distress vocalizations — inspect house immediately</td></tr>
              </tbody>
            </table>
          </div>
          <div className="note">
            <b>Signal blend:</b> distress-burst rate (34%), frequency turbulence / ZCR (26%), overall loudness (22%) and
            loudness volatility (18%). Record at the same time of day for comparable trends. The multimodal
            chicken-health dataset lineage (visual + audio) informs the thresholds — plug a CNN audio endpoint in Settings for deeper classification.
          </div>
        </div>
      </SectionCard>
    </>
  );
}
