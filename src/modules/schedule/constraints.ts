export const CONSTRAINT_TYPES = [
  "ASAP",
  "ALAP",
  "MSO",
  "MFO",
  "SNET",
  "SNLT",
  "FNET",
  "FNLT",
] as const;

export type ConstraintType = (typeof CONSTRAINT_TYPES)[number];

/** MSPDI ConstraintType integer → EdgeProjects code. */
export const CONSTRAINT_FROM_MSP: Record<number, ConstraintType> = {
  0: "ASAP",
  1: "ALAP",
  2: "MSO",
  3: "MFO",
  4: "SNET",
  5: "SNLT",
  6: "FNET",
  7: "FNLT",
};

export const CONSTRAINT_TO_MSP: Record<ConstraintType, number> = {
  ASAP: 0,
  ALAP: 1,
  MSO: 2,
  MFO: 3,
  SNET: 4,
  SNLT: 5,
  FNET: 6,
  FNLT: 7,
};

export const CONSTRAINT_LABEL: Record<ConstraintType, string> = {
  ASAP: "As soon as possible",
  ALAP: "As late as possible",
  MSO: "Must start on",
  MFO: "Must finish on",
  SNET: "Start no earlier than",
  SNLT: "Start no later than",
  FNET: "Finish no earlier than",
  FNLT: "Finish no later than",
};

export const CONSTRAINT_NEEDS_DATE = new Set<ConstraintType>([
  "MSO",
  "MFO",
  "SNET",
  "SNLT",
  "FNET",
  "FNLT",
]);

export function constraintFromMsp(n: number | null | undefined): ConstraintType {
  if (n == null || !Number.isFinite(n)) return "ASAP";
  return CONSTRAINT_FROM_MSP[n] ?? "ASAP";
}

export function constraintOf(
  raw: string | null | undefined
): ConstraintType {
  if (raw && (CONSTRAINT_TYPES as readonly string[]).includes(raw)) {
    return raw as ConstraintType;
  }
  return "ASAP";
}
