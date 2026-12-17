import {
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage'
import { getStorageInstance } from '@/lib/firebase'
import { AppError } from '@/lib/errors'
import { todayBusinessDate } from '@/lib/dates'

export const MAX_PROOF_BYTES = 5 * 1024 * 1024
export const ALLOWED_PROOF_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']

/** Returns an error message key, or null when the file is acceptable. */
export function validateProofFile(file: File): string | null {
  if (!ALLOWED_PROOF_TYPES.includes(file.type)) return 'type'
  if (file.size > MAX_PROOF_BYTES) return 'size'
  return null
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
 * Large photos are resized/re-encoded in the browser before upload so a phone
 * photo stays well under the 5 MB rule. PDFs and small images pass through with
 * their exact MIME type and file extension preserved.
 */
async function prepareFile(file: File): Promise<PreparedProof> {
  const original: PreparedProof = {
    blob: file,
    ext: extForMime(file.type),
    contentType: file.type,
  }
  if (!file.type.startsWith('image/') || file.size < 600 * 1024) return original
  try {
    const bitmap = await createImageBitmap(file)
    const maxDim = 1600
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close()
      return original
    }
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.8),
    )
    if (blob && blob.size < file.size) {
      return { blob, ext: 'jpg', contentType: 'image/jpeg' }
    }
    return original
  } catch {
    return original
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
  if (invalid === 'size') throw new AppError('invalid', 'Proof file must be 5 MB or smaller')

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
