/** Height helpers. height_cm is the canonical stored value; ft/in is a display/input unit. */

export const CM_PER_INCH = 2.54
export const MIN_HEIGHT_CM = 100
export const MAX_HEIGHT_CM = 260

export function cmToInches(cm: number): number {
  return cm / CM_PER_INCH
}

export function inchesToCm(inches: number): number {
  return inches * CM_PER_INCH
}

/** Whole feet + inches (inches rounded to nearest; 12" rolls over to the next foot). */
export function cmToFeetInches(cm: number): { feet: number; inches: number } {
  const total = Math.round(cmToInches(cm))
  return { feet: Math.floor(total / 12), inches: total % 12 }
}

export function feetInchesToCm(feet: number, inches: number): number {
  return Math.round(inchesToCm(feet * 12 + inches))
}

export function formatFeetInches(cm: number): string {
  const { feet, inches } = cmToFeetInches(cm)
  return feet + "'" + inches + '"'
}

/** e.g. 185 -> 185 cm (6'1") */
export function formatHeight(cm: number | null | undefined): string {
  if (cm == null || !Number.isFinite(cm)) return '–'
  return Math.round(cm) + ' cm (' + formatFeetInches(cm) + ')'
}

export function isValidHeightCm(cm: number | null | undefined): boolean {
  return cm == null || (Number.isFinite(cm) && cm >= MIN_HEIGHT_CM && cm <= MAX_HEIGHT_CM)
}
