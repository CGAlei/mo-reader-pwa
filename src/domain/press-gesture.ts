export const LONG_PRESS_DELAY_MS = 650;
export const LONG_PRESS_MOVE_TOLERANCE_PX = 14;

export function exceedsPressMovement(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  tolerance = LONG_PRESS_MOVE_TOLERANCE_PX,
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) > tolerance;
}
