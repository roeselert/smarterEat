import { describe, expect, it } from 'vitest';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  buildBackupEnvelope,
  toIsoTimestamp,
  validateBackupDocument,
} from '../../../src/smarter-eat/data-backup/entity/backup-document.js';

const BASE_DOCUMENT = Object.freeze({
  format: BACKUP_FORMAT,
  formatVersion: BACKUP_FORMAT_VERSION,
  schemaVersion: 2,
  exportedAt: '2026-05-15T10:00:00.000Z',
  data: {
    profile: {
      sex: 'female',
      ageYears: 32,
      heightCm: 168,
      weightKg: 62.5,
      goalOffsetKcal: 0,
      updatedAt: '2026-05-14T09:00:00.000Z',
    },
    days: [
      {
        id: 1,
        dayDate: '2026-05-14',
        profileId: 1,
        snapshotSex: 'female',
        snapshotAgeYears: 32,
        snapshotHeightCm: 168,
        snapshotWeightKg: 62.5,
        restingEnergyKcal: 1400,
        goalOffsetKcal: null,
        createdAt: '2026-05-14T08:00:00.000Z',
        updatedAt: '2026-05-14T09:00:00.000Z',
      },
      {
        id: 2,
        dayDate: '2026-05-15',
        profileId: 1,
        snapshotSex: 'female',
        snapshotAgeYears: 32,
        snapshotHeightCm: 168,
        snapshotWeightKg: 62.5,
        restingEnergyKcal: 1400,
        goalOffsetKcal: -200,
        createdAt: '2026-05-15T08:00:00.000Z',
        updatedAt: '2026-05-15T09:00:00.000Z',
      },
    ],
    foodEntries: [
      {
        id: 10,
        dayId: 1,
        description: 'Apfel',
        kcal: 80,
        source: 'manual',
        createdAt: '2026-05-14T09:10:00.000Z',
        updatedAt: '2026-05-14T09:10:00.000Z',
      },
      {
        id: 11,
        dayId: 2,
        description: 'Haferflocken',
        kcal: 350,
        source: 'ai',
        createdAt: '2026-05-15T09:10:00.000Z',
        updatedAt: '2026-05-15T09:10:00.000Z',
      },
    ],
    movementEntries: [
      {
        id: 20,
        dayId: 1,
        description: 'Joggen',
        kcal: 300,
        source: 'ai',
        createdAt: '2026-05-14T09:20:00.000Z',
        updatedAt: '2026-05-14T09:20:00.000Z',
      },
    ],
    chatMessages: [
      {
        id: 30,
        role: 'user',
        content: 'Hallo',
        createdAt: '2026-05-15T09:30:00.000Z',
      },
      {
        id: 31,
        role: 'assistant',
        content: 'Antwort',
        createdAt: '2026-05-15T09:30:01.000Z',
      },
    ],
    chatTurns: [
      {
        id: 40,
        userMessageId: 30,
        assistantMessageId: 31,
        targetDate: '2026-05-15',
        status: 'answered',
        errorKind: null,
        errorStatus: null,
        createdAt: '2026-05-15T09:30:00.100Z',
        updatedAt: '2026-05-15T09:30:01.000Z',
      },
      {
        id: 41,
        userMessageId: null,
        assistantMessageId: null,
        targetDate: '2026-05-14',
        status: 'failed',
        errorKind: 'network',
        errorStatus: null,
        createdAt: '2026-05-14T10:00:00.100Z',
        updatedAt: '2026-05-14T10:00:01.000Z',
      },
    ],
    foodProposals: [
      {
        id: 50,
        turnId: 40,
        status: 'pending',
        createdAt: '2026-05-15T09:30:00.200Z',
        resolvedAt: null,
      },
      {
        id: 51,
        turnId: 41,
        status: 'discarded',
        createdAt: '2026-05-14T10:00:00.200Z',
        resolvedAt: '2026-05-14T10:05:00.000Z',
      },
    ],
    proposalItems: [
      {
        id: 60,
        proposalId: 50,
        kind: 'food',
        description: 'Haferflocken',
        kcal: 350,
        position: 0,
      },
      {
        id: 61,
        proposalId: 50,
        kind: 'movement',
        description: 'Joggen',
        kcal: 300,
        position: 1,
      },
      {
        id: 62,
        proposalId: 51,
        kind: 'food',
        description: 'Apfel',
        kcal: 80,
        position: 0,
      },
    ],
    inferenceConfig: {
      baseUrl: 'https://router.huggingface.co/v1',
      model: 'test-model',
      updatedAt: '2026-05-14T08:30:00.000Z',
    },
  },
});

function makeDocument(mutate = () => {}) {
  const document = structuredClone(BASE_DOCUMENT);
  mutate(document);
  return document;
}

function minimalDocument(mutate = () => {}) {
  const document = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: 2,
    exportedAt: '2026-05-15T10:00:00.000Z',
    data: {
      profile: null,
      days: [],
      foodEntries: [],
      movementEntries: [],
      chatMessages: [],
      chatTurns: [],
      foodProposals: [],
      proposalItems: [],
      inferenceConfig: {
        baseUrl: 'https://router.huggingface.co/v1',
        model: '',
        updatedAt: '2026-05-14T08:30:00.000Z',
      },
    },
  };
  mutate(document);
  return document;
}

function schema3Document(mutate = () => {}) {
  const document = makeDocument((doc) => {
    doc.schemaVersion = 3;
    doc.data.appSettings = {
      calorieRecommendationEnabled: true,
      updatedAt: '2026-05-15T09:55:00.000Z',
    };
    doc.data.calorieRecommendations = [
      {
        dayId: 2,
        mealDescription: 'Haferflocken',
        mealKcal: 350,
        recommendationText: 'Nächstes Mal eine kleinere Portion wählen und 70 kcal sparen.',
        createdAt: '2026-05-15T09:50:00.000Z',
        updatedAt: '2026-05-15T09:50:00.000Z',
      },
    ];
  });
  mutate(document);
  return document;
}

function minimalSchema3Document(mutate = () => {}) {
  const document = minimalDocument((doc) => {
    doc.schemaVersion = 3;
    doc.data.appSettings = {
      calorieRecommendationEnabled: false,
      updatedAt: '2026-05-15T10:00:00.000Z',
    };
    doc.data.calorieRecommendations = [];
  });
  mutate(document);
  return document;
}

function captureError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('Erwarteter Validierungsfehler wurde nicht geworfen.');
}

function expectInvalid(document, { code = 'INVALID_BACKUP', options = { schemaVersion: 2 } } = {}) {
  const error = captureError(() => validateBackupDocument(document, options));
  expect(error).toBeInstanceOf(Error);
  expect(error.code).toBe(code);
  expect(typeof error.message).toBe('string');
  expect(error.message.length).toBeGreaterThan(0);
  return error;
}

describe('backup-document entity (FR-4, NFR-1, NFR-2)', () => {
  it('exports the backup format contract constants', () => {
    expect(BACKUP_FORMAT).toBe('smarter-eat-backup');
    expect(BACKUP_FORMAT_VERSION).toBe(1);
  });

  it('accepts a minimal profile-less envelope with empty arrays', () => {
    const document = minimalDocument();
    const result = validateBackupDocument(document, { schemaVersion: 2 });
    expect(result).toEqual({
      format: 'smarter-eat-backup',
      formatVersion: 1,
      schemaVersion: 2,
      exportedAt: '2026-05-15T10:00:00.000Z',
      data: {
        profile: null,
        days: [],
        foodEntries: [],
        movementEntries: [],
        chatMessages: [],
        chatTurns: [],
        foodProposals: [],
        proposalItems: [],
        inferenceConfig: {
          baseUrl: 'https://router.huggingface.co/v1',
          model: '',
          updatedAt: '2026-05-14T08:30:00.000Z',
        },
        appSettings: {
          calorieRecommendationEnabled: false,
          updatedAt: '2026-05-15T10:00:00.000Z',
        },
        calorieRecommendations: [],
      },
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.data.appSettings)).toBe(true);
    expect(Object.isFrozen(result.data.calorieRecommendations)).toBe(true);
    expect(Object.isFrozen(result.data)).toBe(true);
    expect(Object.isFrozen(result.data.days)).toBe(true);
    expect(Object.isFrozen(result.data.inferenceConfig)).toBe(true);
  });

  it('normalizes timestamps, base URL and model, ignores unknown/apiToken fields and does not mutate input', () => {
    const document = makeDocument((doc) => {
      doc.exportedAt = '2026-05-15T12:00:00+02:00';
      doc.extra = 'ignored-root';
      doc.apiToken = 'leak-root';
      doc.data.extra = 'ignored-data';
      doc.data.apiToken = 'leak-data';
      doc.data.profile.sex = 'female';
      doc.data.profile.updatedAt = '2026-05-14T11:00:00+02:00';
      doc.data.profile.apiToken = 'leak-profile';
      doc.data.days[0].createdAt = '2026-05-14T10:00:00+02:00';
      doc.data.days[0].extra = 'ignored-day';
      doc.data.foodEntries[0].updatedAt = '2026-05-14T11:10:00+02:00';
      doc.data.chatMessages[0].createdAt = '2026-05-15T11:30:00+02:00';
      doc.data.chatTurns[0].createdAt = '2026-05-15T11:30:00.100+02:00';
      doc.data.foodProposals[1].resolvedAt = '2026-05-14T12:05:00+02:00';
      doc.data.inferenceConfig.baseUrl = '  https://router.huggingface.co/v1///  ';
      doc.data.inferenceConfig.model = '  test-model  ';
      doc.data.inferenceConfig.updatedAt = '2026-05-14T10:30:00+02:00';
      doc.data.inferenceConfig.apiToken = 'leak-config';
      doc.data.inferenceConfig.extra = 'ignored-config';
    });
    const snapshot = structuredClone(document);

    const result = validateBackupDocument(document, { schemaVersion: 2 });

    expect(result.exportedAt).toBe('2026-05-15T10:00:00.000Z');
    expect(result.data.profile.updatedAt).toBe('2026-05-14T09:00:00.000Z');
    expect(result.data.days[0].createdAt).toBe('2026-05-14T08:00:00.000Z');
    expect(result.data.foodEntries[0].updatedAt).toBe('2026-05-14T09:10:00.000Z');
    expect(result.data.chatMessages[0].createdAt).toBe('2026-05-15T09:30:00.000Z');
    expect(result.data.chatTurns[0].createdAt).toBe('2026-05-15T09:30:00.100Z');
    expect(result.data.foodProposals[1].resolvedAt).toBe('2026-05-14T10:05:00.000Z');
    expect(result.data.inferenceConfig).toEqual({
      baseUrl: 'https://router.huggingface.co/v1',
      model: 'test-model',
      updatedAt: '2026-05-14T08:30:00.000Z',
    });
    expect(Object.keys(result.data.inferenceConfig)).toEqual(['baseUrl', 'model', 'updatedAt']);
    expect(Object.keys(result)).toEqual([
      'format',
      'formatVersion',
      'schemaVersion',
      'exportedAt',
      'data',
    ]);
    expect(result.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: '2026-05-15T10:00:00.000Z',
    });
    expect(result.data.calorieRecommendations).toEqual([]);
    expect(Object.keys(result.data).sort()).toEqual([
      'appSettings',
      'calorieRecommendations',
      'chatMessages',
      'chatTurns',
      'days',
      'foodEntries',
      'foodProposals',
      'inferenceConfig',
      'movementEntries',
      'profile',
      'proposalItems',
    ]);
    expect(JSON.stringify(result)).not.toContain('leak-');
    expect(JSON.stringify(result)).not.toContain('ignored-');
    expect(document).toEqual(snapshot);
    expect(result).not.toBe(document);
    expect(() => {
      'use strict';
      result.data.profile.ageYears = 99;
    }).toThrow(TypeError);
  });

  it('normalizes timestamps with toIsoTimestamp and rejects invalid values', () => {
    const date = new Date('2026-05-15T10:00:00.000Z');
    expect(toIsoTimestamp(date)).toBe('2026-05-15T10:00:00.000Z');
    expect(toIsoTimestamp('2026-05-15T12:00:00+02:00')).toBe('2026-05-15T10:00:00.000Z');
    expect(toIsoTimestamp('2026-05-15')).toBe('2026-05-15T00:00:00.000Z');
    for (const invalid of [undefined, null, '', '   ', 'not-a-date', 12345, {}]) {
      const error = captureError(() => toIsoTimestamp(invalid));
      expect(error.code).toBe('INVALID_BACKUP');
    }
  });

  it('builds a frozen envelope via buildBackupEnvelope', () => {
    const envelope = buildBackupEnvelope({
      data: structuredClone(BASE_DOCUMENT.data),
      exportedAt: new Date('2026-05-15T10:00:00.000Z'),
      schemaVersion: 2,
    });
    expect(envelope.format).toBe(BACKUP_FORMAT);
    expect(envelope.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(envelope.schemaVersion).toBe(2);
    expect(envelope.exportedAt).toBe('2026-05-15T10:00:00.000Z');
    expect(envelope.data.profile.sex).toBe('female');
    expect(envelope.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: '2026-05-15T10:00:00.000Z',
    });
    expect(envelope.data.calorieRecommendations).toEqual([]);
    expect(Object.isFrozen(envelope)).toBe(true);
    expect(captureError(() => buildBackupEnvelope({ data: { profile: null }, exportedAt: '2026-05-15T10:00:00.000Z', schemaVersion: 2 })).code).toBe(
      'INVALID_BACKUP',
    );

    const schema3Envelope = buildBackupEnvelope({
      data: structuredClone(schema3Document().data),
      exportedAt: new Date('2026-05-15T10:00:00.000Z'),
      schemaVersion: 3,
    });
    expect(schema3Envelope.schemaVersion).toBe(3);
    expect(schema3Envelope.data.appSettings.calorieRecommendationEnabled).toBe(true);
    expect(schema3Envelope.data.calorieRecommendations).toHaveLength(1);
    expect(captureError(() =>
      buildBackupEnvelope({
        data: structuredClone(BASE_DOCUMENT.data),
        exportedAt: new Date('2026-05-15T10:00:00.000Z'),
        schemaVersion: 3,
      }),
    ).code).toBe('INVALID_BACKUP');
  });

  it('rejects non-object roots and wrong/missing format values', () => {
    for (const root of [null, undefined, [], 'text', 42, true]) {
      expectInvalid(root);
    }
    expectInvalid(minimalDocument((doc) => {
      doc.format = 'other-format';
    }));
    expectInvalid(minimalDocument((doc) => {
      delete doc.format;
    }));
  });

  it('enforces formatVersion type and version contract', () => {
    for (const value of [undefined, null, '1', 1.5, Number.NaN, Number.POSITIVE_INFINITY, true]) {
      expectInvalid(minimalDocument((doc) => {
        doc.formatVersion = value;
      }));
    }
    for (const value of [0, 2, -1]) {
      expectInvalid(
        minimalDocument((doc) => {
          doc.formatVersion = value;
        }),
        { code: 'UNSUPPORTED_BACKUP_VERSION' },
      );
    }
  });

  it('enforces schemaVersion types and supports 2 and 3 for running schema 3', () => {
    for (const value of [undefined, null, {}, [], true]) {
      expectInvalid(
        minimalDocument((doc) => {
          if (value === undefined) {
            delete doc.schemaVersion;
          } else {
            doc.schemaVersion = value;
          }
        }),
        { options: { schemaVersion: 3 } },
      );
    }
    for (const value of [1, 4, '2', 2.5, Number.NaN]) {
      expectInvalid(
        minimalDocument((doc) => {
          doc.schemaVersion = value;
        }),
        { code: 'UNSUPPORTED_BACKUP_VERSION', options: { schemaVersion: 3 } },
      );
    }
    for (const badOption of ['2', 2.5, Number.NaN]) {
      expectInvalid(minimalDocument(), { options: { schemaVersion: badOption } });
    }

    // Default expected schema version is 3: legacy 2 is accepted with defaults.
    const legacy = minimalDocument();
    const defaultLegacy = validateBackupDocument(legacy);
    expect(defaultLegacy.schemaVersion).toBe(2);
    expect(defaultLegacy.data.appSettings).toEqual({
      calorieRecommendationEnabled: false,
      updatedAt: '2026-05-15T10:00:00.000Z',
    });
    expect(defaultLegacy.data.calorieRecommendations).toEqual([]);
    expect(validateBackupDocument(legacy, { schemaVersion: 2 }).schemaVersion).toBe(2);

    // Current schema 3 is accepted when expected is 3/default, but rejected by a legacy caller expecting 2.
    const schema3 = minimalSchema3Document();
    expect(validateBackupDocument(schema3).schemaVersion).toBe(3);
    expect(validateBackupDocument(schema3, { schemaVersion: 3 }).schemaVersion).toBe(3);
    expectInvalid(schema3, { options: { schemaVersion: 2 }, code: 'UNSUPPORTED_BACKUP_VERSION' });

    // Raw schema 3 requires the new fields when the running schema is 3.
    expectInvalid(minimalSchema3Document((doc) => delete doc.data.appSettings), {
      options: { schemaVersion: 3 },
    });
    expectInvalid(minimalSchema3Document((doc) => delete doc.data.calorieRecommendations), {
      options: { schemaVersion: 3 },
    });
  });

  it('rejects malformed or missing exportedAt and data', () => {
    for (const value of [undefined, null, '', '   ', 'not-a-date', 123]) {
      expectInvalid(minimalDocument((doc) => {
        if (value === undefined) {
          delete doc.exportedAt;
        } else {
          doc.exportedAt = value;
        }
      }));
    }
    for (const data of [undefined, null, [], 'data', 5]) {
      expectInvalid(minimalDocument((doc) => {
        if (data === undefined) {
          delete doc.data;
        } else {
          doc.data = data;
        }
      }));
    }
    for (const key of [
      'profile',
      'days',
      'foodEntries',
      'movementEntries',
      'chatMessages',
      'chatTurns',
      'foodProposals',
      'proposalItems',
      'inferenceConfig',
    ]) {
      expectInvalid(minimalDocument((doc) => {
        delete doc.data[key];
      }));
    }
  });

  it('validates profile field boundaries', () => {
    const validCases = [
      { sex: 'male', ageYears: 1, heightCm: 50, weightKg: 20, goalOffsetKcal: -5000 },
      { sex: 'female', ageYears: 120, heightCm: 250, weightKg: 400, goalOffsetKcal: 5000 },
      { goalOffsetKcal: null },
      { goalOffsetKcal: 0 },
    ];
    for (const overrides of validCases) {
      const doc = makeDocument((d) => {
        d.data.profile = { ...d.data.profile, ...overrides };
      });
      expect(validateBackupDocument(doc, { schemaVersion: 2 }).data.profile.goalOffsetKcal).toBe(
        overrides.goalOffsetKcal === undefined ? 0 : overrides.goalOffsetKcal,
      );
    }

    const invalidOverrides = [
      { sex: 'other' },
      { sex: 'MALE' },
      { ageYears: 0 },
      { ageYears: 121 },
      { ageYears: 30.5 },
      { ageYears: '30' },
      { heightCm: 49 },
      { heightCm: 251 },
      { heightCm: 180.5 },
      { weightKg: 19.9 },
      { weightKg: 400.1 },
      { weightKg: '80' },
      { weightKg: Number.NaN },
      { goalOffsetKcal: -5001 },
      { goalOffsetKcal: 5001 },
      { goalOffsetKcal: 10.5 },
      { goalOffsetKcal: '0' },
      { updatedAt: 'not-a-date' },
      { updatedAt: undefined },
    ];
    for (const overrides of invalidOverrides) {
      expectInvalid(
        makeDocument((d) => {
          d.data.profile = { ...d.data.profile, ...overrides };
        }),
      );
    }
    expectInvalid(
      makeDocument((d) => {
        d.data.profile = [];
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.profile = undefined;
      }),
    );
  });

  it('validates days, snapshots, uniqueness and profile relationship', () => {
    for (const dayDate of ['2026-02-30', '2026-13-01', '2026-5-15', '15.05.2026', 'not-a-date', 20260515]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.days[0].dayDate = dayDate;
        }),
      );
    }
    expectInvalid(
      makeDocument((d) => {
        d.data.days[0].profileId = 2;
      }),
    );
    expectInvalid(
      minimalDocument((d) => {
        d.data.days = [structuredClone(BASE_DOCUMENT.data.days[0])];
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.days[1].dayDate = d.data.days[0].dayDate;
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.days[1].id = d.data.days[0].id;
      }),
    );
    for (const id of [0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1, null]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.days[0].id = id;
        }),
      );
    }

    const validDayOverrides = [
      { snapshotSex: 'male', snapshotAgeYears: 1, snapshotHeightCm: 50, snapshotWeightKg: 20, restingEnergyKcal: 0, goalOffsetKcal: -5000 },
      { snapshotSex: 'female', snapshotAgeYears: 120, snapshotHeightCm: 250, snapshotWeightKg: 400, restingEnergyKcal: 5000, goalOffsetKcal: 5000 },
      { goalOffsetKcal: null },
      { goalOffsetKcal: 0 },
    ];
    for (const overrides of validDayOverrides) {
      const doc = makeDocument((d) => {
        d.data.days[0] = { ...d.data.days[0], ...overrides };
      });
      expect(validateBackupDocument(doc, { schemaVersion: 2 }).data.days[0]).toMatchObject(overrides);
    }

    const invalidDayOverrides = [
      { dayDate: '2026-02-29' },
      { snapshotSex: 'other' },
      { snapshotAgeYears: 0 },
      { snapshotAgeYears: 121 },
      { snapshotHeightCm: 49 },
      { snapshotHeightCm: 251 },
      { snapshotWeightKg: 19.9 },
      { snapshotWeightKg: 400.1 },
      { restingEnergyKcal: -1 },
      { restingEnergyKcal: 100.5 },
      { restingEnergyKcal: '100' },
      { goalOffsetKcal: -5001 },
      { goalOffsetKcal: 5001 },
      { createdAt: 'not-a-date' },
      { updatedAt: 'not-a-date' },
    ];
    for (const overrides of invalidDayOverrides) {
      expectInvalid(
        makeDocument((d) => {
          d.data.days[0] = { ...d.data.days[0], ...overrides };
        }),
      );
    }
  });

  it('validates food and movement entries with shared field rules', () => {
    for (const key of ['foodEntries', 'movementEntries']) {
      const entry = () => structuredClone(BASE_DOCUMENT.data[key][0]);

      expectInvalid(
        makeDocument((d) => {
          d.data[key].push({ ...entry(), id: entry().id });
        }),
      );
      expectInvalid(
        makeDocument((d) => {
          d.data[key][0].id = 0;
        }),
      );
      expectInvalid(
        makeDocument((d) => {
          d.data[key][0].dayId = 999;
        }),
      );
      expectInvalid(
        makeDocument((d) => {
          d.data[key][0].dayId = null;
        }),
      );

      for (const description of ['', '   ', 'x'.repeat(201), 42, null]) {
        expectInvalid(
          makeDocument((d) => {
            d.data[key][0].description = description;
          }),
        );
      }
      expect(
        validateBackupDocument(
          makeDocument((d) => {
            d.data[key][0].description = 'x'.repeat(200);
          }),
          { schemaVersion: 2 },
        ).data[key][0].description,
      ).toHaveLength(200);

      for (const kcal of [-1, 20001, 10.5, '10', null]) {
        expectInvalid(
          makeDocument((d) => {
            d.data[key][0].kcal = kcal;
          }),
        );
      }
      for (const kcal of [0, 20000]) {
        expect(
          validateBackupDocument(
            makeDocument((d) => {
              d.data[key][0].kcal = kcal;
            }),
            { schemaVersion: 2 },
          ).data[key][0].kcal,
        ).toBe(kcal);
      }

      for (const source of ['other', 'AI', '', null]) {
        expectInvalid(
          makeDocument((d) => {
            d.data[key][0].source = source;
          }),
        );
      }
      for (const source of ['ai', 'manual']) {
        expect(
          validateBackupDocument(
            makeDocument((d) => {
              d.data[key][0].source = source;
            }),
            { schemaVersion: 2 },
          ).data[key][0].source,
        ).toBe(source);
      }

      for (const field of ['createdAt', 'updatedAt']) {
        expectInvalid(
          makeDocument((d) => {
            d.data[key][0][field] = 'not-a-date';
          }),
        );
      }
    }

    // Same id values are allowed across different entry tables.
    const doc = makeDocument((d) => {
      d.data.movementEntries[0].id = d.data.foodEntries[0].id;
    });
    expect(validateBackupDocument(doc, { schemaVersion: 2 }).data.movementEntries[0].id).toBe(
      BASE_DOCUMENT.data.foodEntries[0].id,
    );
  });

  it('validates chat messages', () => {
    expectInvalid(
      makeDocument((d) => {
        d.data.chatMessages.push({ ...d.data.chatMessages[0] });
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.chatMessages[0].id = 0;
      }),
    );
    for (const role of ['system', 'USER', '', null]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.chatMessages[0].role = role;
        }),
      );
    }
    for (const content of ['', '   ', 'x'.repeat(10001), 123, null]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.chatMessages[0].content = content;
        }),
      );
    }
    expect(
      validateBackupDocument(
        makeDocument((d) => {
          d.data.chatMessages[0].content = 'x'.repeat(10000);
        }),
        { schemaVersion: 2 },
      ).data.chatMessages[0].content,
    ).toHaveLength(10000);
    expectInvalid(
      makeDocument((d) => {
        d.data.chatMessages[0].createdAt = 'not-a-date';
      }),
    );
  });

  it('validates chat turns, unique message references and null-reference chat-clear state', () => {
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns.push({ ...d.data.chatTurns[0], userMessageId: null, assistantMessageId: null });
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns[0].userMessageId = 999;
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns[0].assistantMessageId = 999;
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns.push({
          ...d.data.chatTurns[0],
          id: 42,
          assistantMessageId: null,
        });
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns.push({
          ...d.data.chatTurns[0],
          id: 42,
          userMessageId: null,
        });
      }),
    );
    for (const field of ['userMessageId', 'assistantMessageId']) {
      for (const value of [0, -1, 1.5, '30', undefined]) {
        expectInvalid(
          makeDocument((d) => {
            d.data.chatTurns[0][field] = value;
          }),
        );
      }
    }

    // Multiple null message references remain valid (chat-clear state).
    const multipleNulls = makeDocument((d) => {
      d.data.chatTurns.push({
        ...d.data.chatTurns[1],
        id: 42,
        status: 'manual',
      });
    });
    expect(validateBackupDocument(multipleNulls, { schemaVersion: 2 }).data.chatTurns).toHaveLength(3);

    for (const status of ['pending', 'answered', 'failed', 'manual', 'dismissed']) {
      const doc = makeDocument((d) => {
        d.data.chatTurns[1].status = status;
      });
      expect(validateBackupDocument(doc, { schemaVersion: 2 }).data.chatTurns[1].status).toBe(status);
    }
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns[0].status = 'bogus';
      }),
    );
    for (const errorKind of ['unconfigured', 'offline', 'network', 'timeout', 'http', 'invalid_response']) {
      const doc = makeDocument((d) => {
        d.data.chatTurns[1].errorKind = errorKind;
      });
      expect(validateBackupDocument(doc, { schemaVersion: 2 }).data.chatTurns[1].errorKind).toBe(
        errorKind,
      );
    }
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns[1].errorKind = 'other';
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.chatTurns[1].errorKind = undefined;
      }),
    );
    for (const errorStatus of [null, 0, 404, 500]) {
      const doc = makeDocument((d) => {
        d.data.chatTurns[1].errorStatus = errorStatus;
      });
      expect(validateBackupDocument(doc, { schemaVersion: 2 }).data.chatTurns[1].errorStatus).toBe(
        errorStatus,
      );
    }
    for (const errorStatus of [500.5, '500', undefined]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.chatTurns[1].errorStatus = errorStatus;
        }),
      );
    }
    for (const targetDate of ['2026-02-30', '2026-5-15', 'not-a-date']) {
      expectInvalid(
        makeDocument((d) => {
          d.data.chatTurns[0].targetDate = targetDate;
        }),
      );
    }
    for (const field of ['createdAt', 'updatedAt']) {
      expectInvalid(
        makeDocument((d) => {
          d.data.chatTurns[0][field] = 'not-a-date';
        }),
      );
    }
  });

  it('validates food proposals and their turn relationship', () => {
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals.push({ ...d.data.foodProposals[0], id: 52, turnId: 41 });
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals.push({
          ...d.data.foodProposals[0],
          id: 53,
          turnId: 40,
        });
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals[0].turnId = 999;
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals[0].id = 0;
      }),
    );
    for (const status of ['pending', 'confirmed', 'discarded']) {
      const doc = makeDocument((d) => {
        d.data.foodProposals[0].status = status;
      });
      expect(validateBackupDocument(doc, { schemaVersion: 2 }).data.foodProposals[0].status).toBe(
        status,
      );
    }
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals[0].status = 'other';
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals[0].resolvedAt = 'not-a-date';
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals[0].resolvedAt = undefined;
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.foodProposals[0].createdAt = 'not-a-date';
      }),
    );
  });

  it('validates proposal items, positions and preserves item ordering', () => {
    expectInvalid(
      makeDocument((d) => {
        d.data.proposalItems.push({ ...d.data.proposalItems[0] });
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.proposalItems[0].proposalId = 999;
      }),
    );
    expectInvalid(
      makeDocument((d) => {
        d.data.proposalItems.push({
          ...d.data.proposalItems[0],
          id: 63,
          position: 0,
        });
      }),
    );
    for (const kind of ['drink', 'FOOD', '', null]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.proposalItems[0].kind = kind;
        }),
      );
    }
    for (const description of ['', '   ', 'x'.repeat(201)]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.proposalItems[0].description = description;
        }),
      );
    }
    for (const kcal of [-1, 20001, 1.5, '10']) {
      expectInvalid(
        makeDocument((d) => {
          d.data.proposalItems[0].kcal = kcal;
        }),
      );
    }
    for (const position of [-1, 1.5, '0', null]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.proposalItems[0].position = position;
        }),
      );
    }

    // Same position is allowed across different proposals (50:0 and 51:0).
    expect(
      validateBackupDocument(makeDocument(), { schemaVersion: 2 }).data.proposalItems.filter(
        (item) => item.position === 0,
      ).map((item) => item.proposalId),
    ).toEqual([50, 51]);

    const reversed = makeDocument((d) => {
      d.data.proposalItems.reverse();
    });
    expect(
      validateBackupDocument(reversed, { schemaVersion: 2 }).data.proposalItems.map((item) => item.id),
    ).toEqual([62, 61, 60]);
  });

  it('validates inference config URLs, models and ignores apiToken', () => {
    expectInvalid(
      makeDocument((d) => {
        delete d.data.inferenceConfig;
      }),
    );
    for (const config of [null, [], 'config', 5]) {
      expectInvalid(
        makeDocument((d) => {
          d.data.inferenceConfig = config;
        }),
      );
    }

    const validOverrides = [
      { baseUrl: 'http://example.test/v1', model: '' },
      { baseUrl: ' https://example.test/v1/// ', model: '   ' },
      { baseUrl: `https://example.test/${'a'.repeat(2027)}`, model: 'm'.repeat(200) },
    ];
    for (const overrides of validOverrides) {
      const doc = makeDocument((d) => {
        d.data.inferenceConfig = { ...d.data.inferenceConfig, ...overrides };
      });
      const result = validateBackupDocument(doc, { schemaVersion: 2 }).data.inferenceConfig;
      expect(result.baseUrl.startsWith('http')).toBe(true);
      expect(result.baseUrl.endsWith('/')).toBe(false);
      expect(result.model.length).toBeLessThanOrEqual(200);
    }

    const invalidOverrides = [
      { baseUrl: '' },
      { baseUrl: '   ' },
      { baseUrl: 'not-a-url' },
      { baseUrl: 'ftp://example.test/v1' },
      { baseUrl: 'javascript:alert(1)' },
      { baseUrl: 'file:///tmp/backup' },
      { baseUrl: 'https://' },
      { baseUrl: `https://example.test/${'a'.repeat(2049)}` },
      { baseUrl: 42 },
      { baseUrl: null },
      { model: 'm'.repeat(201) },
      { model: 42 },
      { model: null },
      { updatedAt: 'not-a-date' },
      { updatedAt: undefined },
    ];
    for (const overrides of invalidOverrides) {
      expectInvalid(
        makeDocument((d) => {
          d.data.inferenceConfig = { ...d.data.inferenceConfig, ...overrides };
        }),
      );
    }
  });

  it('ignores apiToken in inferenceConfig and never returns it', () => {
    const document = minimalDocument((doc) => {
      doc.data.inferenceConfig.apiToken = 'evil-token';
      doc.data.inferenceConfig.extra = 'ignored';
    });
    const prepared = validateBackupDocument(document, { schemaVersion: 2 });
    expect(JSON.stringify(prepared)).not.toContain('evil-token');
    expect(JSON.stringify(prepared)).not.toContain('ignored');
    expect(prepared.data.inferenceConfig).not.toHaveProperty('apiToken');
  });

  it('schema v3 normalizes and freezes appSettings and calorieRecommendations, ignoring unknown or token fields', () => {
    const document = schema3Document((doc) => {
      doc.data.appSettings.updatedAt = '2026-05-15T11:55:00+02:00';
      doc.data.appSettings.apiToken = 'evil-app-token';
      doc.data.appSettings.extra = 'ignored-app';
      doc.data.calorieRecommendations[0].createdAt = '2026-05-15T11:50:00+02:00';
      doc.data.calorieRecommendations[0].updatedAt = '2026-05-15T11:51:00+02:00';
      doc.data.calorieRecommendations[0].apiToken = 'evil-rec-token';
      doc.data.calorieRecommendations[0].extra = 'ignored-rec';
    });
    const result = validateBackupDocument(document, { schemaVersion: 3 });
    expect(result.schemaVersion).toBe(3);
    expect(result.data.appSettings).toEqual({
      calorieRecommendationEnabled: true,
      updatedAt: '2026-05-15T09:55:00.000Z',
    });
    expect(Object.keys(result.data.appSettings).sort()).toEqual([
      'calorieRecommendationEnabled',
      'updatedAt',
    ]);
    expect(result.data.calorieRecommendations).toEqual([
      {
        dayId: 2,
        mealDescription: 'Haferflocken',
        mealKcal: 350,
        recommendationText: 'Nächstes Mal eine kleinere Portion wählen und 70 kcal sparen.',
        createdAt: '2026-05-15T09:50:00.000Z',
        updatedAt: '2026-05-15T09:51:00.000Z',
      },
    ]);
    expect(Object.keys(result.data.calorieRecommendations[0]).sort()).toEqual([
      'createdAt',
      'dayId',
      'mealDescription',
      'mealKcal',
      'recommendationText',
      'updatedAt',
    ]);
    expect(JSON.stringify(result)).not.toContain('evil-');
    expect(JSON.stringify(result)).not.toContain('ignored-');
    expect(Object.isFrozen(result.data.calorieRecommendations[0])).toBe(true);
  });

  it('schema v3 accepts boundary values for recommendations', () => {
    const document = schema3Document((doc) => {
      doc.data.appSettings.calorieRecommendationEnabled = false;
      doc.data.calorieRecommendations = [
        {
          dayId: 1,
          mealDescription: 'x'.repeat(200),
          mealKcal: 0,
          recommendationText: 'y'.repeat(500),
          createdAt: '2026-05-15T09:50:00.000Z',
          updatedAt: '2026-05-15T09:50:00.000Z',
        },
        {
          dayId: 2,
          mealDescription: 'y',
          mealKcal: 20000,
          recommendationText: 'z',
          createdAt: '2026-05-15T09:50:00.000Z',
          updatedAt: '2026-05-15T09:50:00.000Z',
        },
      ];
    });
    const result = validateBackupDocument(document, { schemaVersion: 3 });
    expect(result.data.appSettings.calorieRecommendationEnabled).toBe(false);
    expect(result.data.calorieRecommendations).toHaveLength(2);
    expect(result.data.calorieRecommendations[0].mealDescription).toHaveLength(200);
    expect(result.data.calorieRecommendations[0].mealKcal).toBe(0);
    expect(result.data.calorieRecommendations[0].recommendationText).toHaveLength(500);
    expect(result.data.calorieRecommendations[1].mealKcal).toBe(20000);
  });

  it('schema v3 rejects malformed appSettings and calorieRecommendations without mutating input', () => {
    const invalidAppSettings = [
      undefined,
      null,
      [],
      'settings',
      42,
      { updatedAt: '2026-05-15T09:55:00.000Z' },
      { calorieRecommendationEnabled: 'true', updatedAt: '2026-05-15T09:55:00.000Z' },
      { calorieRecommendationEnabled: 1, updatedAt: '2026-05-15T09:55:00.000Z' },
      { calorieRecommendationEnabled: null, updatedAt: '2026-05-15T09:55:00.000Z' },
      { calorieRecommendationEnabled: true },
      { calorieRecommendationEnabled: true, updatedAt: 'not-a-date' },
      { calorieRecommendationEnabled: true, updatedAt: 123 },
    ];
    for (const value of invalidAppSettings) {
      expectInvalid(
        schema3Document((doc) => {
          if (value === undefined) {
            delete doc.data.appSettings;
          } else {
            doc.data.appSettings = value;
          }
        }),
        { options: { schemaVersion: 3 } },
      );
    }

    for (const value of [undefined, null, {}, 'recs', 5]) {
      expectInvalid(
        schema3Document((doc) => {
          if (value === undefined) {
            delete doc.data.calorieRecommendations;
          } else {
            doc.data.calorieRecommendations = value;
          }
        }),
        { options: { schemaVersion: 3 } },
      );
    }

    const invalidOverrides = [
      (rec) => {
        rec.dayId = 0;
      },
      (rec) => {
        rec.dayId = -1;
      },
      (rec) => {
        rec.dayId = 1.5;
      },
      (rec) => {
        rec.dayId = '2';
      },
      (rec) => {
        rec.dayId = 999;
      },
      (rec) => {
        rec.mealDescription = '';
      },
      (rec) => {
        rec.mealDescription = '   ';
      },
      (rec) => {
        rec.mealDescription = 'x'.repeat(201);
      },
      (rec) => {
        rec.mealDescription = 42;
      },
      (rec) => {
        rec.mealKcal = -1;
      },
      (rec) => {
        rec.mealKcal = 20001;
      },
      (rec) => {
        rec.mealKcal = 10.5;
      },
      (rec) => {
        rec.mealKcal = '350';
      },
      (rec) => {
        rec.recommendationText = '';
      },
      (rec) => {
        rec.recommendationText = '   ';
      },
      (rec) => {
        rec.recommendationText = 'x'.repeat(501);
      },
      (rec) => {
        rec.recommendationText = 42;
      },
      (rec) => {
        rec.createdAt = 'not-a-date';
      },
      (rec) => {
        rec.updatedAt = 'not-a-date';
      },
      (rec) => {
        delete rec.createdAt;
      },
      (rec) => {
        delete rec.updatedAt;
      },
    ];
    for (const mutateRec of invalidOverrides) {
      const before = schema3Document();
      const snapshot = structuredClone(before);
      expectInvalid(
        schema3Document((doc) => mutateRec(doc.data.calorieRecommendations[0])),
        { options: { schemaVersion: 3 } },
      );
      expect(before).toEqual(snapshot);
    }

    // Non-object entries and duplicate dayIds are rejected.
    for (const rec of [null, [], 'rec', 5]) {
      expectInvalid(
        schema3Document((doc) => {
          doc.data.calorieRecommendations = [rec];
        }),
        { options: { schemaVersion: 3 } },
      );
    }
    expectInvalid(
      schema3Document((doc) => {
        doc.data.calorieRecommendations.push({ ...doc.data.calorieRecommendations[0] });
      }),
      { options: { schemaVersion: 3 } },
    );
  });

  it('schema v2 ignores absent or malformed new fields and applies Off/[] defaults', () => {
    const document = minimalDocument((doc) => {
      doc.data.appSettings = 'malformed-new-field';
      doc.data.calorieRecommendations = [{ dayId: 999, broken: true }];
    });
    for (const options of [undefined, { schemaVersion: 3 }, { schemaVersion: 2 }]) {
      const result = validateBackupDocument(document, options);
      expect(result.schemaVersion).toBe(2);
      expect(result.data.appSettings).toEqual({
        calorieRecommendationEnabled: false,
        updatedAt: '2026-05-15T10:00:00.000Z',
      });
      expect(result.data.calorieRecommendations).toEqual([]);
    }
  });

  it('returns strictly normalized numeric and null fields', () => {
    const document = makeDocument();
    const result = validateBackupDocument(document, { schemaVersion: 2 });
    expect(result.data.profile.goalOffsetKcal).toBe(0);
    expect(result.data.days[0].goalOffsetKcal).toBeNull();
    expect(result.data.days[1].goalOffsetKcal).toBe(-200);
    expect(result.data.chatTurns[0].userMessageId).toBe(30);
    expect(result.data.chatTurns[1].userMessageId).toBeNull();
    expect(result.data.chatTurns[1].assistantMessageId).toBeNull();
    expect(result.data.chatTurns[1].errorKind).toBe('network');
    expect(result.data.chatTurns[1].errorStatus).toBeNull();
    expect(result.data.foodProposals[0].resolvedAt).toBeNull();
    expect(result.data.foodProposals[1].resolvedAt).toBe('2026-05-14T10:05:00.000Z');
  });
});
