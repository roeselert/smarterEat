export const Sex = Object.freeze({
  MALE: 'male',
  FEMALE: 'female',
});

export const SEX_VALUES = Object.freeze([Sex.MALE, Sex.FEMALE]);

export function isValidSex(value) {
  return value === Sex.MALE || value === Sex.FEMALE;
}

export function assertSex(value) {
  if (!isValidSex(value)) {
    const error = new Error('Ungültiges Geschlecht.');
    error.code = 'INVALID_SEX';
    throw error;
  }
  return value;
}

export default Sex;
