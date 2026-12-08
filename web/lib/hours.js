import { tenDigits } from './twilio.js';

const TZ = process.env.APP_TIMEZONE || 'America/Phoenix';
const hourIn = (zone, now) => Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(now));
const ARIZONA = ['480', '520', '602', '623', '928'];
const FAR_ZONES = { 808: 'Pacific/Honolulu', 907: 'America/Anchorage' };

/**
 * Texts only go out by themselves between 8 AM and 8 PM where the business is. With a phone
 * number, that is judged by its area code: Arizona numbers by Phoenix time, Hawaii and Alaska by
 * their own, and every other number only while it is 8 AM to 8 PM on both coasts at once (so it
 * is inside those hours wherever in the lower 48 the phone is). Without one, by the app's time zone.
 */
export function textingHours(now = new Date(), phone = '') {
  const area = tenDigits(phone)?.slice(0, 3);
  const inside = (zone) => hourIn(zone, now) >= 8 && hourIn(zone, now) < 20;
  if (!area) return inside(TZ);
  if (ARIZONA.includes(area)) return inside('America/Phoenix');
  if (FAR_ZONES[area]) return inside(FAR_ZONES[area]);
  return hourIn('America/Los_Angeles', now) >= 8 && hourIn('America/New_York', now) < 20;
}
