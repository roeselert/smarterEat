import fs from 'node:fs/promises';

export const BACKUP_AI_BASE_URL = 'https://ai.example.test/v1';

export function createValidBackup(mutate = () => {}) {
  const backup = {
    format: 'smarter-eat-backup',
    formatVersion: 1,
    schemaVersion: 3,
    exportedAt: '2026-05-15T10:00:00.000Z',
    data: {
      profile: {
        sex: 'female',
        ageYears: 30,
        heightCm: 165,
        weightKg: 60,
        goalOffsetKcal: -200,
        updatedAt: '2026-05-14T09:00:00.000Z',
      },
      days: [
        {
          id: 10,
          dayDate: '2026-05-14',
          profileId: 1,
          snapshotSex: 'female',
          snapshotAgeYears: 30,
          snapshotHeightCm: 165,
          snapshotWeightKg: 60,
          restingEnergyKcal: 1320,
          goalOffsetKcal: null,
          createdAt: '2026-05-14T08:00:00.000Z',
          updatedAt: '2026-05-14T09:00:00.000Z',
        },
        {
          id: 11,
          dayDate: '2026-05-15',
          profileId: 1,
          snapshotSex: 'female',
          snapshotAgeYears: 30,
          snapshotHeightCm: 165,
          snapshotWeightKg: 60,
          restingEnergyKcal: 1320,
          goalOffsetKcal: -200,
          createdAt: '2026-05-15T08:00:00.000Z',
          updatedAt: '2026-05-15T09:00:00.000Z',
        },
      ],
      foodEntries: [
        {
          id: 2,
          dayId: 10,
          description: 'Backup Abendessen',
          kcal: 420,
          source: 'manual',
          createdAt: '2026-05-14T18:00:00.000Z',
          updatedAt: '2026-05-14T18:00:00.000Z',
        },
        {
          id: 3,
          dayId: 11,
          description: 'Backup Frühstück',
          kcal: 280,
          source: 'ai',
          createdAt: '2026-05-15T08:30:00.000Z',
          updatedAt: '2026-05-15T08:30:00.000Z',
        },
      ],
      movementEntries: [
        {
          id: 5,
          dayId: 11,
          description: 'Backup Joggen',
          kcal: 300,
          source: 'ai',
          createdAt: '2026-05-15T08:45:00.000Z',
          updatedAt: '2026-05-15T08:45:00.000Z',
        },
      ],
      chatMessages: [
        {
          id: 20,
          role: 'user',
          content: 'Backup Frage',
          createdAt: '2026-05-15T09:00:00.000Z',
        },
        {
          id: 21,
          role: 'assistant',
          content: 'Backup Antwort',
          createdAt: '2026-05-15T09:00:01.000Z',
        },
        {
          id: 22,
          role: 'user',
          content: 'Backup Vorschlag',
          createdAt: '2026-05-15T09:01:00.000Z',
        },
        {
          id: 23,
          role: 'assistant',
          content: 'Hier ist ein Vorschlag',
          createdAt: '2026-05-15T09:01:01.000Z',
        },
      ],
      chatTurns: [
        {
          id: 30,
          userMessageId: 20,
          assistantMessageId: 21,
          targetDate: '2026-05-15',
          status: 'answered',
          errorKind: null,
          errorStatus: null,
          createdAt: '2026-05-15T09:00:00.100Z',
          updatedAt: '2026-05-15T09:00:01.000Z',
        },
        {
          id: 31,
          userMessageId: 22,
          assistantMessageId: 23,
          targetDate: '2026-05-15',
          status: 'answered',
          errorKind: null,
          errorStatus: null,
          createdAt: '2026-05-15T09:01:00.100Z',
          updatedAt: '2026-05-15T09:01:01.000Z',
        },
      ],
      foodProposals: [
        {
          id: 40,
          turnId: 31,
          status: 'pending',
          createdAt: '2026-05-15T09:01:00.200Z',
          resolvedAt: null,
        },
      ],
      proposalItems: [
        {
          id: 50,
          proposalId: 40,
          kind: 'food',
          description: 'Backup Haferflocken',
          kcal: 350,
          position: 0,
        },
        {
          id: 51,
          proposalId: 40,
          kind: 'movement',
          description: 'Backup Spaziergang',
          kcal: 120,
          position: 1,
        },
      ],
      inferenceConfig: {
        baseUrl: BACKUP_AI_BASE_URL,
        model: 'backup-model',
        updatedAt: '2026-05-15T08:15:00.000Z',
      },
      appSettings: {
        calorieRecommendationEnabled: false,
        updatedAt: '2026-05-15T09:55:00.000Z',
      },
      calorieRecommendations: [],
    },
  };
  mutate(backup);
  return backup;
}

export function createLegacySchema2Backup(mutate = () => {}) {
  return createValidBackup((backup) => {
    backup.schemaVersion = 2;
    delete backup.data.appSettings;
    delete backup.data.calorieRecommendations;
    mutate(backup);
  });
}

export function createProfilelessBackup(mutate = () => {}) {
  return createValidBackup((backup) => {
    backup.data.profile = null;
    backup.data.days = [];
    backup.data.foodEntries = [];
    backup.data.movementEntries = [];
    backup.data.chatMessages = [];
    backup.data.chatTurns = [];
    backup.data.foodProposals = [];
    backup.data.proposalItems = [];
    backup.data.calorieRecommendations = [];
    mutate(backup);
  });
}

export async function downloadBackup(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('data-export').click(),
  ]);
  const path = await download.path();
  const text = await fs.readFile(path, 'utf8');
  return {
    download,
    filename: download.suggestedFilename(),
    text,
    json: JSON.parse(text),
  };
}

export async function selectBackupFile(page, { name = 'backup.json', content } = {}) {
  const buffer = Buffer.isBuffer(content)
    ? content
    : Buffer.from(
        typeof content === 'string' ? content : JSON.stringify(content),
        'utf8',
      );
  await page.getByTestId('data-import-file').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer,
  });
}

export async function selectSyntheticFile(
  page,
  { name = 'backup.json', content = '{}', size, failRead = false } = {},
) {
  await page.evaluate(
    ({ fileName, fileContent, fakeSize, shouldFailRead }) => {
      const input = document.querySelector('[data-testid="data-import-file"]');
      const file = new File([fileContent], fileName, { type: 'application/json' });
      if (typeof fakeSize === 'number') {
        Object.defineProperty(file, 'size', { value: fakeSize });
      }
      if (shouldFailRead) {
        Object.defineProperty(file, 'text', {
          value: async () => {
            throw new Error('read failed');
          },
        });
      }
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    {
      fileName: name,
      fileContent: content,
      fakeSize: size,
      shouldFailRead: failRead,
    },
  );
}

export async function tokenLeakReport(page, secret) {
  return page.evaluate(async (value) => {
    const storage = [
      ...Object.entries({ ...localStorage }),
      ...Object.entries({ ...sessionStorage }),
    ]
      .map(([key, entry]) => `${key}=${entry}`)
      .join('\n');
    const cacheLeaks = [];
    for (const name of await caches.keys()) {
      if (name.includes(value)) {
        cacheLeaks.push(`name:${name}`);
      }
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (request.url.includes(value)) {
          cacheLeaks.push(`url:${request.url}`);
        }
        const response = await cache.match(request);
        if (response && (await response.clone().text()).includes(value)) {
          cacheLeaks.push(`body:${request.url}`);
        }
      }
    }
    return {
      dom: document.documentElement.innerHTML.includes(value),
      text: document.body.innerText.includes(value),
      storage: storage.includes(value),
      cookie: document.cookie.includes(value),
      cacheLeaks,
    };
  }, secret);
}
