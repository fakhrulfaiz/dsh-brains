/** The pictures of a message as an agent takes them: the harness shrinks them as for its own models. */
import type { ImageBlock } from '@deepseek-ai/dsh-llm'
import type { BrainImage } from './types.ts'

/** Longer sides are made this long. */
const MAX_SIDE = 2000
/** 5 MB once written as base64, which is what Claude takes. */
const MAX_BYTES = 3_750_000
const GOOD_BYTES = 1_000_000
const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

/** The part of the harness's attachment service used here. */
export interface PictureStore {
  readImageRequest(
    ref: ImageBlock['attachment'],
    target: { width: number; height: number; maxImageBytes: number; imageTargetBytes: number },
    signal?: AbortSignal,
  ): Promise<{ data: Uint8Array; mediaType: string }>
}

/** `notes` says in words which pictures could not be used. */
export async function pictures(store: PictureStore | undefined, blocks: readonly ImageBlock[], signal: AbortSignal): Promise<{ images: BrainImage[]; notes: string[] }> {
  const images: BrainImage[] = []
  const notes: string[] = []
  for (const { attachment, offloaded } of blocks) {
    const named = attachment.name === undefined ? 'A picture' : `The picture "${attachment.name}"`
    try {
      if (store === undefined || offloaded === true) throw new Error('not kept here')
      const scale = Math.min(1, MAX_SIDE / Math.max(attachment.width, attachment.height))
      const { data, mediaType } = await store.readImageRequest(attachment, {
        width: Math.max(1, Math.floor(attachment.width * scale)), height: Math.max(1, Math.floor(attachment.height * scale)),
        maxImageBytes: MAX_BYTES, imageTargetBytes: GOOD_BYTES,
      }, signal)
      if (!TYPES.has(mediaType) || data.byteLength > MAX_BYTES) throw new Error('not a picture an agent takes')
      images.push({ mediaType, data: Buffer.from(data).toString('base64') })
    } catch {
      signal.throwIfAborted()
      notes.push(`[${named} was attached, but it could not be passed on to you. Tell the person.]`)
    }
  }
  return { images, notes }
}
