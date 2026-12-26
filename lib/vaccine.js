// ---------------------------------------------------------------------------
// Standard broiler vaccination template (editable defaults).
// Common Indian broiler practice. This is a STARTING TEMPLATE only —
// always follow the program prescribed by your veterinarian for your region.
// ---------------------------------------------------------------------------

export const VACCINE_TEMPLATE = [
  { dayNumber: 1,  vaccine: "Marek's Disease (HVT)",        method: 'Injection',      dose: '0.2 ml sub-cutaneous', note: 'Usually given at hatchery' },
  { dayNumber: 3,  vaccine: 'Newcastle + Bronchitis (ND-IB)', method: 'Eye drop',     dose: '1 drop per bird',      note: 'Lasota + H120 strain' },
  { dayNumber: 7,  vaccine: 'IBD / Gumboro (first dose)',   method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
  { dayNumber: 14, vaccine: 'IBD / Gumboro (booster)',      method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
  { dayNumber: 21, vaccine: 'Newcastle (Lasota booster)',   method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
  { dayNumber: 28, vaccine: 'Fowl Pox (if area risk)',      method: 'Wing web',       dose: '0.01 ml',              note: 'Optional — as per vet advice' },
];

export function templateDescription() {
  return VACCINE_TEMPLATE.map((v) => `Day ${v.dayNumber}: ${v.vaccine} (${v.method})`).join(' | ');
}
