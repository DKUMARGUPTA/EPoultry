import SettingsClient, { ChangePassword } from '@/components/settings-client';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';
import { getSettings } from '@/lib/settings';

export const dynamic = 'force-dynamic';

const DATASETS = [
  { name: 'PIO — Poultry Image Ontology', imgs: '1,487', labels: 'Age stages W1-W6 (150 g-2.54 kg)', format: 'YOLO .txt', source: 'Zenodo · DOI 10.5281/zenodo.16686320', note: 'Best for detection training; no direct gram labels' },
  { name: 'YOLOv7 Weight Dataset', imgs: '6,390', labels: 'Class = actual weight in grams ("1009 gm", "1243 gm"…)', format: 'YOLO', source: 'Roboflow Universe', note: 'GOLD MINE — train detector, then regress grams from bbox area' },
  { name: 'Cobb500 Broilers', imgs: '400', labels: 'No', format: 'YOLO', source: 'Roboflow Universe', note: 'Extra variety' },
  { name: 'Broiler Instance Segmentation', imgs: '374', labels: 'No', format: 'COCO seg', source: 'Roboflow Universe', note: 'Useful if moving to yolov8-seg' },
  { name: 'poultry detection counter', imgs: '7,450', labels: '".500 gm" style classes', format: 'YOLO', source: 'Roboflow Universe', note: 'Large count/weight mix' },
  { name: 'Inferring Broiler Chicken Weight', imgs: '~200', labels: 'CSV + images', format: 'CSV', source: 'Kaggle', note: 'Regression ground truth' },
  { name: 'Image_weighing (duck reference)', imgs: '100+', labels: 'weight.xls', format: 'Custom', source: 'github.com/RuoyuChen10/Image_weighing', note: 'CV weight-estimation reference (Poultry Science) — methodology only' },
];

export default async function Settings() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  const initial = await getSettings(user.farmId ?? null);

  return (
    <>
      <h1 className="page-title">Settings</h1>
      <div className="page-sub">AI engine configuration and the dataset pipeline behind your future YOLO model</div>

      <ChangePassword />

      <SettingsClient initial={initial} role={user.role} />

      <div className="card">
        <h3>Upgrade Path — Training your own YOLO engine (Oracle VPS)</h3>
        <p style={{ fontSize: 12.5, lineHeight: 1.75 }}>
          The app is <b>engine-agnostic</b>: it runs fully on the built-in heuristic today and switches to your trained model the moment
          you set the endpoint above — nothing else changes. Recommended path:
        </p>
        <ol style={{ fontSize: 12.5, lineHeight: 1.8, paddingLeft: 22, marginTop: 8 }}>
          <li>Download datasets below on the VPS (Roboflow needs a free API key; PIO comes straight from Zenodo).</li>
          <li>Auto-annotate your own farm photos with the first trained model, verify in Roboflow/CVAT, merge everything into one master dataset.</li>
          <li>Train <code className="inline">yolov8n</code> (CPU ARM, 80 epochs) → deploy the FastAPI <code className="inline">/api/v1/estimate-weight</code> contract shown above.</li>
          <li>Add the weight-regression step (bbox area → grams) using the YOLOv7 weight-class dataset, save coefficients as JSON.</li>
          <li>Paste the public endpoint URL in <b>AI Inference Engine</b>, switch provider to <i>external</i>, press Test Connection.</li>
        </ol>
        <p className="muted mt8">
          Tooling references (optional, not required to run this app): Roboflow MCP server <code className="inline">mcp.roboflow.com/mcp</code> for
          MCP-client integrations; keep cloning/ingesting new data as you get it — the engine contract stays the same.
        </p>
      </div>

      <div className="card">
        <h3>Dataset Pipeline Reference</h3>
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Dataset</th><th>Images</th><th>Weight labels</th><th>Format</th><th>Source</th><th>Role</th></tr></thead>
            <tbody>
              {DATASETS.map((d) => (
                <tr key={d.name}>
                  <td style={{ fontWeight: 600 }}>{d.name}</td>
                  <td className="num">{d.imgs}</td>
                  <td>{d.labels}</td>
                  <td><span className="chip grey">{d.format}</span></td>
                  <td className="muted">{d.source}</td>
                  <td className="muted">{d.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted mt8">
          None of these are required for the app to run — they matter only when you train the external YOLO engine on your VPS.
        </p>
      </div>
    </>
  );
}
