const CREATE_SCHEMA_MIGRATION_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migration (
  version INTEGER PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
`;

const MIGRATION_1_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    sex TEXT NOT NULL CHECK (sex IN ('male','female')),
    age_years INTEGER NOT NULL CHECK (age_years BETWEEN 1 AND 120),
    height_cm INTEGER NOT NULL CHECK (height_cm BETWEEN 50 AND 250),
    weight_kg REAL NOT NULL CHECK (weight_kg BETWEEN 20 AND 400),
    goal_offset_kcal INTEGER NULL CHECK (goal_offset_kcal BETWEEN -5000 AND 5000),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS inference_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    base_url TEXT NOT NULL CHECK (length(base_url) > 0),
    api_token TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS day (
    id BIGSERIAL PRIMARY KEY,
    day_date TEXT NOT NULL UNIQUE CHECK (day_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
    profile_id INTEGER NOT NULL REFERENCES profile(id) ON DELETE RESTRICT,
    snapshot_sex TEXT NOT NULL CHECK (snapshot_sex IN ('male','female')),
    snapshot_age_years INTEGER NOT NULL CHECK (snapshot_age_years BETWEEN 1 AND 120),
    snapshot_height_cm INTEGER NOT NULL CHECK (snapshot_height_cm BETWEEN 50 AND 250),
    snapshot_weight_kg REAL NOT NULL CHECK (snapshot_weight_kg BETWEEN 20 AND 400),
    resting_energy_kcal INTEGER NOT NULL CHECK (resting_energy_kcal >= 0),
    goal_offset_kcal INTEGER NULL CHECK (goal_offset_kcal BETWEEN -5000 AND 5000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS food_entry (
    id BIGSERIAL PRIMARY KEY,
    day_id BIGINT NOT NULL REFERENCES day(id) ON DELETE CASCADE,
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
    kcal INTEGER NOT NULL CHECK (kcal BETWEEN 0 AND 20000),
    source TEXT NOT NULL CHECK (source IN ('ai','manual')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  'CREATE INDEX IF NOT EXISTS food_entry_day_idx ON food_entry(day_id)',
  `
  CREATE TABLE IF NOT EXISTS movement_entry (
    id BIGSERIAL PRIMARY KEY,
    day_id BIGINT NOT NULL REFERENCES day(id) ON DELETE CASCADE,
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
    kcal INTEGER NOT NULL CHECK (kcal BETWEEN 0 AND 20000),
    source TEXT NOT NULL CHECK (source IN ('ai','manual')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  'CREATE INDEX IF NOT EXISTS movement_entry_day_idx ON movement_entry(day_id)',
  `
  CREATE TABLE IF NOT EXISTS chat_message (
    id BIGSERIAL PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('user','assistant')),
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 10000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS chat_turn (
    id BIGSERIAL PRIMARY KEY,
    user_message_id BIGINT NOT NULL UNIQUE REFERENCES chat_message(id) ON DELETE CASCADE,
    assistant_message_id BIGINT NULL UNIQUE REFERENCES chat_message(id) ON DELETE SET NULL,
    target_date TEXT NOT NULL CHECK (target_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
    status TEXT NOT NULL CHECK (status IN ('pending','answered','failed','manual','dismissed')),
    error_kind TEXT NULL CHECK (error_kind IN ('unconfigured','offline','network','timeout','http','invalid_response')),
    error_status INTEGER NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS food_proposal (
    id BIGSERIAL PRIMARY KEY,
    turn_id BIGINT NOT NULL UNIQUE REFERENCES chat_turn(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending','confirmed','discarded')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ NULL
  )
  `,
  `
  CREATE TABLE IF NOT EXISTS proposal_item (
    id BIGSERIAL PRIMARY KEY,
    proposal_id BIGINT NOT NULL REFERENCES food_proposal(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('food','movement')),
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
    kcal INTEGER NOT NULL CHECK (kcal BETWEEN 0 AND 20000),
    position INTEGER NOT NULL CHECK (position >= 0),
    UNIQUE (proposal_id, position)
  )
  `,
  `
  INSERT INTO inference_config (id, base_url, api_token, model)
  VALUES (1, 'https://router.huggingface.co/v1', '', '')
  ON CONFLICT (id) DO NOTHING
  `,
];

const MIGRATION_2_STATEMENTS = [
  'ALTER TABLE chat_turn ALTER COLUMN user_message_id DROP NOT NULL',
  'ALTER TABLE chat_turn DROP CONSTRAINT IF EXISTS chat_turn_user_message_id_fkey',
  `
  ALTER TABLE chat_turn
    ADD CONSTRAINT chat_turn_user_message_id_fkey
    FOREIGN KEY (user_message_id) REFERENCES chat_message(id) ON DELETE SET NULL
  `,
];

const MIGRATION_3_STATEMENTS = [
  `
  CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    calorie_recommendation_enabled BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
  `
  INSERT INTO app_settings (id, calorie_recommendation_enabled)
  VALUES (1, false)
  ON CONFLICT (id) DO NOTHING
  `,
  `
  CREATE TABLE IF NOT EXISTS calorie_recommendation (
    day_id BIGINT PRIMARY KEY REFERENCES day(id) ON DELETE CASCADE,
    meal_description TEXT NOT NULL CHECK (char_length(meal_description) BETWEEN 1 AND 200),
    meal_kcal INTEGER NOT NULL CHECK (meal_kcal BETWEEN 0 AND 20000),
    recommendation_text TEXT NOT NULL CHECK (char_length(recommendation_text) BETWEEN 1 AND 500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
  `,
];

export const SCHEMA_VERSION = 3;

export const MIGRATIONS = Object.freeze([
  Object.freeze({
    version: 1,
    statements: Object.freeze(MIGRATION_1_STATEMENTS),
  }),
  Object.freeze({
    version: 2,
    statements: Object.freeze(MIGRATION_2_STATEMENTS),
  }),
  Object.freeze({
    version: 3,
    statements: Object.freeze(MIGRATION_3_STATEMENTS),
  }),
]);

export async function runMigrations(database) {
  await database.query(CREATE_SCHEMA_MIGRATION_TABLE);
  const appliedRows = await database.many('SELECT version FROM schema_migration ORDER BY version');
  const appliedVersions = new Set(appliedRows.map((row) => Number(row.version)));

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }
    await database.transaction(async (tx) => {
      const existing = await tx.one('SELECT version FROM schema_migration WHERE version = $1', [
        migration.version,
      ]);
      if (existing) {
        return;
      }
      for (const statement of migration.statements) {
        await tx.query(statement);
      }
      await tx.query('INSERT INTO schema_migration (version) VALUES ($1)', [migration.version]);
    });
  }
}
