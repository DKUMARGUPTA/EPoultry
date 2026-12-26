// TaulCam — enterprise audit trail helper.
import { db } from '@/lib/db';

const LABELS = {
  'auth.login': 'Signed in',
  'auth.register': 'Farm registered',
  'flock.create': 'Flock created',
  'flock.delete': 'Flock deleted',
  'shed.create': 'Shed created',
  'shed.delete': 'Shed deleted',
  'entry.add': 'Daily entry saved',
  'entry.delete': 'Daily entry deleted',
  'vaccine.status': 'Vaccination status updated',
  'egg.add': 'Egg record saved',
  'egg.delete': 'Egg record deleted',
  'scan.weight': 'Weight photo analysis',
  'scan.fecal': 'Poop Scan screening',
  'scan.audio': 'Audio health scan',
  'sample.training': 'Training sample contributed',
  'team.add': 'Team member added',
  'team.update': 'Team member updated',
  'team.remove': 'Team member removed',
  'plan.change': 'Plan changed',
  'settings.update': 'Settings updated',
};

export async function logActivity({ farmId, farmName, userId, actor, action, detail }) {
  try {
    await db.activityLog.create({
      data: { farmId: farmId ?? null, farmName: farmName ?? null, userId: userId ?? null, actor: actor || 'system', action, detail: detail || null },
    });
  } catch {
    // auditing must never break the primary flow
  }
}

export function actionLabel(action) {
  return LABELS[action] || action;
}
