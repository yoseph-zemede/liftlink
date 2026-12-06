// Plate maths and unit conversion. Pure functions, no React or browser APIs.

export type Unit = 'kg' | 'lb';

export const DEFAULT_SETUP: Record<Unit, { bar: number; plates: number[] }> = {
  kg: { bar: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25] },
  lb: { bar: 45, plates: [45, 35, 25, 10, 5, 2.5] },
};
/** Plates a gym might own, for the settings screen. */
export const STANDARD_PLATES: Record<Unit, number[]> = {
  kg: [25, 20, 15, 10, 5, 2.5, 1.25, 0.5],
  lb: [55, 45, 35, 25, 10, 5, 2.5, 1.25],
};

export interface PlateResult {
  perSide: { plate: number; count: number }[];
  /** The closest weight the available plates can actually make without going over. */
  achievable: number;
  exact: boolean;
  belowBar: boolean;
}

const hundredths = (n: number) => Math.round(n * 100);

/**
 * Which plates go on each side of the bar for a target total weight. Greedy from the heaviest plate,
 * which is optimal for the usual plate sets. Works in whole hundredths to avoid floating point drift.
 */
export function platesFor(target: number, bar: number, available: number[]): PlateResult {
  const t = hundredths(target);
  const b = hundredths(bar);
  if (t < b) return { perSide: [], achievable: bar, exact: false, belowBar: true };

  let remaining = t - b; // both sides together
  const perSide: PlateResult['perSide'] = [];
  const sizes = [...new Set(available.filter((p) => p > 0))].sort((x, y) => y - x);
  for (const plate of sizes) {
    const pair = 2 * hundredths(plate);
    const count = Math.floor(remaining / pair);
    if (count > 0) {
      perSide.push({ plate, count });
      remaining -= count * pair;
    }
  }
  return { perSide, achievable: (t - remaining) / 100, exact: remaining === 0, belowBar: false };
}

export function describePlates(r: PlateResult, bar: number, unit: Unit): string {
  if (r.belowBar) return `That is below the ${bar} ${unit} bar.`;
  const list = r.perSide.map((p) => (p.count > 1 ? `${p.count} × ${p.plate}` : String(p.plate))).join(' + ');
  if (r.exact) return r.perSide.length === 0 ? 'Just the bar.' : `Per side: ${list}`;
  return r.perSide.length === 0 ? `Closest is the bar alone (${bar} ${unit}).` : `Per side: ${list} (closest: ${r.achievable} ${unit})`;
}

const LB_PER_KG = 2.2046226218;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Body weight is stored in kilograms; show it in the person's unit. */
export const kgToUnit = (unit: Unit, kg: number) => (unit === 'lb' ? round1(kg * LB_PER_KG) : round1(kg));
export const unitToKg = (unit: Unit, value: number) => Math.round((unit === 'lb' ? value / LB_PER_KG : value) * 100) / 100;

const CM_PER_IN = 2.54;
/** Body measurements are stored in centimetres; people who use pounds see and type inches. */
export const cmToUnit = (unit: Unit, cm: number) => (unit === 'lb' ? Math.round((cm / CM_PER_IN) * 10) / 10 : Math.round(cm * 10) / 10);
export const unitToCm = (unit: Unit, value: number) => Math.round((unit === 'lb' ? value * CM_PER_IN : value) * 10) / 10;
export const lengthLabel = (unit: Unit) => (unit === 'lb' ? 'in' : 'cm');
