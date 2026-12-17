import { describe, expect, it } from 'vitest'
import {
  MAX_PROOF_BYTES,
  MAX_PROOF_IMAGE_BYTES,
  proofFileError,
  scaledDimensions,
} from './proof'

describe('proofFileError (Phase 11 camera photos)', () => {
  it('accepts a large phone photo because it is compressed before upload', () => {
    expect(proofFileError({ type: 'image/jpeg', size: 12 * 1024 * 1024 })).toBeNull()
    expect(proofFileError({ type: 'image/png', size: MAX_PROOF_IMAGE_BYTES })).toBeNull()
  })

  it('still rejects an image too large to compress sensibly', () => {
    expect(proofFileError({ type: 'image/jpeg', size: MAX_PROOF_IMAGE_BYTES + 1 })).toBe('size')
  })

  it('keeps PDFs under the 5 MB storage cap (they cannot be compressed)', () => {
    expect(proofFileError({ type: 'application/pdf', size: MAX_PROOF_BYTES - 1 })).toBeNull()
    expect(proofFileError({ type: 'application/pdf', size: MAX_PROOF_BYTES + 1 })).toBe('size')
  })

  it('rejects other file types', () => {
    expect(proofFileError({ type: 'image/heic', size: 1000 })).toBe('type')
    expect(proofFileError({ type: 'text/plain', size: 1000 })).toBe('type')
  })
})

describe('scaledDimensions', () => {
  it('fits a landscape photo inside the longest edge', () => {
    expect(scaledDimensions(4000, 3000)).toEqual({ width: 1600, height: 1200 })
  })

  it('fits a portrait photo inside the longest edge', () => {
    expect(scaledDimensions(3000, 4000)).toEqual({ width: 1200, height: 1600 })
  })

  it('leaves a small image unchanged', () => {
    expect(scaledDimensions(800, 600)).toEqual({ width: 800, height: 600 })
  })
})
