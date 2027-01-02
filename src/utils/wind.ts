/** 蒲福风级换算：输入 km/h，返回 0-12 级 */
export function beaufortScaleFromSpeedKmh(speedKmh: number): number {
  if (!Number.isFinite(speedKmh) || speedKmh < 1) return 0
  if (speedKmh < 6) return 1
  if (speedKmh < 12) return 2
  if (speedKmh < 20) return 3
  if (speedKmh < 29) return 4
  if (speedKmh < 39) return 5
  if (speedKmh < 50) return 6
  if (speedKmh < 62) return 7
  if (speedKmh < 75) return 8
  if (speedKmh < 89) return 9
  if (speedKmh < 103) return 10
  if (speedKmh < 118) return 11
  return 12
}

/** 和风方位代码 → 8 方位中文；未知代码返回空字符串 */
export function compassToChineseDirection(code?: string | null): string {
  if (!code) return ''
  const key = String(code).trim().toLowerCase()
  const map: Record<string, string> = {
    n: '北', nne: '北', nnw: '北',
    ne: '东北', ene: '东北',
    e: '东', ese: '东',
    se: '东南', sse: '东南',
    s: '南', ssw: '南',
    sw: '西南', wsw: '西南',
    w: '西', wnw: '西',
    nw: '西北',
  }
  return map[key] || ''
}

/** 风向角度（度，0=北顺时针）→ 8 方位中文 */
export function degreesToChineseDirection(degrees?: number | null): string {
  if (degrees === undefined || degrees === null || !Number.isFinite(degrees)) return ''
  const normalized = ((degrees % 360) + 360) % 360
  const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']
  return names[Math.round(normalized / 45) % 8]
}

/** 优先使用接口给出的风力等级，缺失时按 km/h 风速用蒲福风级兜底 */
export function resolveWindScale(scale?: unknown, speedKmh?: number): number | undefined {
  const value = typeof scale === 'object' && scale !== null && 'value' in scale
    ? (scale as { value?: unknown }).value
    : scale
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value))
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Math.max(0, Math.round(Number(value)))
  }
  if (typeof speedKmh === 'number' && Number.isFinite(speedKmh)) {
    return beaufortScaleFromSpeedKmh(speedKmh)
  }
  return undefined
}
