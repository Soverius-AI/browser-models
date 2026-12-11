/** How the incident card shows a severity. The classes are here, where Tailwind finds them. */
export interface IncidentLook {
  /** Severity 1, 2 or 3 as a word. */
  readonly label: string;
  /** What the severity means for the on-call team. */
  readonly note: string;
  readonly icon: string;
  /** The daisyUI badge classes. */
  readonly badge: string;
  /** The classes of the round icon background. */
  readonly accent: string;
  /** How many of the three bars of the severity meter are filled. */
  readonly level: number;
}

const LOOKS: Readonly<Record<string, IncidentLook>> = {
  sev1: {
    label: 'Critical',
    note: 'Customers are affected. The on-call team is paged.',
    icon: '🚨',
    badge: 'badge badge-error',
    accent: 'bg-error/15 text-error',
    level: 3,
  },
  sev2: {
    label: 'Major',
    note: 'A service is degraded. The on-call team is on it.',
    icon: '⚠️',
    badge: 'badge badge-warning',
    accent: 'bg-warning/15 text-warning',
    level: 2,
  },
  sev3: {
    label: 'Minor',
    note: 'Low impact. Handled during working hours.',
    icon: 'ℹ️',
    badge: 'badge badge-info',
    accent: 'bg-info/15 text-info',
    level: 1,
  },
};

const UNKNOWN: IncidentLook = {
  label: 'Unrated',
  note: 'The severity is not set yet.',
  icon: '📋',
  badge: 'badge badge-neutral',
  accent: 'bg-base-200',
  level: 0,
};

/** The look of a severity such as `sev1`; a severity the table does not know looks neutral. */
export function incidentLook(severity: string | undefined): IncidentLook {
  const key = (severity ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return LOOKS[key] ?? UNKNOWN;
}

/** The three bars of the severity meter, with the classes of each. */
export function incidentBars(look: IncidentLook): readonly string[] {
  return [1, 2, 3].map((bar) =>
    bar <= look.level
      ? 'h-1.5 flex-1 rounded-full bg-current'
      : 'h-1.5 flex-1 rounded-full bg-base-300',
  );
}
