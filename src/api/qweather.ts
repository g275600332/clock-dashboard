import type { AirQualityApiResponse, WeatherApiResponse } from './types'
import { mapQweatherIconToWmo } from '../utils/weather'
import { compassToChineseDirection, degreesToChineseDirection, resolveWindScale } from '../utils/wind'

interface QweatherValue { value: number, unit?: string }
interface QweatherCurrentResponse {
  condition?: { text: string, code: string }
  temperature?: QweatherValue
  feelsLike?: QweatherValue
  humidity?: number
  wind?: {
    speed?: QweatherValue
    scale?: number | QweatherValue
    direction?: string | { compass?: string, degree?: number }
    compass?: string
  }
  precipitation?: { amount?: QweatherValue }
  error?: { status?: number, title?: string, detail?: string }
}
interface QweatherDailyResponse {
  days?: Array<{
    forecastStartTime: string
    astro?: { sunrise?: string, sunset?: string }
    temperatureMax?: QweatherValue
    temperatureMin?: QweatherValue
    uvIndexMax?: number
    daytime?: { condition?: { code: string }, precipitation?: { amount?: QweatherValue, probability?: number } }
  }>
  error?: { status?: number, title?: string, detail?: string }
}
interface QweatherHourlyResponse {
  hours?: Array<{
    forecastTime: string
    temperature?: QweatherValue
    precipitation?: { probability?: number }
  }>
  error?: { status?: number, title?: string, detail?: string }
}

interface QweatherAirIndex {
  code: string
  aqi: number
}

interface QweatherAirV1Response {
  indexes?: QweatherAirIndex[]
  error?: {
    status?: number
    title?: string
    detail?: string
  }
}

export interface QweatherFetchOptions {
  key: string
  host: string
  lang?: string
}

function normalizeHost(host?: string): string {
  const trimmed = (host || '').trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('QWeather API Host is required')
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

function toQweatherLang(locale?: string): string {
  if (!locale) return 'zh'
  if (locale.startsWith('zh-TW') || locale.startsWith('zh-HK')) return 'zh-hant'
  if (locale.startsWith('zh')) return 'zh'
  if (locale.startsWith('en')) return 'en'
  return locale.split('-')[0]
}

async function toQweatherHttpError(path: string, response: Response): Promise<Error> {
  try {
    const body = await response.json() as QweatherAirV1Response & { code?: string }
    const detail = body.error?.detail || body.error?.title || body.code || response.statusText
    return new Error(`QWeather API error (${path}): ${detail}`)
  }
  catch {
    return new Error(`QWeather API error (${path}): ${response.statusText}`)
  }
}

function pickLocalAqi(indexes?: QweatherAirIndex[]): number {
  if (!indexes?.length) return 0
  const preferred = ['cn-mee', 'cn-mee-1h', 'us-epa', 'us-epa-nc']
  for (const code of preferred) {
    const found = indexes.find(item => item.code === code)
    if (found && Number.isFinite(found.aqi)) return Number(found.aqi)
  }
  const numeric = indexes.find(item => item.code !== 'qaqi' && Number.isFinite(item.aqi))
  return Number(numeric?.aqi || 0)
}

async function qweatherGet<T extends { error?: { detail?: string, title?: string } }>(
  path: string,
  options: QweatherFetchOptions,
): Promise<T> {
  const url = new URL(path, `${normalizeHost(options.host)}/`)
  url.searchParams.set('key', options.key)
  url.searchParams.set('lang', toQweatherLang(options.lang))
  const response = await fetch(url.toString())
  const data = await response.json() as T
  if (!response.ok) {
    const detail = data.error?.detail || data.error?.title || response.statusText
    throw new Error(`QWeather API error (${path}): ${detail}`)
  }
  return data
}

function parseHour(isoTime: string): number {
  const date = new Date(isoTime)
  return Number.isNaN(date.getTime()) ? 0 : date.getHours()
}

function isDaytime(sunrise?: string, sunset?: string, now = new Date()): boolean {
  if (!sunrise || !sunset) return now.getHours() >= 6 && now.getHours() < 18
  const rise = new Date(sunrise).getTime()
  const set = new Date(sunset).getTime()
  if (Number.isNaN(rise) || Number.isNaN(set)) return now.getHours() >= 6 && now.getHours() < 18
  return now.getTime() >= rise && now.getTime() < set
}

export async function fetchQweatherWeatherData(
  lat: number,
  lon: number,
  options: QweatherFetchOptions,
): Promise<WeatherApiResponse> {
  const coord = `${lat.toFixed(2)}/${lon.toFixed(2)}`
  const [nowRes, dailyRes, hourlyRes] = await Promise.all([
    qweatherGet<QweatherCurrentResponse>(`/weather/v1/current/${coord}`, options),
    qweatherGet<QweatherDailyResponse>(`/weather/v1/daily/${coord}`, options),
    qweatherGet<QweatherHourlyResponse>(`/weather/v1/hourly/${coord}`, options),
  ])
  const dailyList = dailyRes.days || []
  const hourlyList = hourlyRes.hours || []
  if (!nowRes.temperature) throw new Error('QWeather API error: empty now data')
  const temp = nowRes.temperature.value
  const precip = nowRes.precipitation?.amount?.value || 0
  const windSpeedKmh = (nowRes.wind?.speed?.value || 0) * 3.6
  const windScale = resolveWindScale(nowRes.wind?.scale, windSpeedKmh)
  const windDirectionObj = typeof nowRes.wind?.direction === 'object' ? nowRes.wind.direction : undefined
  const compassCode = typeof nowRes.wind?.direction === 'string'
    ? nowRes.wind.direction
    : windDirectionObj?.compass || nowRes.wind?.compass
  const windDirection = compassToChineseDirection(compassCode)
    || degreesToChineseDirection(windDirectionObj?.degree)
  const precipitationProbability = Array.from({ length: 24 }, () => 0)
  const uvIndex = Array.from({ length: 24 }, () => Number(dailyList[0]?.uvIndexMax || 0))
  const hourlyTemp = Array.from({ length: 24 }, () => temp)
  hourlyList.forEach((item) => {
    const hour = parseHour(item.forecastTime)
    precipitationProbability[hour] = Math.round((item.precipitation?.probability || 0) * 100)
    if (item.temperature) hourlyTemp[hour] = item.temperature.value
  })
  const today = dailyList[0]
  const fmtDate = (iso: string) => {
    const d = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  return {
    current: {
      temperature_2m: temp,
      rain: precip,
      wind_speed_10m: windSpeedKmh,
      wind_scale: windScale,
      wind_direction: windDirection,
      is_day: isDaytime(today?.astro?.sunrise, today?.astro?.sunset) ? 1 : 0,
      apparent_temperature: nowRes.feelsLike?.value ?? temp,
      showers: precip,
      relative_humidity_2m: Math.round((nowRes.humidity || 0) * 100),
      precipitation: precip,
      weather_code: mapQweatherIconToWmo(nowRes.condition?.code || ''),
    },
    hourly: {
      precipitation_probability: precipitationProbability,
      uv_index: uvIndex,
      temperature_2m: hourlyTemp,
    },
    daily: {
      time: dailyList.slice(0, 5).map(day => fmtDate(day.forecastStartTime)),
      weather_code: dailyList.slice(0, 5).map(day => mapQweatherIconToWmo(day.daytime?.condition?.code || '')),
      temperature_2m_max: dailyList.slice(0, 5).map(day => day.temperatureMax?.value ?? temp),
      temperature_2m_min: dailyList.slice(0, 5).map(day => day.temperatureMin?.value ?? temp),
      precipitation_probability_max: dailyList.slice(0, 5).map(day => Math.round((day.daytime?.precipitation?.probability || 0) * 100)),
    },
    current_hour_index: new Date().getHours(),
  }
}

export async function fetchQweatherAirQualityData(
  lat: number,
  lon: number,
  options: QweatherFetchOptions,
): Promise<AirQualityApiResponse> {
  const path = `/airquality/v1/current/${lat.toFixed(2)}/${lon.toFixed(2)}`
  const url = new URL(path, `${normalizeHost(options.host)}/`)
  url.searchParams.set('key', options.key)
  url.searchParams.set('lang', toQweatherLang(options.lang))

  const response = await fetch(url.toString())
  const data = await response.json() as QweatherAirV1Response
  if (!response.ok) {
    const detail = data.error?.detail || data.error?.title || response.statusText
    throw new Error(`QWeather API error (${path}): ${detail}`)
  }

  return {
    current: {
      us_aqi: pickLocalAqi(data.indexes),
    },
  }
}
