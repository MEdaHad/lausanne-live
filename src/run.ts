export type Fix = {
  lon: number
  lat: number
  at: number
  heading?: number
  speed?: number
  stopped?: boolean
}
export type Run = {
  id: string
  kind: 'bus' | 'metro' | 'train'
  ref: string
  direction: string
  origin: string
  next: string
  departure: number
  arrival: number
  scheduled: number
  delay: number | null
  at: number
  source: 'gtfs' | 'board' | 'gtfs-rt'
  status: 'scheduled' | 'estimated' | 'measured'
  cancelled: boolean
  point?: [number, number]
  gps?: Fix
  scheduledStops?: [string, number][]
  stops: [string, number][]
}
export type Call = {
  id: string
  name: string
  arrival: number
  departure: number
  scheduledArrival: number
  scheduledDeparture: number
  delay: number | null
  predictedAt: number | null
  adjustedArrival: number
  adjustedDeparture: number
  predicted: boolean
  smoothed: boolean
  leg: [number, number][] | null
  lon: number | null
  lat: number | null
}
export type Journey = Run & { now: number; calls: Call[] }
