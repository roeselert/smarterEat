import { test, expect } from '@playwright/test';
import {
  PROFILE_MALE,
  TODAY_GERMAN,
  completeProfileGate,
  fillProfileForm,
  installDiagnostics,
  navigate,
  openApp,
  openProfileEdit,
  startAppWithProfile,
} from '../helpers/app.js';

async function submitProfile(page, profile) {
  await fillProfileForm(page, profile);
  await page.getByTestId('profile-save').click();
}

test.describe('Profile setup, validation and budget calculation', () => {
  test('FR-3: first-run invalid inputs show German errors and never save', async ({
    page,
  }) => {
    await openApp(page);
    await expect(page.getByTestId('profile-gate')).toBeVisible();

    const cases = [
      {
        name: 'leeres Formular',
        profile: { sex: '', ageYears: '', heightCm: '', weightKg: '', goalOffset: '' },
        error: 'Bitte wähle ein Geschlecht (männlich oder weiblich).',
      },
      {
        name: 'Alter leer',
        profile: { ...PROFILE_MALE, ageYears: '' },
        error: 'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.',
      },
      {
        name: 'Alter 0',
        profile: { ...PROFILE_MALE, ageYears: '0' },
        error: 'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.',
      },
      {
        name: 'Alter 121',
        profile: { ...PROFILE_MALE, ageYears: '121' },
        error: 'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.',
      },
      {
        name: 'Alter nicht ganzzahlig',
        profile: { ...PROFILE_MALE, ageYears: '30.5' },
        error: 'Bitte gib ein ganzzahliges Alter zwischen 1 und 120 Jahren ein.',
      },
      {
        name: 'Größe 49',
        profile: { ...PROFILE_MALE, heightCm: '49' },
        error: 'Bitte gib eine ganzzahlige Größe zwischen 50 und 250 cm ein.',
      },
      {
        name: 'Größe 251',
        profile: { ...PROFILE_MALE, heightCm: '251' },
        error: 'Bitte gib eine ganzzahlige Größe zwischen 50 und 250 cm ein.',
      },
      {
        name: 'Größe nicht ganzzahlig',
        profile: { ...PROFILE_MALE, heightCm: '180.5' },
        error: 'Bitte gib eine ganzzahlige Größe zwischen 50 und 250 cm ein.',
      },
      {
        name: 'Gewicht 19.9',
        profile: { ...PROFILE_MALE, weightKg: '19.9' },
        error: 'Bitte gib ein Gewicht zwischen 20 und 400 kg ein.',
      },
      {
        name: 'Gewicht 400.1',
        profile: { ...PROFILE_MALE, weightKg: '400.1' },
        error: 'Bitte gib ein Gewicht zwischen 20 und 400 kg ein.',
      },
      {
        name: 'Gewicht keine Zahl',
        profile: { ...PROFILE_MALE, weightKg: 'schwer' },
        error: 'Bitte gib ein Gewicht zwischen 20 und 400 kg ein.',
      },
      {
        name: 'Zielanpassung zu hoch',
        profile: { ...PROFILE_MALE, goalOffset: '5001' },
        error:
          'Bitte gib eine ganzzahlige Zielanpassung zwischen -5000 und 5000 kcal ein oder lasse das Feld leer.',
      },
      {
        name: 'Zielanpassung zu niedrig',
        profile: { ...PROFILE_MALE, goalOffset: '-5001' },
        error:
          'Bitte gib eine ganzzahlige Zielanpassung zwischen -5000 und 5000 kcal ein oder lasse das Feld leer.',
      },
      {
        name: 'Zielanpassung nicht ganzzahlig',
        profile: { ...PROFILE_MALE, goalOffset: '1.5' },
        error:
          'Bitte gib eine ganzzahlige Zielanpassung zwischen -5000 und 5000 kcal ein oder lasse das Feld leer.',
      },
      {
        name: 'Zielanpassung keine Zahl',
        profile: { ...PROFILE_MALE, goalOffset: 'viel' },
        error:
          'Bitte gib eine ganzzahlige Zielanpassung zwischen -5000 und 5000 kcal ein oder lasse das Feld leer.',
      },
    ];

    for (const testCase of cases) {
      await submitProfile(page, testCase.profile);
      await expect(
        page.getByTestId('profile-error'),
        `Fall: ${testCase.name}`,
      ).toHaveText(testCase.error);
      await expect(page.getByTestId('profile-status')).toHaveText('');
      await expect(page.getByTestId('profile-gate')).toBeVisible();
      await expect(page.getByTestId('today-view').locator('.today-content')).toBeHidden();
    }

    await page.evaluate(() => {
      const select = document.querySelector('[data-testid="profile-sex"]');
      const unsupported = document.createElement('option');
      unsupported.value = 'divers';
      unsupported.textContent = 'Divers';
      select.append(unsupported);
      select.value = 'divers';
    });
    await fillProfileForm(page, { ...PROFILE_MALE, sex: 'divers' });
    await page.getByTestId('profile-save').click();
    await expect(page.getByTestId('profile-error')).toHaveText(
      'Bitte wähle ein Geschlecht (männlich oder weiblich).',
    );

    await page.reload();
    await expect(page.getByTestId('profile-gate')).toBeVisible();
    await expect(page.getByTestId('profile-form')).toBeVisible();
  });

  test('FR-3/FR-4/FR-13: valid setup and profile edits update BMR and Today calculations, persisted across reload', async ({
    page,
  }) => {
    await openApp(page);
    await completeProfileGate(page, PROFILE_MALE);

    await expect(page.getByTestId('today-date')).toHaveText(TODAY_GERMAN);
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('1780 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('intake')).toHaveText('0 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('0 kcal');
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);
    await expect(page.getByTestId('traffic-light')).toHaveText('Grün');
    await expect(page.getByTestId('traffic-light')).toHaveAttribute(
      'aria-label',
      'Ampel: Grün',
    );
    for (const label of [
      'Rest-Budget',
      'Tagesbudget',
      'Verbrauch',
      'Grundumsatz',
      'Bewegung',
      'Aufnahme',
    ]) {
      await expect(
        page.getByTestId('today-view').locator('dt', { hasText: label }),
      ).toBeVisible();
    }

    await openProfileEdit(page);
    await expect(page.getByTestId('profile-form')).toBeVisible();
    await expect(page.getByTestId('profile-bmr')).toHaveText(
      'Grundumsatz: 1780 kcal',
    );
    await expect(page.getByTestId('profile-sex')).toHaveValue('male');
    await expect(page.getByTestId('profile-age')).toHaveValue('30');
    await expect(page.getByTestId('profile-height')).toHaveValue('180');
    await expect(page.getByTestId('profile-weight')).toHaveValue('80');
    await expect(page.getByTestId('profile-goal-offset')).toHaveValue('');

    await submitProfile(page, {
      sex: 'female',
      ageYears: '30',
      heightCm: '165',
      weightKg: '60',
      goalOffset: '',
    });
    await expect(page.getByTestId('profile-status')).toHaveText('Profil gespeichert.');
    await expect(page.getByTestId('profile-bmr')).toHaveText(
      'Grundumsatz: 1320 kcal',
    );

    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1320 kcal');
    await expect(page.getByTestId('expenditure')).toHaveText('1320 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1320 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1320 kcal');

    await openProfileEdit(page);
    await submitProfile(page, {
      sex: 'female',
      ageYears: '30',
      heightCm: '170',
      weightKg: '70',
      goalOffset: '',
    });
    await expect(page.getByTestId('profile-bmr')).toHaveText(
      'Grundumsatz: 1452 kcal',
    );
    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1452 kcal');

    await page.reload();
    await expect(page.getByTestId('today-view')).toBeVisible();
    await expect(page.getByTestId('resting-energy')).toHaveText('1452 kcal');
    await openProfileEdit(page);
    await expect(page.getByTestId('profile-sex')).toHaveValue('female');
    await expect(page.getByTestId('profile-height')).toHaveValue('170');
    await expect(page.getByTestId('profile-weight')).toHaveValue('70');
  });

  test('FR-3/NFR-8: invalid profile edit shows German error and preserves previous state', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page, PROFILE_MALE);
    await openProfileEdit(page);

    await submitProfile(page, {
      sex: 'male',
      ageYears: '30',
      heightCm: '180',
      weightKg: '10',
      goalOffset: '',
    });
    await expect(page.getByTestId('profile-error')).toHaveText(
      'Bitte gib ein Gewicht zwischen 20 und 400 kg ein.',
    );
    await expect(page.getByTestId('profile-status')).toHaveText('');
    await expect(page.getByTestId('profile-bmr')).toHaveText(
      'Grundumsatz: 1780 kcal',
    );

    await navigate(page, 'today');
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');

    await page.reload();
    await expect(page.getByTestId('resting-energy')).toHaveText('1780 kcal');
    await openProfileEdit(page);
    await expect(page.getByTestId('profile-weight')).toHaveValue('80');
    await expect(page.getByTestId('profile-error')).toHaveText('');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('FR-5/FR-13: explicit 0, positive and negative goal offsets are displayed distinctly, negative budget allowed', async ({
    page,
  }) => {
    await startAppWithProfile(page, PROFILE_MALE);
    await expect(page.getByTestId('goal-adjustment')).toHaveCount(0);
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');

    await openProfileEdit(page);
    await submitProfile(page, { ...PROFILE_MALE, goalOffset: '0' });
    await expect(page.getByTestId('profile-goal-offset')).toHaveValue('0');
    await navigate(page, 'today');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('0 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1780 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1780 kcal');

    await page.reload();
    await expect(page.getByTestId('goal-adjustment')).toHaveText('0 kcal');

    await openProfileEdit(page);
    await submitProfile(page, { ...PROFILE_MALE, goalOffset: '500' });
    await navigate(page, 'today');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('+500 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('2280 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('2280 kcal');

    await openProfileEdit(page);
    await submitProfile(page, { ...PROFILE_MALE, goalOffset: '-500' });
    await navigate(page, 'today');
    await expect(page.getByTestId('goal-adjustment')).toHaveText('-500 kcal');
    await expect(page.getByTestId('effective-budget')).toHaveText('1280 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('1280 kcal');

    await openProfileEdit(page);
    await submitProfile(page, { ...PROFILE_MALE, goalOffset: '-2000' });
    await navigate(page, 'today');
    await expect(page.getByTestId('effective-budget')).toHaveText('-220 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('-220 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Rot');
    await expect(page.getByTestId('traffic-light')).toHaveAttribute(
      'aria-label',
      'Ampel: Rot',
    );
  });

  test('FR-5/FR-8: zero effective budget is green at zero intake and red after 1 kcal intake', async ({
    page,
  }) => {
    await startAppWithProfile(page, { ...PROFILE_MALE, goalOffset: '-1780' });
    await expect(page.getByTestId('effective-budget')).toHaveText('0 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('0 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Grün');
    await expect(page.getByTestId('traffic-light')).toHaveAttribute(
      'aria-label',
      'Ampel: Grün',
    );

    await page.getByTestId('manual-kind').selectOption('food');
    await page.getByTestId('manual-description').fill('Krümel');
    await page.getByTestId('manual-kcal').fill('1');
    await page.getByTestId('manual-save').click();

    await expect(page.getByTestId('intake')).toHaveText('1 kcal');
    await expect(page.getByTestId('remaining-budget')).toHaveText('-1 kcal');
    await expect(page.getByTestId('traffic-light')).toHaveText('Rot');
    await expect(page.getByTestId('traffic-light')).toHaveAttribute(
      'aria-label',
      'Ampel: Rot',
    );
  });
});
