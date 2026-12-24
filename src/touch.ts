/**
 * Reshapes how hard a key was struck. Sensitivity runs from -100 to 100:
 * above 0 soft playing sounds louder, below 0 it takes more force, 0 changes nothing.
 */
export function applyTouch(velocity: number, sensitivity: number): number {
  const curve = 4 ** (-sensitivity / 100);
  return Math.min(127, Math.max(1, Math.round(127 * (velocity / 127) ** curve)));
}
