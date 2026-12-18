export const migrations = [{
  id: "001_tek_core",
  sql: `
    CREATE SCHEMA IF NOT EXISTS tek;
    CREATE TABLE tek.sources (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      code text UNIQUE NOT NULL,
      label text NOT NULL,
      adapter text NOT NULL CHECK (adapter IN ('import','feed','telegram')),
      interval_minutes int NOT NULL CHECK (interval_minutes BETWEEN 5 AND 43200),
      enabled boolean NOT NULL DEFAULT false,
      next_run timestamptz NOT NULL DEFAULT now(),
      cursor text,
      failures int NOT NULL DEFAULT 0,
      channels text[] NOT NULL DEFAULT '{}'
    );
    CREATE UNIQUE INDEX tek_one_telegram ON tek.sources(adapter) WHERE adapter='telegram';
    CREATE TABLE tek.records (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      kind text NOT NULL CHECK (kind IN ('customers','carriers','loads','vehicles')),
      name text NOT NULL,
      data jsonb NOT NULL CHECK (jsonb_typeof(data)='object'),
      keys text[] NOT NULL DEFAULT '{}',
      state text NOT NULL DEFAULT 'review' CHECK (state IN ('review','current','archived')),
      verified_at timestamptz,
      verified_by text,
      favorite boolean NOT NULL DEFAULT false,
      conflict boolean NOT NULL DEFAULT false,
      revision int NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      checked_at timestamptz,
      confirmed_at timestamptz,
      expires_at timestamptz,
      CHECK (verified_at IS NULL OR kind='carriers')
    );
    CREATE INDEX tek_record_kind ON tek.records(kind,state,created_at DESC,id);
    CREATE INDEX tek_record_keys ON tek.records USING gin(keys);
    CREATE INDEX tek_vehicle_origin ON tek.records(lower(trim(data->>'from'))) WHERE kind='vehicles' AND state='current' AND NOT conflict;
    CREATE INDEX tek_record_expiry ON tek.records(expires_at) WHERE state<>'archived';
    CREATE TABLE tek.origins (
      record_id uuid NOT NULL REFERENCES tek.records ON DELETE CASCADE,
      source text NOT NULL,
      external_id text NOT NULL,
      url text,
      seen_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (record_id,source,external_id)
    );
    CREATE UNIQUE INDEX tek_origin_external ON tek.origins(source,external_id) WHERE external_id<>'';
    CREATE TABLE tek.history (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      record_id uuid NOT NULL REFERENCES tek.records ON DELETE CASCADE,
      actor text NOT NULL,
      note text NOT NULL,
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE tek.trips (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      customer uuid NOT NULL REFERENCES tek.records ON DELETE RESTRICT,
      carrier uuid REFERENCES tek.records ON DELETE RESTRICT,
      completed_on date NOT NULL,
      revenue numeric(14,2) NOT NULL CHECK (revenue>=0),
      carrier_cost numeric(14,2) NOT NULL CHECK (carrier_cost>=0),
      other_costs numeric(14,2) CHECK (other_costs>=0),
      note text NOT NULL DEFAULT '',
      revision int NOT NULL DEFAULT 1
    );
    CREATE INDEX tek_trip_date ON tek.trips(completed_on);
    CREATE TABLE tek.settings (
      id boolean PRIMARY KEY DEFAULT true CHECK (id),
      started date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Moscow')::date,
      markup numeric(6,2) NOT NULL DEFAULT 17.65 CHECK (markup BETWEEN 0 AND 9999),
      targets jsonb NOT NULL DEFAULT '{}'
    );
    INSERT INTO tek.settings DEFAULT VALUES;
    CREATE TABLE tek.imports (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      actor text NOT NULL,
      kind text NOT NULL,
      source text NOT NULL,
      state text NOT NULL DEFAULT 'preview' CHECK (state IN ('preview','applied','undone')),
      payload jsonb,
      summary jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE tek.import_items (
      import_id uuid NOT NULL REFERENCES tek.imports ON DELETE CASCADE,
      record_id uuid NOT NULL REFERENCES tek.records ON DELETE CASCADE,
      revision int NOT NULL,
      PRIMARY KEY (import_id,record_id)
    );
    CREATE TABLE tek.jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      source_id uuid NOT NULL REFERENCES tek.sources,
      state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','error','stopped')),
      available_at timestamptz NOT NULL DEFAULT now(),
      started_at timestamptz,
      finished_at timestamptz,
      lease uuid,
      attempts int NOT NULL DEFAULT 0,
      processed int NOT NULL DEFAULT 0,
      inserted int NOT NULL DEFAULT 0,
      duplicates int NOT NULL DEFAULT 0,
      errors int NOT NULL DEFAULT 0,
      message text
    );
    CREATE UNIQUE INDEX tek_job_active ON tek.jobs(source_id) WHERE state IN ('queued','running');
    CREATE TABLE tek.events (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      actor text NOT NULL,
      action text NOT NULL,
      detail text NOT NULL DEFAULT '',
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE tek.matches (
      load uuid NOT NULL REFERENCES tek.records ON DELETE CASCADE,
      vehicle uuid NOT NULL REFERENCES tek.records ON DELETE CASCADE,
      score int NOT NULL,
      profit numeric(14,2),
      found_at timestamptz NOT NULL DEFAULT now(),
      seen boolean NOT NULL DEFAULT false,
      PRIMARY KEY (load,vehicle)
    );
    INSERT INTO tek.sources(code,label,adapter,interval_minutes) VALUES
      ('telegram','Telegram · каналы бота','telegram',10),
      ('ati_loads','ATI.SU · грузы','feed',15), ('ati_trucks','ATI.SU · транспорт','feed',15),
      ('avito','Авито','feed',60), ('eis','ЕИС · закупки','feed',180),
      ('b2b','B2B-Center','feed',180), ('gis','2ГИС','feed',1440),
      ('yandex','Яндекс Карты','feed',1440), ('rusprofile','Rusprofile','feed',1440),
      ('compass','Контур.Компас','feed',1440), ('fns','ФНС · открытые данные','feed',10080),
      ('forwarders','Реестр экспедиторов','feed',10080), ('catalog','Отраслевые каталоги и сайты','feed',1440),
      ('manual','Ручной ввод и файлы','import',1440);
  `,
}, {
  id: "002_tek_source_autostart",
  sql: `
    ALTER TABLE tek.sources ADD COLUMN auto_start boolean NOT NULL DEFAULT true;
    UPDATE tek.sources s SET auto_start=false WHERE s.enabled OR s.failures>0 OR s.adapter='import' OR EXISTS (
      SELECT 1 FROM tek.events e WHERE e.detail=s.code AND e.action IN
        ('Расписание включено','Расписание приостановлено','Источник остановлен','Запуск запланирован','Повтор запланирован')
    );
  `,
}, {
  id: "003_tek_osm_moscow_snapshot",
  sql: `
    ALTER TABLE tek.sources DROP CONSTRAINT sources_adapter_check;
    ALTER TABLE tek.sources ADD CONSTRAINT sources_adapter_check
      CHECK (adapter IN ('import','feed','telegram','snapshot'));
    INSERT INTO tek.sources(code,label,adapter,interval_minutes)
      VALUES ('osm_moscow','OpenStreetMap · Москва и область','snapshot',5)
      ON CONFLICT(code) DO NOTHING;
  `,
}];
