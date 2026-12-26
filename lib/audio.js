// TaulCam v7 — built-in audio stress scorer (builtin-audio-v1)
// Input: features computed in the browser via WebAudio (works for any recorded format):
//   durationSec, rms (mean energy 0..1), rmsStd, peakRatio (fraction of loud frames),
//   peakRate (loud bursts per minute), zcr (zero crossing rate 0..1), silenceRatio
// Poultry stress signature: unusually frequent loud squawks (panic/heat pain calls),
// sustained high energy (crowding), and high frequency turbulence.

export function scoreAudio(f) {
  const { durationSec = 0, rms = 0, rmsStd = 0, peakRatio = 0, peakRate = 0, zcr = 0, silenceRatio = 0 } = f;

  const loudness = Math.min(1, rms / 0.25);                       // overall activity
  const bursts = Math.min(1, peakRate / 60);                      // distress squawks per minute (60 = extreme)
  const turbulence = Math.min(1, zcr / 0.35);                     // high-frequency harshness
  const volatility = Math.min(1, rmsStd / 0.15);                  // uneven loudness = panic waves
  const coverage = durationSec >= 20 ? 1 : Math.max(0.3, durationSec / 20);

  const stress = Math.round(
    100 * coverage * (0.34 * bursts + 0.26 * turbulence + 0.22 * loudness + 0.18 * volatility)
  );

  const flags = [];
  if (peakRate > 18) flags.push('Frequent loud squawks — check for pain, heat stress or predators/disturbance.');
  if (zcr > 0.22) flags.push('Harsh high-frequency sound — respiratory issues (sneezing/rattling) are common at this level.');
  if (rms > 0.18 && peakRatio > 0.4) flags.push('Sustained loud house — likely overcrowding, insufficient feeders or high temperature.');
  if (silenceRatio > 0.75 && durationSec > 15) flags.push('Very quiet house — check temperature (too hot or too cold) and feed supply.');
  if (!flags.length) flags.push('Sound profile looks calm and even — normal house activity.');

  const alertLevel = stress >= 65 ? 'High' : stress >= 38 ? 'Medium' : 'Low';
  const advice =
    alertLevel === 'High'
      ? 'Act today: walk the house, check water availability, temperature at bird level and ammonia smell. Compare with recent mortality entries.'
      : alertLevel === 'Medium'
        ? 'Keep an ear on the house over the next 24 hours and re-record during the hottest part of the day. Verify feeder/water line pressure.'
        : 'No action needed. Record again after feeding time changes or any management shift for comparison.';

  return {
    stressScore: stress,
    alertLevel,
    flags,
    advice,
    stats: { durationSec: Math.round(durationSec * 10) / 10, rms: Math.round(rms * 1000) / 1000, rmsStd: Math.round(rmsStd * 1000) / 1000, peakRatio, peakRate, zcr: Math.round(zcr * 1000) / 1000, silenceRatio },
  };
}

/** Optional external audio engine (expects {stressScore, alertLevel, flags?}). */
export async function runExternalAudio({ endpoint, features, timeoutMs = 12000 }) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ features }),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (typeof json?.stressScore !== 'number') throw new Error('Unrecognized response');
    return {
      stressScore: Math.max(0, Math.min(100, json.stressScore)),
      alertLevel: json.alertLevel || (json.stressScore >= 65 ? 'High' : json.stressScore >= 38 ? 'Medium' : 'Low'),
      flags: Array.isArray(json.flags) ? json.flags : [],
      engine: 'external',
    };
  } finally {
    clearTimeout(t);
  }
}
