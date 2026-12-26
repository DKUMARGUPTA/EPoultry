// ---------------------------------------------------------------------------
// Standard broiler vaccination templates (editable defaults).
// Common Indian broiler practice. These are STARTING TEMPLATES only —
// always follow the program prescribed by your veterinarian for your region.
// Farmers differ: some follow the full program, some a minimal ND+IBD core,
// some keep biosecurity-only (no vaccination). All three are supported.
// ---------------------------------------------------------------------------

export const VACCINE_PROGRAMS = {
  standard: {
    id: 'standard',
    label: 'Full program (recommended)',
    desc: 'Complete protection: Marek’s, ND-IB, IBD boosters, optional Fowl Pox.',
    items: [
      { dayNumber: 1,  vaccine: "Marek's Disease (HVT)",        method: 'Injection',      dose: '0.2 ml sub-cutaneous', note: 'Usually given at hatchery' },
      { dayNumber: 3,  vaccine: 'Newcastle + Bronchitis (ND-IB)', method: 'Eye drop',     dose: '1 drop per bird',      note: 'Lasota + H120 strain' },
      { dayNumber: 7,  vaccine: 'IBD / Gumboro (first dose)',   method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
      { dayNumber: 14, vaccine: 'IBD / Gumboro (booster)',      method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
      { dayNumber: 21, vaccine: 'Newcastle (Lasota booster)',   method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
      { dayNumber: 28, vaccine: 'Fowl Pox (if area risk)',      method: 'Wing web',       dose: '0.01 ml',              note: 'Optional — as per vet advice' },
    ],
  },
  minimal: {
    id: 'minimal',
    label: 'Minimal core program',
    desc: 'ND + IBD protection only — common where disease pressure is low or cost is tight.',
    items: [
      { dayNumber: 3,  vaccine: 'Newcastle + Bronchitis (ND-IB)', method: 'Eye drop',     dose: '1 drop per bird',      note: 'Lasota + H120 strain' },
      { dayNumber: 7,  vaccine: 'IBD / Gumboro (first dose)',   method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
      { dayNumber: 14, vaccine: 'IBD / Gumboro (booster)',      method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
      { dayNumber: 21, vaccine: 'Newcastle (Lasota booster)',   method: 'Drinking water', dose: '1 dose per bird',      note: 'Withhold water 2 hrs before' },
    ],
  },
};

// Back-compat export used by existing pages.
export const VACCINE_TEMPLATE = VACCINE_PROGRAMS.standard.items;

export function templateDescription(program = 'standard') {
  const items = (VACCINE_PROGRAMS[program] || VACCINE_PROGRAMS.standard).items;
  return items.map((v) => `Day ${v.dayNumber}: ${v.vaccine} (${v.method})`).join(' | ');
}

export const VACCINE_METHODS = ['Eye drop', 'Drinking water', 'Injection', 'Wing web', 'Spray', 'Gel'];
