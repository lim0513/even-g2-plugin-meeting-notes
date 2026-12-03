// 手机上拍的照片缩小成能存、能发的 JPEG。
//
// 手机原图动辄 3–4 MB：发给 AI 的接口单张上限 5 MB 左右，Anthropic 说长边超过 1568px 会先被缩小再算 token，
// 存进 SDK 存储更要省。用 <img> 解码：iOS 画到 canvas 时会按 EXIF 方向转正。只能在浏览器里跑（canvas）。
export type Shrunk = {
  /** JPEG 字节（存储用） */
  jpeg: Uint8Array
  /** 同一张的 base64 正文，不带 data: 前缀（发给 AI 用） */
  base64: string
  width: number
  height: number
  /** 小图的 data URL（列表、面板里显示用） */
  thumb: string
}

export type ShrinkOptions = {
  /** 长边上限，默认 1568 */
  max?: number
  /** JPEG 质量，默认 0.85 */
  quality?: number
  /** 小图长边，默认 320 */
  thumbMax?: number
  thumbQuality?: number
}

export async function shrinkImage(file: Blob, o: ShrinkOptions = {}): Promise<Shrunk> {
  const max = o.max ?? 1568
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = () => rej(new Error('decode failed: ' + (file.type || 'unknown type')))
      i.src = url
    })
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const width = Math.max(1, Math.round(img.naturalWidth * k))
    const height = Math.max(1, Math.round(img.naturalHeight * k))
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    c.getContext('2d')!.drawImage(img, 0, 0, width, height)
    const dataUrl = c.toDataURL('image/jpeg', o.quality ?? 0.85)
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    const bin = atob(base64)
    const jpeg = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i)
    const tmax = o.thumbMax ?? 320
    const tk = Math.min(1, tmax / Math.max(width, height))
    const tc = document.createElement('canvas')
    tc.width = Math.max(1, Math.round(width * tk))
    tc.height = Math.max(1, Math.round(height * tk))
    tc.getContext('2d')!.drawImage(c, 0, 0, tc.width, tc.height)
    return { jpeg, base64, width, height, thumb: tc.toDataURL('image/jpeg', o.thumbQuality ?? 0.7) }
  } finally {
    URL.revokeObjectURL(url)
  }
}
