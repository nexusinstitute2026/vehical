import {
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage'
import { getStorageInstance } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { todayBusinessDate } from '@/lib/dates'
import {
  MAX_PROOF_BYTES,
  proofFileError,
  scaledDimensions,
} from '@/components/proof'

export { ALLOWED_PROOF_TYPES, MAX_PROOF_BYTES, MAX_PROOF_IMAGE_BYTES } from '@/components/proof'

/** Returns 'type' | 'size', or null when the file is acceptable. */
export function validateProofFile(file: File): string | null {
  return proofFileError(file)
}

function extForMime(mime: string): string {
  switch (mime) {
    case 'application/pdf':
      return 'pdf'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/jpeg':
    default:
      return 'jpg'
  }
}

interface PreparedProof {
  blob: Blob
  ext: string
  contentType: string
}

/**
 * Photos are resized/re-encoded in the browser before upload (canvas, no
 * dependency) so a phone camera photo lands well under the 5 MB Storage
 * rule. Compression retries smaller/lower-quality until the result fits;
 * if it still cannot fit, the upload is refused instead of sending a file
 * the rules would reject. PDFs and already-small images pass through with
 * their exact MIME type and extension preserved.
 */
async function prepareFile(file: File): Promise<PreparedProof> {
  const original: PreparedProof = {
    blob: file,
    ext: extForMime(file.type),
    contentType: file.type,
  }
  if (!file.type.startsWith('image/')) return original
  try {
    const bitmap = await createImageBitmap(file)
    const needsResize = Math.max(bitmap.width, bitmap.height) > 1600
    if (!needsResize && file.size < 600 * 1024) {
      bitmap.close()
      return original
    }
    // Each attempt shrinks the longest edge and the JPEG quality; the first
    // result under the cap wins. 1600px/q0.8 is plenty to read a receipt.
    const attempts: { maxDim: number; quality: number }[] = [
      { maxDim: 1600, quality: 0.8 },
      { maxDim: 1280, quality: 0.72 },
      { maxDim: 1024, quality: 0.65 },
      { maxDim: 800, quality: 0.6 },
    ]
    let smallest: Blob | null = null
    for (const attempt of attempts) {
      const { width, height } = scaledDimensions(bitmap.width, bitmap.height, attempt.maxDim)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) break
      ctx.drawImage(bitmap, 0, 0, width, height)
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', attempt.quality),
      )
      if (!blob) continue
      if (!smallest || blob.size < smallest.size) smallest = blob
      if (blob.size < MAX_PROOF_BYTES) break
    }
    bitmap.close()
    if (smallest && smallest.size < MAX_PROOF_BYTES) {
      // Keep the original when it is already smaller (e.g. a small PNG).
      if (file.size < MAX_PROOF_BYTES && file.size <= smallest.size) return original
      return { blob: smallest, ext: 'jpg', contentType: 'image/jpeg' }
    }
    if (file.size < MAX_PROOF_BYTES) return original
    throw new AppError('invalid', 'Proof photo could not be compressed under 5 MB')
  } catch (error) {
    if (error instanceof AppError) throw error
    if (file.size < MAX_PROOF_BYTES) return original
    throw new AppError('invalid', 'Proof photo could not be compressed under 5 MB')
  }
}

export interface UploadedProof {
  url: string
  path: string
}

/** Uploads to proofs/{uid}/{yyyy}/{mm}/{uuid}.{ext} and returns the download URL. */
export async function uploadProof(
  file: File,
  uid: string,
  onProgress?: (percent: number) => void,
): Promise<UploadedProof> {
  const invalid = validateProofFile(file)
  if (invalid === 'type') throw new AppError('invalid', 'Only JPG, PNG, WebP or PDF files are allowed')
  if (invalid === 'size') throw new AppError('invalid', 'Proof file is too large')

  const prepared = await prepareFile(file)
  const ymd = todayBusinessDate()
  const [yyyy, mm] = ymd.split('-')
  const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const path = `proofs/${uid}/${yyyy}/${mm}/${id}.${prepared.ext}`
  const storageRef = ref(getStorageInstance(), path)

  const task = uploadBytesResumable(storageRef, prepared.blob, { contentType: prepared.contentType })
  await new Promise<void>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0) {
          onProgress?.(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100))
        }
      },
      (error) => reject(error),
      () => resolve(),
    )
  })
  const url = await getDownloadURL(storageRef)
  onProgress?.(100)
  return { url, path }
}
