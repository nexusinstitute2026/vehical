export interface ProofValue {
  url: string | null
  path: string | null
}

export const EMPTY_PROOF: ProofValue = { url: null, path: null }

export function isImageUrl(url: string): boolean {
  return /\.(jpe?g|png|webp|gif)(\?|#|$)/i.test(url)
}

export function isPdfUrl(url: string, storagePath?: string | null): boolean {
  if (storagePath && /\.pdf$/i.test(storagePath)) return true
  try {
    const pathname = new URL(url).pathname
    if (/\.pdf$/i.test(pathname)) return true
    return /\.pdf$/i.test(decodeURIComponent(pathname))
  } catch {
    return /\.pdf(\?|#|$)/i.test(url)
  }
}

/* ------------------------------------------------- proof file acceptance */

/** Storage rules cap every uploaded proof at 5 MB. */
export const MAX_PROOF_BYTES = 5 * 1024 * 1024
/**
 * A phone camera photo is often 6-15 MB before compression. Images up to
 * this size are accepted because the browser compresses them under the
 * 5 MB cap before upload (Phase 11); PDFs cannot be compressed, so they
 * must already be under the cap.
 */
export const MAX_PROOF_IMAGE_BYTES = 30 * 1024 * 1024
export const ALLOWED_PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']

/** Returns 'type' | 'size', or null when the file is acceptable. */
export function proofFileError(file: { type: string; size: number }): 'type' | 'size' | null {
  if (!ALLOWED_PROOF_TYPES.includes(file.type)) return 'type'
  const limit = file.type.startsWith('image/') ? MAX_PROOF_IMAGE_BYTES : MAX_PROOF_BYTES
  if (file.size > limit) return 'size'
  return null
}

/** Longest edge a compressed proof photo is resized to. */
export const PROOF_MAX_DIMENSION = 1600

/** Dimensions after fitting width/height inside maxDim, aspect preserved. */
export function scaledDimensions(
  width: number,
  height: number,
  maxDim: number = PROOF_MAX_DIMENSION,
): { width: number; height: number } {
  const scale = Math.min(1, maxDim / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}
