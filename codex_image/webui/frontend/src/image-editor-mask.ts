import { translate } from "./i18n";

// A mask uses opaque white for the edit region. The working layer uses a
// transparent background so the original remains visible while painting.
export function maskPixelsFromOverlay(pixels: Uint8ClampedArray): boolean {
  let painted = false;
  for (let i = 0; i < pixels.length; i += 4) {
    const value = pixels[i + 3]! >= 128 ? 255 : 0;
    painted ||= value === 255;
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
    pixels[i + 3] = 255;
  }
  return painted;
}

export function overlayPixelsFromMask(pixels: Uint8ClampedArray): void {
  for (let i = 0; i < pixels.length; i += 4) {
    const painted = pixels[i]! >= 128;
    pixels[i] = 255;
    pixels[i + 1] = 59;
    pixels[i + 2] = 48;
    pixels[i + 3] = painted ? 255 : 0;
  }
}

export function binaryMaskCanvas(layer: HTMLCanvasElement): HTMLCanvasElement | null {
  const mask = document.createElement("canvas");
  mask.width = layer.width;
  mask.height = layer.height;
  const ctx = mask.getContext("2d");
  const pixels = layer.getContext("2d")?.getImageData(0, 0, layer.width, layer.height);
  if (!ctx || !pixels) throw new Error(translate("imageEditor.canvasCreateFailed"));
  if (!maskPixelsFromOverlay(pixels.data)) return null;
  ctx.putImageData(pixels, 0, 0);
  return mask;
}
