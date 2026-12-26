// ---------------------------------------------------------------------------
// TaulCam — Weather Advisory engine (pure, client-safe).
//
// Built from published poultry research:
//  • THI formula:  THI = 0.8·T + (RH/100)·(T − 14.4) + 46.4  (poultry-specific,
//    agrees within ~1 point of the NRC/Thom livestock formula).
//  • Risk bands calibrated per NutrAvi THI reference matrix: Comfort <70,
//    Alert 70–75, Danger 76–82, Emergency >82 — and per Tao & Xin (2003), the
//    early-onset thresholds apply to MARKET-WEIGHT broilers: heavy birds
//    (~28 d and older) cross into stress 2–3 THI points earlier than layers,
//    while young birds tolerate heat better, so thresholds are age-aware.
//  • Heat protocol: NaHCO3 + ascorbic acid 1 g/L + KCl in water (Poultria
//    emergency protocol), vitamin C 1 g/L throughout heat (Daghir, LOHMANN
//    Information 2009), vitamin A/D/E/B-complex pack 3–5 days in a heat wave,
//    +25% drinker space, feed withdrawal during peak hours (Francis 1991,
//    Yalcin 2001), feeding in cool hours, discontinued chlorination on
//    extreme days, DEB ~250 mEq/kg.
//  • Wind-chill cooling: ΔT ≈ 1.9·√(air speed m/s) → 2.5 m/s ≈ 3 °C relief.
//  • Ammonia: keep <25 ppm (performance drops at 20–25 ppm, welfare optimum
//    <10 ppm) — PSU Extension / UGA Precision Ag.
//  • Brooding schedule: 33–35 °C d1–3, −2 °C steps to ~20–24 °C by week 5
//    (Cobb/Hendrix/PSU consensus; chicks cannot thermoregulate before ~2 wks).
//  • Monsoon protocol: litter 3 in, slaked lime 1 kg + bleaching powder 150 g
//    per 100 ft², twice-daily raking, 20% spare litter, dunnage 1 ft + FIFO +
//    4–5 day feed stock, water pH 5.0–5.5, ORP >650 mV, mycotoxin binder,
//    2% CuSO4 on new litter (PoultryTrends monsoon management).
//  • Evaporative cooling: each 1 °C of pad cooling adds ~2.5% RH; pads give
//    little cooling below ~27 °C inlet air (MSU Extension).
//  • Economics: heat stress raises mortality odds ~3.7× and FCR ~+0.17
//    (Liu 2020 meta-analysis, PMC7647856); US poultry losses $128–165M/yr.
// ---------------------------------------------------------------------------

/** Poultry Temperature-Humidity Index (0–100+). */
export function calcTHI(tempC, rh) {
  const t = Number(tempC);
  const h = Math.min(100, Math.max(0, Number(rh)));
  if (Number.isNaN(t)) return null;
  return 0.8 * t + (h / 100) * (t - 14.4) + 46.4;
}

const BANDS = {
  // [alert, danger, emergency] — broiler bands depend on bird weight/age:
  // market-weight broilers stress earlier (Tao & Xin 2003 / NutrAvi),
  // young broilers (starters) handle heat better.
  broilerHeavy: { alert: 68, danger: 74, emergency: 81 },
  broilerLight: { alert: 72, danger: 78, emergency: 85 },
  layer: { alert: 70, danger: 76, emergency: 84 },
};

/**
 * Heat-stress risk from a THI value, calibrated per bird type and age.
 * Broilers ≥28 d (heavy, near market) use the early-onset bands; younger
 * broilers and layers use the standard poultry bands.
 * Returns 'comfort' | 'alert' | 'danger' | 'emergency'.
 */
export function thiRisk(thi, birdType = 'broiler', ageDays = null) {
  const v = Number(thi);
  if (Number.isNaN(v)) return 'comfort';
  const young = ageDays != null && Number(ageDays) < 28;
  const b = birdType === 'layer'
    ? BANDS.layer
    : young ? BANDS.broilerLight : BANDS.broilerHeavy;
  if (v >= b.emergency) return 'emergency';
  if (v >= b.danger) return 'danger';
  if (v >= b.alert) return 'alert';
  return 'comfort';
}

export const RISK_LABEL = {
  comfort: 'Comfort',
  alert: 'Alert',
  danger: 'Danger',
  emergency: 'Emergency',
};

/** Effective cooling (°C) from air movement — wind-chill on feathered birds. */
export function windChillDrop(airSpeedMs) {
  const v = Number(airSpeedMs);
  if (!v || v < 0.5) return 0;
  return 1.9 * Math.sqrt(v);
}

/** Age-wise brooding temperature targets (°C, air at chick level). */
export const BROODING_TARGETS = [
  { maxDay: 3, min: 33, max: 35, label: 'Day 1–3' },
  { maxDay: 7, min: 31, max: 33, label: 'Day 4–7' },
  { maxDay: 14, min: 29, max: 31, label: 'Day 8–14' },
  { maxDay: 21, min: 27, max: 29, label: 'Day 15–21' },
  { maxDay: 28, min: 24, max: 27, label: 'Day 22–28' },
  { maxDay: 9999, min: 20, max: 24, label: 'Day 29+' },
];

export function broodingTarget(ageDays) {
  const a = Number(ageDays) || 1;
  return BROODING_TARGETS.find((t) => a <= t.maxDay) || BROODING_TARGETS[BROODING_TARGETS.length - 1];
}

/** WMO weather code → short label (Open-Meteo codes). */
export function weatherLabel(code) {
  const c = Number(code);
  if (c === 0) return 'Clear';
  if (c === 1 || c === 2) return 'Partly cloudy';
  if (c === 3) return 'Cloudy';
  if (c === 45 || c === 48) return 'Fog';
  if (c >= 51 && c <= 57) return 'Drizzle';
  if (c >= 61 && c <= 67) return 'Rain';
  if (c >= 71 && c <= 77) return 'Snow';
  if (c >= 80 && c <= 82) return 'Showers';
  if (c === 85 || c === 86) return 'Snow showers';
  if (c >= 95) return 'Thunderstorm';
  return '—';
}

// ---------------------------------------------------------------------------
// Advisory rule engine
// ---------------------------------------------------------------------------

const A = (severity, category, title, why, actions) => ({
  severity, category, title, why, actions,
});

const SEV_ORDER = { emergency: 0, urgent: 1, warn: 2, info: 3 };

/**
 * Build weather advisories for one flock.
 *
 * @param {object} flock  { code, breedName, ageDays, feedType, birdType, vaccinationMode }
 * @param {object} wx     { current:{tempC, rh, windKmh, precip}, today:{tmin, tmax, rhMean, precipSum, precipProb, windMax, code}, week:[{date,tmin,tmax,rhMean,precipSum,precipProb,windMax,code}] }
 * @returns {Array} advisories sorted by severity
 */
export function buildAdvisories(flock, wx) {
  const birdType = flock.birdType === 'layer' ? 'layer' : 'broiler';
  const age = Number(flock.ageDays) || 1;
  const cur = wx.current || {};
  const today = wx.today || {};
  const week = Array.isArray(wx.week) ? wx.week : [];
  const out = [];

  const tmax = Number.isFinite(Number(today.tmax)) ? Number(today.tmax) : null;
  const tmin = Number.isFinite(Number(today.tmin)) ? Number(today.tmin) : null;
  const rh = cur.rh ?? today.rhMean ?? 60;
  const rhText = Math.round(today.rhMean ?? rh); // daytime mean RH for advisory text
  // Prefer the API's hourly-derived true peak THI for today; fall back to
  // daily max temp × daily MEAN RH (never current RH — peak heat and peak
  // humidity do not coincide, and mixing them inflates the estimate).
  const peakTHI = Number.isFinite(Number(wx.peakTHI)) && wx.peakTHI != null
    ? Number(wx.peakTHI)
    : tmax != null ? calcTHI(tmax, today.rhMean ?? rh) : null;
  const heat = peakTHI != null ? thiRisk(peakTHI, birdType, age) : 'comfort';
  const young = age <= 21; // chicks cannot thermoregulate well before ~2–3 weeks

  // ---------------- BROODING (young flocks) ----------------
  if (young) {
    const tg = broodingTarget(age);
    if (tmin != null && tmin < tg.min - 2.5) {
      out.push(A('urgent', 'brooding',
        `Brooding check — night will drop to ~${Math.round(tmin)}°C, target is ${tg.min}–${tg.max}°C`,
        'Chicks cannot regulate body temperature for the first ~2 weeks; a cold night now costs weight for the whole batch.',
        [
          `Pre-heat the brooder 2–3 h before lights-out; keep chick-level air at ${tg.min}–${tg.max}°C.`,
          'Seal side curtains fully at night but leave a 1–2 ft top gap for fresh air (ammonia still needs an exit).',
          'No drafts at floor level: below day 14 any air speed over ~0.3 m/s chills chicks.',
          'Check crop fill next morning — 95%+ of chicks should have full, soft crops 24 h after placement.',
          'Spread pattern tells the truth: chicks huddling = cold, chicks at the walls/panting = hot, even spread = right.',
        ]));
    }
    if (tmax != null && tmax > tg.max + 2.5) {
      out.push(A('urgent', 'brooding',
        `Brooding overheating risk — day will reach ~${Math.round(tmax)}°C, target is ${tg.min}–${tg.max}°C`,
        'Overheated chicks dehydrate and start panting; day-1–7 chicks tolerate heat worse than cold.',
        [
          `Reduce brooder heat so chick-level air stays at ${tg.min}–${tg.max}°C.`,
          'Keep cool fresh water available at all times; add a second drinker line in hot spells.',
          'Watch for panting and wing-spreading at the walls — lower the heat source or raise it.',
        ]));
    }
    if (tmin != null && tmin < 15) {
      out.push(A('info', 'air',
        'Cold-morning air quality — ventilate for the birds’ lungs, not just warmth',
        'At 20–25 ppm ammonia growth and FCR already suffer; welfare optimum is <10 ppm. Wet litter + sealed sheds raise it fast.',
        [
          'Run minimum ventilation even on cold mornings — a small top-gap or timer fan.',
          'Smell test: ammonia just noticeable to your nose ≈ 10–15 ppm → act before it harms birds.',
          'Keep litter dry around drinkers; stir caked spots daily.',
        ]));
    }
    if (age <= 3 && (tmin != null && tmin < 18 || tmax != null && tmax > 33)) {
      out.push(A('warn', 'handling',
        'Chick-arrival weather — plan transport in the mild hours',
        'Newly hatched chicks are chilled or heat-stressed easily during transport; arrival-day weather sets week-1 performance.',
        [
          'Receive chicks early morning in heat, or midday in cold — avoid the extremes.',
          'Pre-heat the shed 24 h ahead so floor and air are on target before the boxes open.',
          'Give water with glucose/electrolytes on arrival; feed after 1–2 h of drinking.',
        ]));
    }
  }

  // ---------------- HEAT (feathered birds) ----------------
  if (heat !== 'comfort' && !young) {
    const flockLabel = birdType === 'layer' ? 'layers' : 'broilers';
    if (heat === 'emergency') {
      out.push(A('emergency', 'heat',
        `HEAT EMERGENCY — peak THI ~${Math.round(peakTHI)} today (${Math.round(tmax)}°C, ${rhText}% RH)`,
        'Above THI 84 thermoregulation starts failing: panting cannot shed enough heat, mortality risk is acute — odds of death are ~3.7× higher under heat stress (Liu 2020 meta-analysis).',
        [
          'Start all fans + tunnel ventilation; target air speed 2.5–3 m/s over the birds (~3 °C wind-chill relief).',
          'Flush water lines mid-morning and keep water below ~20 °C — water demand roughly doubles.',
          'Drinking-water medication now: sodium bicarbonate 2 g/L + ascorbic acid (vitamin C) 1 g/L + potassium chloride (electrolyte pack) — replace lost bicarbonate and cut respiratory alkalosis.',
          `Stop feeding during peak heat (~10:00–17:00) — fed birds produce gut heat and die first; feed the main quota late evening and before dawn. (Finisher-weight ${flockLabel} are the most vulnerable.)`,
          'Fog/roof-wetting only if RH < 70% — above that, put every watt into air speed instead.',
          'No catching, moving, grading or vaccination today — handle only before 8:00 if unavoidable.',
          'Walk the shed at 14:00–17:00 and again at dusk; gasping birds on their backs = remove to cool corner immediately, call your vet if mortality rises above ~0.1%/day.',
        ]));
    } else if (heat === 'danger') {
      out.push(A('urgent', 'heat',
        `Heat stress danger — peak THI ~${Math.round(peakTHI)} (${Math.round(tmax)}°C, ${rhText}% RH)`,
        'In the danger band feed intake drops measurably and FCR worsens — feed intake explains ~63–67% of the growth loss in heat; the rest is heat load itself.',
        [
          'Shift main feeding to early morning + late evening + night; no feeding 11:00–16:00.',
          'Add electrolytes + vitamin C 1 g/L in drinking water for 3–5 days; a vitamin A/D/E/B-complex pack through the heat wave supports immunity.',
          'Provide ~25% extra drinker space and flush lines with cool water in the afternoon.',
          'Verify every fan works; tunnel mode with 2.5–3 m/s air speed gives ~3 °C effective relief (ΔT ≈ 1.9·√v).',
          'Wet the roof or run foggers only while RH < 70%; otherwise rely on air movement.',
          'Pause chlorination on extreme days and keep tanks shaded.',
        ]));
    } else { // alert
      out.push(A('warn', 'heat',
        `Mild heat load — peak THI ~${Math.round(peakTHI)} (${Math.round(tmax)}°C, ${rhText}% RH)`,
        'Panting begins in the alert band and water intake rises while feed intake starts to slip — acting now keeps it cheap.',
        [
          'Check that all fans and drinker nipples are working before the afternoon peak.',
          'Feed the biggest share of the day in the cool hours (early morning / after sunset).',
          'Keep water cool and tanks shaded; expect water intake up and feed down.',
          'Have electrolyte + vitamin C sachets in stock before the next step up.',
        ]));
    }

    // night relief
    if (tmin != null && tmin >= 26) {
      out.push(A('urgent', 'heat',
        `Warm night ahead (${Math.round(tmin)}°C) — birds get no recovery window`,
        'Heat mortality peaks at 18:00–22:00 after a hot day when night temperatures stay high — daytime load accumulates without relief.',
        [
          'Run fans / cooling through the entire night, not just the day.',
          'Do the main feeding between 20:00 and 06:00 when it is coolest.',
          'Extra waterers filled at bedtime; keep one person reachable for a dusk check.',
        ]));
    }

    // heat wave pre-warning (uses the 7-day outlook)
    const hotRun = week.filter((d) => Number(d.tmax) >= 35).length;
    if (hotRun >= 2) {
      out.push(A('warn', 'heat',
        `Heat wave pattern — ${hotRun} days ≥35°C in the 7-day outlook`,
        'Consecutive hot days compound: birds never fully recover, feed intake stays depressed and mortality risk stacks day over day.',
        [
          'Stock electrolytes, vitamin C and extra drinking equipment BEFORE the wave arrives.',
          'Test the generator / backup power and every fan today.',
          'Plan any harvest, transport or weighing for the coolest morning of the week.',
          'Consider lowering stocking density ~10–15% for the hot spell — crowding multiplies heat.',
        ]));
    }
  }

  // ---------------- HUMIDITY / COOLING TOOLS ----------------
  const rhNow = Number(cur.rh ?? today.rhMean ?? 0);
  if (!young && tmax != null && tmax >= 30 && rhNow >= 70) {
    out.push(A('warn', 'air',
      'Humid heat — panting efficiency collapses; air speed beats water sprays',
      'Birds cool by evaporating water in the respiratory tract — at high humidity panting sheds far less heat, and every 1 °C from cooling pads adds ~2.5% RH.',
      [
        'Prioritise tunnel air speed (2.5–3 m/s); go easy on foggers/pads today.',
        'Watch for wet litter under drinkers — raised humidity + wet litter invites coccidiosis; stir litter daily.',
        'Increase ventilation rate even at the cost of a slightly warmer shed — moisture must leave the house.',
      ]));
  }
  if (!young && tmax != null && tmax >= 32 && rhNow < 60) {
    out.push(A('info', 'air',
      'Dry heat — evaporative cooling works well today',
      'With RH below ~60%, pads/foggers can pull 3–5 °C off the inlet air at reasonable water use.',
      [
        'Run cooling pads/foggers through the afternoon — expect a real 3–5 °C drop.',
        'Each 1 °C of pad cooling raises incoming RH ~2.5% — keep house RH under ~70%.',
        'Keep pads flushed and descaled; dry pads cool nothing.',
      ]));
  }

  // ---------------- RAIN / MONSOON ----------------
  const rainToday = Number(today.precipSum) >= 1 || Number(today.precipProb) >= 60;
  const rainSoon = week.slice(0, 2).some((d) => Number(d.precipSum) >= 2 || Number(d.precipProb) >= 65);
  if (rainToday || rainSoon) {
    const items = [
      'Litter: keep ~3 in depth; rake twice daily; discard caked patches (press test — a ball that holds = too wet, >40% moisture). Spot-treat with slaked lime 1 kg + bleaching powder 150 g per 100 ft².',
      'Keep ~20% spare litter stored dry for emergency top-ups; treat fresh litter with 2% copper sulphate spray against mould.',
      'Feed: store bags on dunnage ≥1 ft off the floor, away from walls, FIFO; never use heated or caked bags — mould = mycotoxins. Keep 4–5 days of stock so rainy days never force a bad purchase.',
      'Water: acidify to pH 5.0–5.5, sanitise, and flush lines weekly — biofilms explode in the monsoon.',
      'Watch for coccidiosis and necrotic enteritis as litter dampens — check droppings daily (run a Poop Scan at the first suspicion).',
      'Roof: fix leaks now; clear the drain around the shed; 3–4 ft overhangs keep rain off curtains; open the top 1–2 ft of side curtains for ventilation without splash-in.',
    ];
    if (flock.vaccinationMode === 'NONE') {
      items.push('This batch is unvaccinated — monsoon disease pressure is the highest of the year. Tighten footbaths, water sanitisation and visitor control, and review the ND/IBD watch alerts daily.');
    } else {
      items.push('Confirm the anticoccidial strategy and add a broad-spectrum mycotoxin binder in feed for the monsoon weeks.');
    }
    out.push(A(rainToday ? 'urgent' : 'warn', 'rain',
      rainToday ? 'Rain today — monsoon protocol on' : 'Rain likely within 48 h — pre-monsoon prep',
      'Wet litter + warm shed is the perfect incubator: coccidian oocysts sporulate, mould grows on feed, and ammonia rises as litter cakes.',
      items));
  }

  // ---------------- COLD WAVE (feathered birds) ----------------
  if (!young && tmin != null && tmin <= 12) {
    const items = [
      'Seal side curtains with windbreaks on the windward side; keep bedding deep and dry (birds burn feed energy to stay warm).',
      'Expect feed intake up and FCR worse — budget feed; a small evening energy top-up helps night-time warmth.',
      'Balance ventilation: shed closed tight = ammonia and wet litter. Minimum ventilation must stay on; ammonia <25 ppm.',
      'Water lines on the windward wall can chill — check water temperature at the nipples in the morning.',
    ];
    if (tmin <= 8) {
      items.push('Cold wave: test brooder backup (gas/generator) TODAY; schedule any chick placement or transport for midday.');
      out.push(A('urgent', 'cold', `Cold wave — night ~${Math.round(tmin)}°C`, 'Cold stress diverts feed energy to body heat, slowing growth and inviting respiratory disease in sealed, humid sheds.', items));
    } else {
      out.push(A('warn', 'cold', `Cold spell — night ~${Math.round(tmin)}°C`, 'Below ~13 °C feathered birds eat measurably more just to stay warm; growth per kg feed drops.', items));
    }
  }

  // ---------------- WIND / STORM ----------------
  const windMax = Number(today.windMax) || 0;
  if (windMax >= 30) {
    out.push(A(windMax >= 40 ? 'urgent' : 'warn', 'handling',
      `Strong winds today (~${Math.round(windMax)} km/h)`,
      'Flapping curtains create drafts and panics flocks; young chicks are chilled by floor-level drafts above ~0.3 m/s.',
      [
        'Secure curtains, sheets and roof sheets; tie down anything loose.',
        young ? 'No air drafts at chick level — block gaps on the windward side.' : 'Check tunnel inlet pressure — gusts can stall fans or short-circuit airflow.',
        'Plan worker visits outside the gustiest hours; sudden noise + wind stresses flocks.',
      ]));
  }

  // ---------------- LAYER-SPECIFIC ----------------
  if (birdType === 'layer' && tmax != null && tmax >= 30) {
    out.push(A('warn', 'heat',
      `Egg output shield — day reaches ${Math.round(tmax)}°C`,
      'Above ~30 °C hens cut feed intake, and egg size, shell thickness and lay% slide within days; flushing lines in the afternoon measurably holds intake (Hy-Line).',
      [
        'Flush water lines mid-afternoon with cool water — cooled hens keep eating.',
        'Feed the calcium top-up (oyster shell / coarse limestone) in the evening — shell formation happens at night.',
        'Shift the main feed to early morning and late evening; keep lights steady so intake windows stay fixed.',
        'Collect eggs more often in hot hours and never leave eggs in a hot shed.',
      ]));
  }

  // ---------------- UNIVERSAL HANDLING NOTE ----------------
  if ((heat === 'danger' || heat === 'emergency') && flock.vaccinationMode !== 'NONE') {
    out.push(A('info', 'handling',
      'Vaccination timing during this heat spell',
      'Stressors stack: heat-stressed birds respond poorly to vaccines and handled birds die first in the afternoon peak.',
      [
        'If a dose falls on a danger/emergency THI day, do it before 8:00 or postpone to the coolest day of the week (vet-approved).',
        'No feed change on heat-stress days either — off-feed birds reject sudden texture switches.',
      ]));
  }

  if (!out.length) {
    out.push(A('info', 'ok',
      'Weather is in the comfort band today',
      'THI is below the stress threshold for this flock’s age — a good day for routine work: weighing, feed changes, or catching.',
      ['Routine management is fine today. Check the 7-day outlook below to pre-plan hotter or wetter days.']));
  }

  return out.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
}

/** Peak-THI risk for a forecast day (planning view — worst case assumes
 *  mature birds, i.e. the heavy-broiler bands). */
export function dayRisk(day, birdType = 'broiler') {
  const thi = calcTHI(day.tmax, day.rhMean ?? 60);
  return { thi, risk: thiRisk(thi, birdType, null) };
}

/** One-line "focus action" per risk level for the 7-day table. */
export const FOCUS_BY_RISK = {
  comfort: 'Routine work day',
  alert: 'Fans + cool-hour feeding',
  danger: 'Electrolytes + feed shift + air speed',
  emergency: 'Emergency cooling — no handling',
};
