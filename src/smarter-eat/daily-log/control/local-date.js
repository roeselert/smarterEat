import { isValidDateKey } from '../entity/day.js';

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function toLocalDateKey(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('date muss ein gültiges Date sein');
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export { isValidDateKey };

export function compareDateKeys(a, b) {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

export function formatGermanDate(dateKey) {
  if (!isValidDateKey(dateKey)) {
    return '';
  }
  const [year, month, day] = dateKey.split('-');
  return `${day}.${month}.${year}`;
}
