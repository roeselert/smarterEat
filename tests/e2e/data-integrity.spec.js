import { test, expect } from '@playwright/test';
import {
  addManualTodayEntry,
  installDiagnostics,
  openApp,
  reloadApp,
  startAppWithProfile,
} from '../helpers/app.js';
import { listRepoFiles, readRepoText } from '../helpers/repo.js';

async function loadProductionModules(page) {
  return page.evaluate(async () => {
    const base = `${location.origin}/smarter-eat/src/smarter-eat`;
    const [localDatabase, loader, migrations, profileModule, settingsModule, dayLogModule, chatModule] =
      await Promise.all([
        import(`${base}/local-store/boundary/local-database.js`),
        import(`${base}/local-store/boundary/pglite-loader.js`),
        import(`${base}/local-store/boundary/migrations.js`),
        import(`${base}/profile/control/profile-management.js`),
        import(`${base}/inference-settings/control/provider-configuration.js`),
        import(`${base}/daily-log/control/day-log.js`),
        import(`${base}/chat-nutrition/control/chat-conversation.js`),
      ]);
    return {
      hasDatabase: typeof localDatabase.createLocalDatabase === 'function',
      hasLoader: typeof loader.loadPGliteClass === 'function',
      hasMigrations: typeof migrations.runMigrations === 'function',
      hasProfile: typeof profileModule.createProfileManagement === 'function',
      hasSettings: typeof settingsModule.createProviderConfiguration === 'function',
      hasDayLog: typeof dayLogModule.createDayLog === 'function',
      hasChat: typeof chatModule.createChatConversation === 'function',
    };
  });
}

test.describe('Data integrity, SQL injection safety and transaction atomicity', () => {
  test('NFR-2/NFR-1: SQL and HTML payload strings round-trip literally in the UI without executing', async ({
    page,
  }) => {
    const diagnostics = await installDiagnostics(page);
    await startAppWithProfile(page);

    const sqlPayload = "'); DROP TABLE day; --";
    const htmlPayload = '<img src=x onerror="window.__xss=1">';
    const unicodePayload = '🍎 Ünïcode "Zitat" 中文';

    await addManualTodayEntry(page, {
      kind: 'food',
      description: sqlPayload,
      kcal: 100,
    });
    await addManualTodayEntry(page, {
      kind: 'food',
      description: unicodePayload,
      kcal: 200,
    });
    await addManualTodayEntry(page, {
      kind: 'movement',
      description: "Robert'); DELETE FROM day;--",
      kcal: 50,
    });

    const foodList = page.getByTestId('food-list');
    await expect(foodList).toContainText(sqlPayload);
    await expect(foodList).toContainText(unicodePayload);
    await expect(page.getByTestId('movement-list')).toContainText(
      "Robert'); DELETE FROM day;--",
    );
    await expect(page.getByTestId('intake')).toHaveText('300 kcal');
    await expect(page.getByTestId('movement-total')).toHaveText('50 kcal');

    // Edit one entry to an HTML payload; it must remain literal text.
    await foodList.locator('li').nth(0).getByTestId('entry-edit').click();
    await page.getByTestId('entry-description').fill(htmlPayload);
    await page.getByTestId('entry-kcal').fill('120');
    await page.getByTestId('entry-save').click();
    await expect(foodList).toContainText(htmlPayload);
    await expect(page.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => window.__xss ?? null)).toBeNull();

    await reloadApp(page);
    await expect(page.getByTestId('food-list')).toContainText(htmlPayload);
    await expect(page.getByTestId('food-list')).toContainText(unicodePayload);
    await expect(page.getByTestId('movement-list')).toContainText(
      "Robert'); DELETE FROM day;--",
    );
    await expect(page.getByTestId('intake')).toHaveText('320 kcal');

    // Tables are intact: edit and delete still work after reload.
    await page
      .getByTestId('food-list')
      .locator('li')
      .nth(1)
      .getByTestId('entry-delete')
      .click();
    await expect(page.getByTestId('food-list').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('intake')).toHaveText('120 kcal');
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('NFR-2/NFR-4: production controls persist SQL/unicode payloads literally and invalid input never mutates rows', async ({
    page,
  }) => {
    await openApp(page);
    expect(await loadProductionModules(page)).toEqual({
      hasDatabase: true,
      hasLoader: true,
      hasMigrations: true,
      hasProfile: true,
      hasSettings: true,
      hasDayLog: true,
      hasChat: true,
    });

    const result = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const { createProfileManagement } = await import(
        `${base}/profile/control/profile-management.js`
      );
      const { createProviderConfiguration } = await import(
        `${base}/inference-settings/control/provider-configuration.js`
      );
      const { createDayLog } = await import(
        `${base}/daily-log/control/day-log.js`
      );

      const PGliteClass = await loadPGliteClass();
      const dataDir = `idb://smarter-eat-integrity-${crypto.randomUUID()}`;
      const db = await createLocalDatabase({ PGliteClass, dataDir });
      const profileManagement = createProfileManagement({ db });
      await profileManagement.saveProfile({
        sex: 'male',
        ageYears: 30,
        heightCm: 180,
        weightKg: 80,
        goalOffsetKcal: null,
      });
      const dayLog = createDayLog({
        db,
        profileManagement,
        now: () => new Date('2026-05-15T10:00:00Z'),
      });
      const providerConfiguration = createProviderConfiguration({ db });

      const payloads = [
        "O'Reilly's Apfel",
        '"; DROP TABLE day; --',
        "Robert'); DROP TABLE food_entry;--",
        '🍎 Ünïcode "Zitat" 中文',
      ];
      for (const description of payloads) {
        await dayLog.addFoodEntry('2026-05-15', {
          description,
          kcal: 10,
          source: 'manual',
        });
      }
      const beforeInvalid = await db.one(
        'SELECT count(*)::int AS count FROM food_entry',
      );
      let invalidCode = null;
      try {
        await dayLog.addFoodEntry('2026-05-15', {
          description: 'x'.repeat(201),
          kcal: 10,
          source: 'manual',
        });
      } catch (error) {
        invalidCode = error.code;
      }
      let invalidKcalCode = null;
      try {
        await dayLog.addFoodEntry('2026-05-15', {
          description: 'Apfel',
          kcal: 20001,
          source: 'manual',
        });
      } catch (error) {
        invalidKcalCode = error.code;
      }
      const afterInvalid = await db.one(
        'SELECT count(*)::int AS count FROM food_entry',
      );

      const storedRows = await db.many(
        'SELECT id, description, kcal, source FROM food_entry ORDER BY id ASC',
      );
      const updatePayload = "Update 'payload'; DELETE FROM day; --";
      await dayLog.updateFoodEntry(storedRows[0].id, {
        description: updatePayload,
        kcal: 55,
      });
      const updated = await db.one(
        'SELECT description, kcal FROM food_entry WHERE id = $1',
        [storedRows[0].id],
      );
      await dayLog.deleteFoodEntry(storedRows[1].id);
      const afterDelete = await db.one(
        'SELECT count(*)::int AS count FROM food_entry',
      );

      const modelPayload = "mod'el; DELETE FROM profile; --";
      await providerConfiguration.saveConfiguration({
        model: modelPayload,
      });
      const config = await providerConfiguration.getConfiguration();
      const configColumns = (
        await db.many(
          `SELECT column_name
           FROM information_schema.columns
           WHERE table_name = 'inference_config'
           ORDER BY ordinal_position`,
        )
      ).map((row) => row.column_name);
      const configRow = await db.one(
        'SELECT id, model FROM inference_config WHERE id = 1',
      );

      const tables = (
        await db.many(
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
        )
      ).map((row) => row.tablename);
      const history = await dayLog.listHistory();
      await db.close();

      return {
        storedDescriptions: storedRows.map((row) => row.description),
        beforeInvalid: Number(beforeInvalid.count),
        afterInvalid: Number(afterInvalid.count),
        invalidCode,
        invalidKcalCode,
        updated: { description: updated.description, kcal: updated.kcal },
        afterDelete: Number(afterDelete.count),
        config: {
          model: config.model,
          hasBaseUrl: 'baseUrl' in config,
          hasApiToken: 'apiToken' in config,
        },
        configColumns,
        configRow,
        tables,
        historyCount: history.length,
      };
    });

    expect(result.storedDescriptions).toEqual([
      "O'Reilly's Apfel",
      '"; DROP TABLE day; --',
      "Robert'); DROP TABLE food_entry;--",
      '🍎 Ünïcode "Zitat" 中文',
    ]);
    expect(result.beforeInvalid).toBe(4);
    expect(result.invalidCode).toBe('INVALID_DESCRIPTION');
    expect(result.invalidKcalCode).toBe('INVALID_KCAL');
    expect(result.afterInvalid).toBe(4);
    expect(result.updated).toEqual({
      description: "Update 'payload'; DELETE FROM day; --",
      kcal: 55,
    });
    expect(result.afterDelete).toBe(3);
    expect(result.config).toEqual({
      model: "mod'el; DELETE FROM profile; --",
      hasBaseUrl: false,
      hasApiToken: false,
    });
    expect(result.configColumns).toEqual(['id', 'model', 'updated_at']);
    expect(result.configRow).toEqual({
      id: 1,
      model: "mod'el; DELETE FROM profile; --",
    });
    expect(result.tables).toEqual([
      'chat_message',
      'chat_turn',
      'day',
      'food_entry',
      'food_proposal',
      'inference_config',
      'movement_entry',
      'profile',
      'proposal_item',
      'schema_migration',
    ]);
    expect(result.historyCount).toBe(0);

    // Static guard: no user-value interpolation inside SQL-bearing lines.
    for (const file of listRepoFiles('src')) {
      if (!file.endsWith('.js')) {
        continue;
      }
      const source = readRepoText(file);
      for (const line of source.split(/\r?\n/)) {
        if (/\b(SELECT|INSERT|UPDATE|DELETE|CREATE TABLE|ALTER TABLE)\b/.test(line)) {
          expect(line, `${file} interpoliert SQL`).not.toContain('${');
        }
      }
    }
  });

  test('NFR-4: migrations are idempotent and direct transactions roll back or commit atomically', async ({
    page,
  }) => {
    await openApp(page);
    const result = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const { runMigrations } = await import(
        `${base}/local-store/boundary/migrations.js`
      );
      const PGliteClass = await loadPGliteClass();
      const dataDir = `idb://smarter-eat-tx-${crypto.randomUUID()}`;
      const db = await createLocalDatabase({ PGliteClass, dataDir });
      await runMigrations(db);
      await runMigrations(db);

      const migrationRows = await db.many(
        'SELECT version FROM schema_migration ORDER BY version',
      );
      const configRows = await db.many(
        'SELECT id, model FROM inference_config ORDER BY id',
      );
      const legacyColumns = await db.many(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_name = 'inference_config'
           AND column_name IN ('base_url', 'api_token')`,
      );
      const errorKindConstraint = await db.one(
        `SELECT pg_get_constraintdef(oid) AS definition
         FROM pg_constraint
         WHERE conname = 'chat_turn_error_kind_check'`,
      );

      let rollbackError = null;
      try {
        await db.transaction(async (tx) => {
          await tx.query(
            "INSERT INTO chat_message (role, content) VALUES ('user', $1)",
            ['wird zurückgerollt'],
          );
          await tx.query(
            "INSERT INTO chat_turn (user_message_id, target_date, status) VALUES ((SELECT id FROM chat_message WHERE content = $1), '2026-05-15', 'pending')",
            ['wird zurückgerollt'],
          );
          throw new Error('erzwungener Fehler');
        });
      } catch (error) {
        rollbackError = error.message;
      }
      const afterRollback = {
        messages: Number(
          (await db.one('SELECT count(*)::int AS count FROM chat_message')).count,
        ),
        turns: Number(
          (await db.one('SELECT count(*)::int AS count FROM chat_turn')).count,
        ),
      };

      await db.transaction(async (tx) => {
        await tx.query(
          "INSERT INTO chat_message (role, content) VALUES ('assistant', $1)",
          ['bleibt'],
        );
      });
      const committed = await db.many('SELECT content FROM chat_message');
      await db.close();

      const reopened = await createLocalDatabase({ PGliteClass, dataDir });
      const reopenedRows = await reopened.many('SELECT content FROM chat_message');
      const reopenedMigrations = await reopened.many(
        'SELECT version FROM schema_migration',
      );
      await reopened.close();

      return {
        migrationRows: migrationRows.map((row) => Number(row.version)),
        configRows,
        legacyColumns,
        errorKindConstraint: errorKindConstraint?.definition ?? null,
        rollbackError,
        afterRollback,
        committed: committed.map((row) => row.content),
        reopenedRows: reopenedRows.map((row) => row.content),
        reopenedMigrations: reopenedMigrations.map((row) => Number(row.version)),
      };
    });

    expect(result.migrationRows).toEqual([1, 2]);
    expect(result.configRows).toEqual([{ id: 1, model: '' }]);
    expect(result.legacyColumns).toEqual([]);
    expect(result.errorKindConstraint).toContain('unauthorized');
    expect(result.rollbackError).toBe('erzwungener Fehler');
    expect(result.afterRollback).toEqual({ messages: 0, turns: 0 });
    expect(result.committed).toEqual(['bleibt']);
    expect(result.reopenedRows).toEqual(['bleibt']);
    expect(result.reopenedMigrations).toEqual([1, 2]);
  });

  test('FR-11/NFR-4: forced failure during proposal confirmation rolls back entries and proposal status', async ({
    page,
  }) => {
    await openApp(page);
    const result = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const { createProfileManagement } = await import(
        `${base}/profile/control/profile-management.js`
      );
      const { createProviderConfiguration } = await import(
        `${base}/inference-settings/control/provider-configuration.js`
      );
      const { createDayLog } = await import(
        `${base}/daily-log/control/day-log.js`
      );
      const { createChatConversation } = await import(
        `${base}/chat-nutrition/control/chat-conversation.js`
      );

      const PGliteClass = await loadPGliteClass();
      const db = await createLocalDatabase({
        PGliteClass,
        dataDir: `idb://smarter-eat-rollback-proposal-${crypto.randomUUID()}`,
      });
      const profileManagement = createProfileManagement({ db });
      await profileManagement.saveProfile({
        sex: 'male',
        ageYears: 30,
        heightCm: 180,
        weightKg: 80,
        goalOffsetKcal: null,
      });
      const providerConfiguration = createProviderConfiguration({ db });
      await providerConfiguration.saveConfiguration({
        model: 'model-proposal',
      });
      const fixedNow = () => new Date('2026-05-15T10:00:00Z');
      const dayLog = createDayLog({ db, profileManagement, now: fixedNow });
      const inferenceClient = {
        async sendChatCompletion() {
          return JSON.stringify({
            kind: 'proposal',
            message: 'Vorschlag zum Prüfen',
            items: [
              { kind: 'food', description: 'Haferflocken', kcal: 350 },
              { kind: 'movement', description: 'Joggen', kcal: 300 },
            ],
          });
        },
      };
      const chat = createChatConversation({
        db,
        dailyLog: dayLog,
        providerConfiguration,
        inferenceClient,
        accessTokenProvider: async () => 'token-proposal',
        now: fixedNow,
      });

      const state = await chat.sendMessage('Haferflocken und Joggen');
      const proposal = state.proposals[0];
      const items = proposal.items.map((item) => ({
        kind: item.kind,
        description: item.description,
        kcal: item.kcal,
      }));

      const originalAddEntries = dayLog.addEntries;
      let forcedFailure = null;
      dayLog.addEntries = async (...args) => {
        await originalAddEntries(...args);
        throw new Error('erzwungener Transaktionsfehler');
      };
      try {
        await chat.confirmProposal(proposal.id, items);
      } catch (error) {
        forcedFailure = error.message;
      }

      const afterFailure = {
        foodEntries: Number(
          (await db.one('SELECT count(*)::int AS count FROM food_entry')).count,
        ),
        movementEntries: Number(
          (await db.one('SELECT count(*)::int AS count FROM movement_entry')).count,
        ),
        proposalStatus: (
          await db.one('SELECT status FROM food_proposal WHERE id = $1', [
            proposal.id,
          ])
        ).status,
        itemCount: Number(
          (
            await db.one(
              'SELECT count(*)::int AS count FROM proposal_item WHERE proposal_id = $1',
              [proposal.id],
            )
          ).count,
        ),
        storedItems: (
          await db.many(
            'SELECT kind, description, kcal, position FROM proposal_item WHERE proposal_id = $1 ORDER BY position',
            [proposal.id],
          )
        ).map((row) => ({
          kind: row.kind,
          description: row.description,
          kcal: row.kcal,
          position: row.position,
        })),
      };

      dayLog.addEntries = originalAddEntries;
      await chat.confirmProposal(proposal.id, items);
      const afterSuccess = {
        foodEntries: Number(
          (await db.one('SELECT count(*)::int AS count FROM food_entry')).count,
        ),
        movementEntries: Number(
          (await db.one('SELECT count(*)::int AS count FROM movement_entry')).count,
        ),
        proposalStatus: (
          await db.one('SELECT status FROM food_proposal WHERE id = $1', [
            proposal.id,
          ])
        ).status,
        sources: (
          await db.many(
            'SELECT source FROM food_entry UNION ALL SELECT source FROM movement_entry ORDER BY source',
          )
        ).map((row) => row.source),
        positions: (
          await db.many(
            'SELECT position FROM proposal_item WHERE proposal_id = $1 ORDER BY position',
            [proposal.id],
          )
        ).map((row) => row.position),
      };

      let secondConfirmCode = null;
      try {
        await chat.confirmProposal(proposal.id, items);
      } catch (error) {
        secondConfirmCode = error.code;
      }
      const afterSecondConfirm = {
        foodEntries: Number(
          (await db.one('SELECT count(*)::int AS count FROM food_entry')).count,
        ),
        movementEntries: Number(
          (await db.one('SELECT count(*)::int AS count FROM movement_entry')).count,
        ),
        proposalStatus: (
          await db.one('SELECT status FROM food_proposal WHERE id = $1', [
            proposal.id,
          ])
        ).status,
      };
      await db.close();

      return {
        forcedFailure,
        afterFailure,
        afterSuccess,
        secondConfirmCode,
        afterSecondConfirm,
      };
    });

    expect(result.forcedFailure).toBe('erzwungener Transaktionsfehler');
    expect(result.afterFailure).toEqual({
      foodEntries: 0,
      movementEntries: 0,
      proposalStatus: 'pending',
      itemCount: 2,
      storedItems: [
        { kind: 'food', description: 'Haferflocken', kcal: 350, position: 0 },
        { kind: 'movement', description: 'Joggen', kcal: 300, position: 1 },
      ],
    });
    expect(result.afterSuccess).toEqual({
      foodEntries: 1,
      movementEntries: 1,
      proposalStatus: 'confirmed',
      sources: ['ai', 'ai'],
      positions: [0, 1],
    });
    expect(result.secondConfirmCode).toBe('PROPOSAL_ALREADY_RESOLVED');
    expect(result.afterSecondConfirm).toEqual({
      foodEntries: 1,
      movementEntries: 1,
      proposalStatus: 'confirmed',
    });
  });

  test('FR-12/NFR-4: forced failure during manual fallback save rolls back entry and keeps turn failed', async ({
    page,
  }) => {
    await openApp(page);
    const result = await page.evaluate(async () => {
      const base = `${location.origin}/smarter-eat/src/smarter-eat`;
      const { createLocalDatabase } = await import(
        `${base}/local-store/boundary/local-database.js`
      );
      const { loadPGliteClass } = await import(
        `${base}/local-store/boundary/pglite-loader.js`
      );
      const { createProfileManagement } = await import(
        `${base}/profile/control/profile-management.js`
      );
      const { createProviderConfiguration } = await import(
        `${base}/inference-settings/control/provider-configuration.js`
      );
      const { createDayLog } = await import(
        `${base}/daily-log/control/day-log.js`
      );
      const { createChatConversation } = await import(
        `${base}/chat-nutrition/control/chat-conversation.js`
      );

      const PGliteClass = await loadPGliteClass();
      const db = await createLocalDatabase({
        PGliteClass,
        dataDir: `idb://smarter-eat-rollback-manual-${crypto.randomUUID()}`,
      });
      const profileManagement = createProfileManagement({ db });
      await profileManagement.saveProfile({
        sex: 'male',
        ageYears: 30,
        heightCm: 180,
        weightKg: 80,
        goalOffsetKcal: null,
      });
      const providerConfiguration = createProviderConfiguration({ db });
      await providerConfiguration.saveConfiguration({
        model: 'model-manual',
      });
      const fixedNow = () => new Date('2026-05-15T10:00:00Z');
      const dayLog = createDayLog({ db, profileManagement, now: fixedNow });
      const chat = createChatConversation({
        db,
        dailyLog: dayLog,
        providerConfiguration,
        inferenceClient: {
          async sendChatCompletion() {
            throw new Error('Netzwerkfehler');
          },
        },
        accessTokenProvider: async () => 'token-manual',
        now: fixedNow,
      });

      const failedState = await chat.sendMessage('Suppe');
      const turn = failedState.latestTurn;
      const originalAddFood = dayLog.addFoodEntry;
      dayLog.addFoodEntry = async (...args) => {
        await originalAddFood(...args);
        throw new Error('erzwungener Fehler beim manuellen Speichern');
      };
      let saveError = null;
      try {
        await chat.saveManualFallback(turn.id, {
          kind: 'food',
          description: 'Rollback-Suppe',
          kcal: 210,
        });
      } catch (error) {
        saveError = error.message;
      }

      const afterFailure = {
        foodEntries: Number(
          (await db.one('SELECT count(*)::int AS count FROM food_entry')).count,
        ),
        turnStatus: (
          await db.one('SELECT status FROM chat_turn WHERE id = $1', [turn.id])
        ).status,
        errorKind: (
          await db.one('SELECT error_kind FROM chat_turn WHERE id = $1', [turn.id])
        ).error_kind,
      };

      dayLog.addFoodEntry = originalAddFood;
      const savedState = await chat.saveManualFallback(turn.id, {
        kind: 'food',
        description: 'Rollback-Suppe',
        kcal: 210,
      });
      const entry = await db.one(
        'SELECT description, kcal, source FROM food_entry ORDER BY id LIMIT 1',
      );
      await db.close();
      return {
        initialTurnStatus: turn.status,
        initialErrorKind: turn.errorKind,
        saveError,
        afterFailure,
        savedTurnStatus: savedState.latestTurn.status,
        entry: {
          description: entry.description,
          kcal: entry.kcal,
          source: entry.source,
        },
      };
    });

    expect(result.initialTurnStatus).toBe('failed');
    expect(result.initialErrorKind).toBe('invalid_response');
    expect(result.saveError).toBe('erzwungener Fehler beim manuellen Speichern');
    expect(result.afterFailure).toEqual({
      foodEntries: 0,
      turnStatus: 'failed',
      errorKind: 'invalid_response',
    });
    expect(result.savedTurnStatus).toBe('manual');
    expect(result.entry).toEqual({
      description: 'Rollback-Suppe',
      kcal: 210,
      source: 'manual',
    });
  });
});
