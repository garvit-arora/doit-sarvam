// Pure, deterministic multi-display & DPI coordinate mapping utilities.
// Ensures pointer clicks and annotations never land on the wrong monitor or off-screen.

import type { DisplayInfo } from '../shared/types'

export interface PhysicalPoint {
  x: number
  y: number
  displayId: string
  clamped: boolean
}

/**
 * Maps normalized (0..1, 0..1) coordinates on a selected display into
 * safe physical desktop coordinates, accounting for monitor offset & DPI scaling.
 */
export function mapNormalizedToDisplay(
  normX: number,
  normY: number,
  display: DisplayInfo
): PhysicalPoint {
  const clamped = normX < 0 || normX > 1 || normY < 0 || normY > 1
  const nx = Math.max(0, Math.min(1, Number.isFinite(normX) ? normX : 0.5))
  const ny = Math.max(0, Math.min(1, Number.isFinite(normY) ? normY : 0.5))

  const x = Math.round(display.x + nx * Math.max(1, display.width - 1))
  const y = Math.round(display.y + ny * Math.max(1, display.height - 1))

  return { x, y, displayId: display.id, clamped }
}

/**
 * Maps image pixel coordinates (from a captured screenshot of size imgW x imgH)
 * to physical desktop coordinates on the target display (handles Retina/HiDPI scaling).
 */
export function mapScreenshotPixelToDisplay(
  pixelX: number,
  pixelY: number,
  imgWidth: number,
  imgHeight: number,
  display: DisplayInfo
): PhysicalPoint {
  if (imgWidth <= 0 || imgHeight <= 0) {
    return {
      x: display.x + Math.round(display.width / 2),
      y: display.y + Math.round(display.height / 2),
      displayId: display.id,
      clamped: true
    }
  }
  return mapNormalizedToDisplay(pixelX / imgWidth, pixelY / imgHeight, display)
}

/**
 * Checks whether a physical desktop point lies strictly inside any known display.
 */
export function isPointInsideDisplay(x: number, y: number, display: DisplayInfo): boolean {
  return (
    x >= display.x &&
    x < display.x + display.width &&
    y >= display.y &&
    y < display.y + display.height
  )
}
