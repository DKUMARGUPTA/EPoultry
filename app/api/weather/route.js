// TaulCam — Weather Advisory API.
// Data source: Open-Meteo (free, no key) forecast + geocoding.
// Advisories are generated per ACTIVE flock by lib/weather.js (research-based
// rule engine: THI bands, brooding targets, monsoon/cold protocols).
import { db } from '@/lib/db';
import { requireUser, scopeWhere } from '@/lib/auth';
import { rateLimit, tooManyRequests, clientIp } from '@/lib/rate-limit';
import { getSettings } from '@/lib/settings';
import { buildAdvisories, calcTHI, thiRisk, weatherLabel, RISK_LABEL } from '@/lib/weather';
import { breedName } from '@/lib/growth';
import { phaseForDay } from '@/lib/feed';
import { flockDayNumber } from '@/lib/format';

export const dynamic = 'force-dynamic';

const WX_TTL = 10 * 60 * 1000; // 10 min forecast cache
const GEO_TTL = 24 * 60 * 60 * 1000; // 24 h geocode cache
let wxCache = { key: '', at: 0, data: null };
const geoCache = new Map();
const GEO_CACHE_MAX = 300; // audit SEC-11: bounded geocode cache

const WX_URL = 'https://api.open-meteo.com/v1/forecast';
const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function geocode(name) {
  const key = String(name).trim().toLowerCase();
  if (!key) return null;
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < GEO_TTL) return hit;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10000);
    const res = await fetch(`${GEO_URL}?name=${encodeURIComponent(name)}&count=1&language=en&format=json`, { signal: ctl.signal });
    clearTimeout(timer);
    const j = await res.json();
    const g = j?.results?.[0];
    if (!g) return null;
    const out = { lat: g.latitude, lon: g.longitude, label: [g.name, g.admin1, g.country_code].filter(Boolean).join(', ') };
    if (geoCache.size >= GEO_CACHE_MAX) geoCache.delete(geoCache.keys().next().value);
    geoCache.set(key, { ...out, at: Date.now() });
    return out;
  } catch {
    return null;
  }
}

async function fetchForecast(lat, lon) {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day',
    hourly: 'temperature_2m,relative_humidity_2m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
    timezone: 'auto',
    forecast_days: '7',
  });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(`${WX_URL}?${params.toString()}`, { signal: ctl.signal });
    if (!res.ok) throw new Error(`Open-Meteo responded ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function shapeForecast(j) {
  const d = j.daily || {};
  const todayDate = d.time?.[0];

  // Group hourly temp/RH by date — the only accurate way to get each day's
  // true peak THI (daily max temp and daily mean RH never coincide).
  const hourly = j.hourly || {};
  const hoursByDate = new Map();
  (hourly.time || []).forEach((t, i) => {
    const date = String(t).slice(0, 10);
    if (!hoursByDate.has(date)) hoursByDate.set(date, []);
    hoursByDate.get(date).push({ tempC: hourly.temperature_2m?.[i], rh: hourly.relative_humidity_2m?.[i], hour: String(t).slice(11, 16) });
  });

  const week = (d.time || []).map((date, i) => {
    let peak = null;
    for (const h of hoursByDate.get(date) || []) {
      const thi = calcTHI(h.tempC, h.rh);
      if (thi != null && (peak == null || thi > peak.thi)) peak = { thi, hour: h.hour };
    }
    const tmax = d.temperature_2m_max?.[i];
    const rhMean = d.relative_humidity_2m_mean?.[i];
    const thi = peak?.thi ?? calcTHI(tmax, rhMean ?? 60);
    return {
      date,
      code: d.weather_code?.[i],
      label: weatherLabel(d.weather_code?.[i]),
      tmax,
      tmin: d.temperature_2m_min?.[i],
      rhMean,
      precipSum: d.precipitation_sum?.[i] ?? 0,
      precipProb: d.precipitation_probability_max?.[i] ?? 0,
      windMax: d.wind_speed_10m_max?.[i] ?? 0,
      thi,
      peakHour: peak?.hour ?? null,
      risk: thiRisk(thi, 'broiler', null), // planning view: mature-bird worst case
    };
  });

  const peak = week[0]
    ? { thi: week[0].thi, hour: week[0].peakHour, tempC: null, rh: null }
    : { thi: null, hour: null, tempC: null, rh: null };

  const c = j.current || {};
  return {
    week,
    today: week[0] || null,
    peak,
    current: {
      tempC: c.temperature_2m,
      apparentC: c.apparent_temperature,
      rh: c.relative_humidity_2m,
      windKmh: c.wind_speed_10m,
      precip: c.precipitation,
      code: c.weather_code,
      label: weatherLabel(c.weather_code),
      isDay: c.is_day !== 0,
    },
    tz: j.timezone,
  };
}

function birdTypeOf(breed) {
  const b = String(breed || '').toLowerCase();
  if (/layer|leghorn|lohm|hyline|hy-line|brown|white egg|desi/.test(b)) return 'layer';
  return 'broiler';
}

export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;

  const rl = rateLimit(`wx:${clientIp(req)}`, 30, 60000); // audit SEC-11
  if (!rl.allowed) return tooManyRequests(rl);

  const url = new URL(req.url);
  const qLat = num(url.searchParams.get('lat'));
  const qLon = num(url.searchParams.get('lon'));

  const settings = await getSettings(user.farmId ?? null);

  let lat = qLat ?? num(settings.farmLat);
  let lon = qLon ?? num(settings.farmLon);
  if (Math.abs(lat ?? 91) > 90) lat = null;
  if (Math.abs(lon ?? 181) > 180) lon = null;
  if (lat === 0 && lon === 0) { lat = null; lon = null; } // “Null Island” placeholder
  let label = qLat != null && qLon != null ? 'Selected location' : (settings.farmCity || user?.farm?.city || '');

  try {
    if (lat == null || lon == null) {
      const cityName = url.searchParams.get('city') || settings.farmCity || user?.farm?.city;
      if (!cityName) {
        return Response.json({
          needsLocation: true,
          message: 'Set your farm location to get weather advisories — add the farm city in Settings, or use “Use my location”.',
        });
      }
      const g = await geocode(cityName);
      if (!g) {
        return Response.json({ needsLocation: true, message: `Could not locate “${cityName}”. Enter latitude/longitude in Settings.` });
      }
      lat = g.lat; lon = g.lon; label = g.label;
    }

    const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    // Audit F-02: cache ONLY the location-neutral forecast (week/current/peak).
    // The per-request, farm-scoped flock advisory payload is rebuilt below for
    // every caller — the old code cached `flocks` inside the shared entry and
    // leaked one farm's flock list to another farm within 1 km / 10 minutes.
    let shaped;
    if (wxCache.key === cacheKey && Date.now() - wxCache.at < WX_TTL) {
      shaped = wxCache.data;
    } else {
      const j = await fetchForecast(lat, lon);
      shaped = shapeForecast(j);
      wxCache = { key: cacheKey, at: Date.now(), data: shaped };
    }

    const flocks = await db.flock.findMany({
      where: { status: 'ACTIVE', ...scopeWhere(user) },
      orderBy: { startDate: 'asc' },
      include: { feedPhases: true },
    });

    const flockOut = flocks.map((f) => {
      const ageDays = Math.max(1, flockDayNumber(f.startDate)); // audit F-12: consistent day math
      const { phase } = phaseForDay(f.feedPhases, ageDays);
      const birdType = birdTypeOf(f.breed);
      const advisories = buildAdvisories(
        {
          code: f.code,
          breedName: breedName(f.breed),
          ageDays,
          feedType: phase?.feedType || null,
          birdType,
          vaccinationMode: f.vaccinationMode,
        },
        { current: shaped.current, today: shaped.today, week: shaped.week, peakTHI: shaped.peak.thi },
      );
      const peakTHI = shaped.peak.thi;
      return {
        id: f.id,
        code: f.code,
        breed: breedName(f.breed),
        ageDays,
        feedType: phase?.feedType || null,
        vaccinationMode: f.vaccinationMode,
        birdType,
        peakTHI: peakTHI != null ? Math.round(peakTHI) : null,
        heatRisk: thiRisk(peakTHI, birdType, ageDays),
        heatRiskLabel: RISK_LABEL[thiRisk(peakTHI, birdType, ageDays)],
        advisories,
      };
    });

    const sevRank = { emergency: 3, urgent: 2, warn: 1, info: 0 };
    let overall = 'info';
    for (const fl of flockOut) {
      for (const a of fl.advisories) if (sevRank[a.severity] > sevRank[overall]) overall = a.severity;
    }
    const overallRisk = shaped.peak.thi != null ? thiRisk(shaped.peak.thi, 'broiler') : 'comfort';

    const payload = {
      needsLocation: false,
      location: { lat, lon, label },
      timezone: shaped.tz,
      current: shaped.current,
      today: shaped.today,
      week: shaped.week,
      flocks: flockOut,
      overallSeverity: overall,
      overallRisk,
      fetchedAt: new Date().toISOString(),
    };
    wxCache = { key: cacheKey, at: Date.now(), data: payload };
    return Response.json(payload);
  } catch (err) {
    return Response.json({ error: `Weather service unavailable — ${err?.message || 'try again shortly'}` }, { status: 502 });
  }
}
