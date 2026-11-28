/**
 * Formats a Date into a YYYY-MM-DD key using the user's LOCAL timezone
 * (unlike Date.prototype.toISOString(), which shifts to UTC and can jump
 * to the next day in the evening for Americas timezones).
 */
export function formatLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
