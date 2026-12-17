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
