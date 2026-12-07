// The time zone the Cost tab shows: scan.py's DISPLAY_UTC_OFFSET_HOURS, which both scripts send as `utcOffsetS`
// (seconds ahead of UTC), or null for this computer's own zone, whose offset can change with the date.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export type Zone = number | null

const offsetS = (atS: number, zone: Zone) => zone ?? -new Date(atS * 1000).getTimezoneOffset() * 60
/** The zone's wall-clock time, in a Date read with UTC getters. */
const wallClock = (atS: number, zone: Zone) => new Date((atS + offsetS(atS, zone)) * 1000)

/** "22 Nov". */
export function dayMonth(atS: number, zone: Zone): string {
  const d = wallClock(atS, zone)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** "Sun 22 Nov". */
export const weekdayDate = (atS: number, zone: Zone) => `${DAYS[wallClock(atS, zone).getUTCDay()]!.slice(0, 3)} ${dayMonth(atS, zone)}`

/** "UTC+1", "UTC-5", "UTC+5:30", as scan.py's tz_name. */
export function zoneName(atS: number, zone: Zone): string {
  const s = offsetS(atS, zone)
  const minutes = Math.abs(s) / 60
  return `UTC${s >= 0 ? '+' : '-'}${Math.floor(minutes / 60)}${minutes % 60 ? `:${String(minutes % 60).padStart(2, '0')}` : ''}`
}

/** "Monday 9am", "Monday 2:30pm". */
export function weekdayTime(atS: number, zone: Zone): string {
  const d = wallClock(atS, zone)
  const h = d.getUTCHours()
  const m = d.getUTCMinutes()
  return `${DAYS[d.getUTCDay()]} ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`
}
