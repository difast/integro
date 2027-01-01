/**
 * Миграции схемы базы данных (PostgreSQL 13+).
 *
 * Применяются автоматически при первом обращении к базе (см. src/lib/db/index.ts)
 * и при запуске сервера (src/instrumentation.ts). Каждая миграция выполняется один
 * раз и записывается в таблицу schema_migrations.
 *
 * Правило: опубликованные миграции не меняются — изменения схемы добавляются
 * новой записью в конец списка.
 */
export type Migration = { id: string; sql: string };

// Also reapplied after loading older backup data into the current schema.
export const retireAppraisalDataSql = `
      -- Keep the old plan rows and their foreign key for accounting history.
      UPDATE sales_directions SET title = 'Архивное направление', service_slugs = '{}' WHERE id = 'ocenka';
      UPDATE sales_directions SET title = 'Экспертные исследования'
        WHERE id = 'sud_zaklyuchenie' AND title = 'Судебное заключение';

      UPDATE requests SET service = 'other', service_title = 'Другое',
        direction_id = CASE WHEN direction_id = 'ocenka' THEN NULL ELSE direction_id END
      WHERE service ~* '^ocenka(-|$)' OR lower(btrim(service_title)) IN ('оценка', 'оценочная деятельность');
      UPDATE requests SET direction_id = NULL WHERE direction_id = 'ocenka';
`;

export const migrations: Migration[] = [
  {
    id: "001_requests_and_admin",
    sql: `
      CREATE TABLE requests (
        id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        created_at      timestamptz NOT NULL DEFAULT now(),
        updated_at      timestamptz NOT NULL DEFAULT now(),
        name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
        phone           text NOT NULL DEFAULT '' CHECK (char_length(phone) <= 30),
        phone_digits    text NOT NULL DEFAULT '' CHECK (char_length(phone_digits) <= 15),
        email           text NOT NULL DEFAULT '' CHECK (char_length(email) <= 120),
        service         text NOT NULL DEFAULT '' CHECK (char_length(service) <= 64),
        service_title   text NOT NULL CHECK (char_length(service_title) <= 200),
        message         text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 3000),
        status          text NOT NULL DEFAULT 'new'
                        CHECK (status IN ('new', 'in_progress', 'waiting_client', 'done', 'rejected')),
        notes           text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 5000),
        source_page     text CHECK (char_length(source_page) <= 300),
        consent_revision text NOT NULL CHECK (char_length(consent_revision) <= 40),
        submission_key  uuid NOT NULL UNIQUE
      );
      CREATE INDEX requests_created_at_idx ON requests (created_at DESC, id DESC);
      CREATE INDEX requests_status_created_at_idx ON requests (status, created_at DESC);
      CREATE INDEX requests_phone_digits_idx ON requests (phone_digits);
      CREATE INDEX requests_email_lower_idx ON requests (lower(email));
      CREATE INDEX requests_name_lower_idx ON requests (lower(name));

      CREATE TABLE admin_sessions (
        token_hash  text PRIMARY KEY,
        created_at  timestamptz NOT NULL DEFAULT now(),
        expires_at  timestamptz NOT NULL
      );
      CREATE INDEX admin_sessions_expires_at_idx ON admin_sessions (expires_at);

      CREATE TABLE admin_login_attempts (
        id            bigserial PRIMARY KEY,
        client_hash   text NOT NULL,
        attempted_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX admin_login_attempts_client_idx ON admin_login_attempts (client_hash, attempted_at);
      CREATE INDEX admin_login_attempts_time_idx ON admin_login_attempts (attempted_at);
    `,
  },
  {
    id: "002_request_context",
    sql: `
      ALTER TABLE requests ADD COLUMN context text CHECK (char_length(context) <= 300);
    `,
  },
  {
    // Переходы по кнопкам мессенджеров. Без персональных данных: ни IP, ни cookie, ни User-Agent.
    id: "003_messenger_clicks",
    sql: `
      CREATE TABLE messenger_clicks (
        id          bigserial PRIMARY KEY,
        created_at  timestamptz NOT NULL DEFAULT now(),
        messenger   text NOT NULL CHECK (messenger IN ('whatsapp', 'telegram', 'max')),
        placement   text NOT NULL CHECK (placement IN ('header', 'mobile_menu', 'footer', 'contacts')),
        page_path   text NOT NULL CHECK (char_length(page_path) BETWEEN 1 AND 200)
      );
      CREATE INDEX messenger_clicks_created_at_idx ON messenger_clicks (created_at);
    `,
  },
  {
    // Чат-бот MAX: клиенты (диалог с ботом у каждого пользователя один, поэтому сведения о диалоге —
    // в той же записи), сообщения, внутренние заметки и журнал входящих событий для защиты от дублей.
    id: "004_max_bot",
    sql: `
      CREATE TABLE max_clients (
        id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        max_user_id            bigint NOT NULL UNIQUE,
        chat_id                bigint,
        first_name             text NOT NULL DEFAULT '' CHECK (char_length(first_name) <= 200),
        last_name              text NOT NULL DEFAULT '' CHECK (char_length(last_name) <= 200),
        username               text CHECK (char_length(username) <= 200),
        source                 text CHECK (char_length(source) <= 200),
        phone                  text NOT NULL DEFAULT '' CHECK (char_length(phone) <= 30),
        phone_digits           text NOT NULL DEFAULT '' CHECK (char_length(phone_digits) <= 15),
        status                 text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        mode                   text NOT NULL DEFAULT 'bot' CHECK (mode IN ('bot', 'operator')),
        needs_reply            boolean NOT NULL DEFAULT false,
        bot_blocked            boolean NOT NULL DEFAULT false,
        flow_state             jsonb NOT NULL DEFAULT '{}'::jsonb,
        consent_at             timestamptz,
        consent_revision       text CHECK (char_length(consent_revision) <= 40),
        first_seen_at          timestamptz NOT NULL DEFAULT now(),
        last_seen_at           timestamptz NOT NULL DEFAULT now(),
        last_message_at        timestamptz,
        last_message_preview   text CHECK (char_length(last_message_preview) <= 300),
        last_message_direction text CHECK (last_message_direction IN ('in', 'out')),
        updated_at             timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX max_clients_activity_idx ON max_clients (last_seen_at DESC, id DESC);
      CREATE INDEX max_clients_status_idx ON max_clients (status, needs_reply, last_seen_at DESC);
      CREATE INDEX max_clients_phone_digits_idx ON max_clients (phone_digits);

      CREATE TABLE max_events (
        id            bigserial PRIMARY KEY,
        event_key     text NOT NULL UNIQUE CHECK (char_length(event_key) <= 300),
        update_type   text NOT NULL CHECK (char_length(update_type) <= 64),
        max_user_id   bigint,
        event_time    timestamptz,
        received_at   timestamptz NOT NULL DEFAULT now(),
        payload       jsonb,
        status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'ignored', 'failed')),
        attempts      integer NOT NULL DEFAULT 0,
        claimed_at    timestamptz,
        error         text CHECK (char_length(error) <= 500),
        processed_at  timestamptz
      );
      CREATE INDEX max_events_queue_idx ON max_events (status, received_at) WHERE status IN ('pending', 'processing', 'failed');

      CREATE TABLE max_messages (
        id               bigserial PRIMARY KEY,
        client_id        uuid NOT NULL REFERENCES max_clients (id) ON DELETE CASCADE,
        direction        text NOT NULL CHECK (direction IN ('in', 'out')),
        author           text NOT NULL CHECK (author IN ('client', 'bot', 'operator')),
        kind             text NOT NULL CHECK (char_length(kind) <= 32),
        text             text NOT NULL DEFAULT '' CHECK (char_length(text) <= 4000),
        attachments      jsonb,
        external_mid     text UNIQUE CHECK (char_length(external_mid) <= 200),
        event_id         bigint REFERENCES max_events (id) ON DELETE SET NULL,
        idempotency_key  uuid UNIQUE,
        status           text NOT NULL CHECK (status IN ('received', 'pending', 'sending', 'sent', 'failed', 'unknown')),
        error            text CHECK (char_length(error) <= 500),
        attempts         integer NOT NULL DEFAULT 0,
        claimed_at       timestamptz,
        event_time       timestamptz NOT NULL DEFAULT now(),
        created_at       timestamptz NOT NULL DEFAULT now(),
        sent_at          timestamptz
      );
      CREATE INDEX max_messages_client_idx ON max_messages (client_id, id DESC);
      CREATE INDEX max_messages_outbox_idx ON max_messages (status, created_at) WHERE status IN ('pending', 'sending');

      CREATE TABLE max_notes (
        id          bigserial PRIMARY KEY,
        client_id   uuid NOT NULL REFERENCES max_clients (id) ON DELETE CASCADE,
        body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
        created_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX max_notes_client_idx ON max_notes (client_id, id DESC);

      -- Заявки из чат-бота хранятся в той же таблице, что и заявки с сайта.
      ALTER TABLE requests ADD COLUMN channel text NOT NULL DEFAULT 'site' CHECK (channel IN ('site', 'max'));
      ALTER TABLE requests ADD COLUMN max_client_id uuid REFERENCES max_clients (id) ON DELETE SET NULL;
      CREATE INDEX requests_max_client_idx ON requests (max_client_id) WHERE max_client_id IS NOT NULL;
    `,
  },
  {
    // Общая система обращений из мессенджеров: таблицы чат-бота MAX становятся общими для всех
    // каналов (MAX, Telegram). Данные сохраняются; у каждой записи — канал и внешний идентификатор.
    // Клиент однозначно определяется парой (канал, ID пользователя в канале); имя и username для
    // связи не используются. person_id — ручная связь карточек одного человека из разных каналов.
    id: "005_chat_channels",
    sql: `
      ALTER TABLE max_clients RENAME TO chat_clients;
      ALTER TABLE chat_clients ADD COLUMN channel text NOT NULL DEFAULT 'max' CHECK (channel IN ('max', 'telegram'));
      ALTER TABLE chat_clients ALTER COLUMN channel DROP DEFAULT;
      ALTER TABLE chat_clients RENAME COLUMN max_user_id TO external_user_id;
      ALTER TABLE chat_clients DROP CONSTRAINT max_clients_max_user_id_key;
      ALTER TABLE chat_clients ADD CONSTRAINT chat_clients_channel_user_key UNIQUE (channel, external_user_id);
      ALTER TABLE chat_clients ADD COLUMN person_id uuid;
      CREATE INDEX chat_clients_person_idx ON chat_clients (person_id) WHERE person_id IS NOT NULL;
      ALTER INDEX max_clients_activity_idx RENAME TO chat_clients_activity_idx;
      ALTER INDEX max_clients_status_idx RENAME TO chat_clients_status_idx;
      ALTER INDEX max_clients_phone_digits_idx RENAME TO chat_clients_phone_digits_idx;
      CREATE INDEX chat_clients_channel_idx ON chat_clients (channel, last_seen_at DESC);

      ALTER TABLE max_events RENAME TO chat_events;
      ALTER TABLE chat_events ADD COLUMN channel text NOT NULL DEFAULT 'max' CHECK (channel IN ('max', 'telegram'));
      ALTER TABLE chat_events ALTER COLUMN channel DROP DEFAULT;
      ALTER TABLE chat_events RENAME COLUMN max_user_id TO external_user_id;
      ALTER INDEX max_events_queue_idx RENAME TO chat_events_queue_idx;

      ALTER TABLE max_messages RENAME TO chat_messages;
      -- Внешние идентификаторы сообщения: ID сообщения в канале, чат и пользователь.
      ALTER TABLE chat_messages ADD COLUMN external_message_id text CHECK (char_length(external_message_id) <= 200);
      ALTER TABLE chat_messages ADD COLUMN external_chat_id bigint;
      ALTER TABLE chat_messages ADD COLUMN external_user_id bigint;
      UPDATE chat_messages SET external_message_id = external_mid WHERE external_mid IS NOT NULL;
      ALTER INDEX max_messages_client_idx RENAME TO chat_messages_client_idx;
      ALTER INDEX max_messages_outbox_idx RENAME TO chat_messages_outbox_idx;

      ALTER TABLE max_notes RENAME TO chat_notes;
      ALTER INDEX max_notes_client_idx RENAME TO chat_notes_client_idx;

      ALTER TABLE requests RENAME COLUMN max_client_id TO chat_client_id;
      ALTER INDEX requests_max_client_idx RENAME TO requests_chat_client_idx;
      ALTER TABLE requests DROP CONSTRAINT requests_channel_check;
      ALTER TABLE requests ADD CONSTRAINT requests_channel_check CHECK (channel IN ('site', 'max', 'telegram'));
    `,
  },
  {
    // Автоматические сообщения: напоминания о незавершённой заявке и опрос после закрытия диалога.
    // reminder_stage: 0 — не отправлялось, 1 — первое, 2 — второе (последнее); сбрасывается любым
    // сообщением клиента. survey_due_at — когда отправить опрос (ставится при закрытии диалога).
    id: "006_chat_followups",
    sql: `
      ALTER TABLE chat_clients ADD COLUMN reminder_stage smallint NOT NULL DEFAULT 0 CHECK (reminder_stage BETWEEN 0 AND 2);
      ALTER TABLE chat_clients ADD COLUMN last_reminder_at timestamptz;
      ALTER TABLE chat_clients ADD COLUMN survey_due_at timestamptz;
      ALTER TABLE chat_clients ADD COLUMN survey_sent_at timestamptz;
      CREATE INDEX chat_clients_reminder_idx ON chat_clients (last_seen_at) WHERE status = 'open' AND mode = 'bot' AND reminder_stage < 2;
      CREATE INDEX chat_clients_survey_idx ON chat_clients (survey_due_at) WHERE survey_due_at IS NOT NULL;
    `,
  },
  {
    // CRM: уведомления, мониторинг, резервные копии, воронка и выручка. Существующие данные не меняются:
    // новые поля заявок получают значения по умолчанию (этап «Заявка», оплата «нет»).
    id: "007_crm_operations",
    sql: `
      -- Настройки (уведомления, сроки хранения и т. п.). Секреты здесь не хранятся.
      CREATE TABLE app_settings (
        key         text PRIMARY KEY CHECK (char_length(key) <= 100),
        value       jsonb NOT NULL,
        updated_at  timestamptz NOT NULL DEFAULT now()
      );

      -- Уведомления: одна запись на событие (dedupe_key), доставка — отдельными строками по каналам.
      CREATE TABLE notifications (
        id          bigserial PRIMARY KEY,
        type        text NOT NULL CHECK (type IN ('message', 'request_site', 'request_bot', 'needs_reply', 'send_failed', 'processing_failed', 'backup_failed', 'system')),
        channel     text NOT NULL CHECK (char_length(channel) <= 20),
        title       text NOT NULL CHECK (char_length(title) <= 200),
        body        text NOT NULL DEFAULT '' CHECK (char_length(body) <= 500),
        link        text CHECK (char_length(link) <= 300),
        dedupe_key  text NOT NULL UNIQUE CHECK (char_length(dedupe_key) <= 200),
        created_at  timestamptz NOT NULL DEFAULT now(),
        read_at     timestamptz
      );
      CREATE INDEX notifications_created_idx ON notifications (created_at DESC, id DESC);
      CREATE INDEX notifications_unread_idx ON notifications (created_at DESC) WHERE read_at IS NULL;

      CREATE TABLE push_subscriptions (
        id               bigserial PRIMARY KEY,
        endpoint         text NOT NULL UNIQUE CHECK (char_length(endpoint) <= 1000),
        p256dh           text NOT NULL CHECK (char_length(p256dh) <= 200),
        auth             text NOT NULL CHECK (char_length(auth) <= 100),
        label            text NOT NULL DEFAULT '' CHECK (char_length(label) <= 100),
        created_at       timestamptz NOT NULL DEFAULT now(),
        last_success_at  timestamptz,
        failures         integer NOT NULL DEFAULT 0
      );

      -- Получатели служебных уведомлений в Telegram (привязаны одноразовым кодом из админки).
      CREATE TABLE notification_recipients (
        id            bigserial PRIMARY KEY,
        transport     text NOT NULL DEFAULT 'telegram' CHECK (transport IN ('telegram')),
        chat_id       bigint NOT NULL,
        display_name  text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 200),
        active        boolean NOT NULL DEFAULT true,
        created_at    timestamptz NOT NULL DEFAULT now(),
        UNIQUE (transport, chat_id)
      );

      CREATE TABLE admin_link_codes (
        code_hash   text PRIMARY KEY,
        expires_at  timestamptz NOT NULL,
        used_at     timestamptz
      );

      CREATE TABLE notification_deliveries (
        id               bigserial PRIMARY KEY,
        notification_id  bigint NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
        transport        text NOT NULL CHECK (transport IN ('push', 'telegram')),
        target_id        bigint NOT NULL,
        status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
        attempts         integer NOT NULL DEFAULT 0,
        next_attempt_at  timestamptz NOT NULL DEFAULT now(),
        claimed_at       timestamptz,
        error            text CHECK (char_length(error) <= 300),
        sent_at          timestamptz,
        UNIQUE (notification_id, transport, target_id)
      );
      CREATE INDEX notification_deliveries_queue_idx ON notification_deliveries (next_attempt_at) WHERE status IN ('pending', 'sending');

      -- Журнал операций интеграций: ошибки, повторы, дубликаты. Без токенов, заголовков и персональных данных.
      CREATE TABLE system_events (
        id          bigserial PRIMARY KEY,
        created_at  timestamptz NOT NULL DEFAULT now(),
        channel     text NOT NULL CHECK (char_length(channel) <= 20),
        operation   text NOT NULL CHECK (char_length(operation) <= 40),
        result      text NOT NULL CHECK (result IN ('ok', 'error', 'retry', 'duplicate', 'failed')),
        ref         text CHECK (char_length(ref) <= 200),
        message     text NOT NULL DEFAULT '' CHECK (char_length(message) <= 500)
      );
      CREATE INDEX system_events_created_idx ON system_events (created_at DESC, id DESC);
      CREATE INDEX system_events_filter_idx ON system_events (channel, result, created_at DESC);

      -- Последний успех и последняя ошибка по каждой операции каждого канала (для панели «Система»).
      CREATE TABLE integration_status (
        key            text PRIMARY KEY CHECK (char_length(key) <= 60),
        last_ok_at     timestamptz,
        last_error_at  timestamptz,
        last_error     text CHECK (char_length(last_error) <= 500),
        details        jsonb,
        updated_at     timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE backup_runs (
        id           bigserial PRIMARY KEY,
        started_at   timestamptz NOT NULL DEFAULT now(),
        finished_at  timestamptz,
        status       text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'failed')),
        trigger      text NOT NULL CHECK (trigger IN ('schedule', 'manual')),
        size_bytes   bigint,
        row_count    bigint,
        location     text CHECK (char_length(location) <= 300),
        error        text CHECK (char_length(error) <= 500)
      );
      CREATE INDEX backup_runs_started_idx ON backup_runs (started_at DESC);

      -- Повтор обработки событий с растущим интервалом.
      ALTER TABLE chat_events ADD COLUMN next_attempt_at timestamptz;

      -- Квалифицированный лид (отмечает оператор).
      ALTER TABLE chat_clients ADD COLUMN qualified_at timestamptz;

      -- Воронка, сделка, оплата, источник, ответственный.
      CREATE TABLE loss_reasons (
        id      serial PRIMARY KEY,
        title   text NOT NULL UNIQUE CHECK (char_length(title) BETWEEN 1 AND 100),
        active  boolean NOT NULL DEFAULT true,
        sort    integer NOT NULL DEFAULT 0
      );
      INSERT INTO loss_reasons (title, sort) VALUES
        ('Цена', 10), ('Клиент перестал отвечать', 20), ('Выбрал конкурента', 30),
        ('Услуга не подходит', 40), ('Не удалось связаться', 50), ('Другое', 100);

      ALTER TABLE requests DROP CONSTRAINT requests_channel_check;
      ALTER TABLE requests ADD CONSTRAINT requests_channel_check
        CHECK (channel IN ('site', 'max', 'telegram', 'whatsapp', 'avito', 'phone', 'email', 'other'));
      ALTER TABLE requests ADD COLUMN source_note text CHECK (char_length(source_note) <= 200);
      ALTER TABLE requests ADD COLUMN attribution jsonb;
      ALTER TABLE requests ADD COLUMN stage text NOT NULL DEFAULT 'request'
        CHECK (stage IN ('request', 'negotiation', 'priced', 'won', 'lost'));
      ALTER TABLE requests ADD COLUMN stage_changed_at timestamptz;
      ALTER TABLE requests ADD COLUMN loss_reason_id integer REFERENCES loss_reasons (id) ON DELETE SET NULL;
      ALTER TABLE requests ADD COLUMN loss_comment text CHECK (char_length(loss_comment) <= 500);
      ALTER TABLE requests ADD COLUMN assignee text CHECK (char_length(assignee) <= 100);
      ALTER TABLE requests ADD COLUMN deal_amount numeric(14, 2) CHECK (deal_amount >= 0);
      ALTER TABLE requests ADD COLUMN currency text NOT NULL DEFAULT 'RUB' CHECK (currency ~ '^[A-Z]{3}$');
      ALTER TABLE requests ADD COLUMN contract_date date;
      ALTER TABLE requests ADD COLUMN payment_status text NOT NULL DEFAULT 'none' CHECK (payment_status IN ('none', 'partial', 'paid'));
      ALTER TABLE requests ADD COLUMN paid_amount numeric(14, 2) CHECK (paid_amount >= 0);
      ALTER TABLE requests ADD COLUMN paid_at date;
      CREATE INDEX requests_stage_idx ON requests (stage, created_at DESC);
      CREATE INDEX requests_channel_created_idx ON requests (channel, created_at DESC);

      -- История изменений заявки: статус, этап, источник, ответственный, сумма, оплата.
      CREATE TABLE request_history (
        id          bigserial PRIMARY KEY,
        request_id  uuid NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
        field       text NOT NULL CHECK (char_length(field) <= 40),
        old_value   text CHECK (char_length(old_value) <= 300),
        new_value   text CHECK (char_length(new_value) <= 300),
        actor       text NOT NULL CHECK (actor IN ('admin', 'system', 'site', 'bot')),
        changed_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX request_history_request_idx ON request_history (request_id, changed_at);
      CREATE INDEX request_history_stage_idx ON request_history (field, new_value, request_id);
    `,
  },
  {
    // План продаж: направления (названия меняются в админке), плановые и ручные фактические показатели
    // по месяцу и направлению, направление заявки для автоматического подсчёта фактов.
    id: "008_sales_plan",
    sql: `
      CREATE TABLE sales_directions (
        id             text PRIMARY KEY CHECK (id ~ '^[a-z_]{1,30}$'),
        title          text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
        -- Услуги сайта и ботов (requests.service), которые относятся к направлению: новая заявка
        -- получает направление по услуге, выбранной клиентом. Старые заявки не классифицируются автоматически.
        service_slugs  text[] NOT NULL DEFAULT '{}',
        sort           integer NOT NULL DEFAULT 0
      );
      INSERT INTO sales_directions (id, title, service_slugs, sort) VALUES
        ('ocenka', 'Оценка', '{ocenka}', 10),
        ('sud_zaklyuchenie', 'Судебное заключение', '{ekspertnye-issledovaniya}', 20),
        ('sud_ekspertiza', 'Судебная экспертиза', '{sudebnaya-ekspertiza}', 30);

      ALTER TABLE requests ADD COLUMN direction_id text REFERENCES sales_directions (id) ON DELETE SET NULL;
      CREATE INDEX requests_direction_created_idx ON requests (direction_id, created_at);
      CREATE INDEX requests_direction_paid_idx ON requests (direction_id, paid_at) WHERE payment_status <> 'none';

      -- Одна запись на месяц и направление. Пустое значение (NULL) — «не заполнено», не ноль.
      -- Вычисляемые показатели (отклонения, средний чек, конверсия) не хранятся.
      CREATE TABLE sales_plans (
        id                   bigserial PRIMARY KEY,
        period               date NOT NULL CHECK (extract(day FROM period) = 1),
        direction_id         text NOT NULL REFERENCES sales_directions (id) ON DELETE CASCADE,
        revenue_plan         numeric(14, 2) CHECK (revenue_plan >= 0),
        sales_plan           integer CHECK (sales_plan >= 0),
        leads_plan           integer CHECK (leads_plan >= 0),
        revenue_fact         numeric(14, 2) CHECK (revenue_fact >= 0),
        sales_fact           integer CHECK (sales_fact >= 0),
        leads_fact           integer CHECK (leads_fact >= 0),
        revenue_fact_source  text NOT NULL DEFAULT 'auto' CHECK (revenue_fact_source IN ('auto', 'manual')),
        sales_fact_source    text NOT NULL DEFAULT 'auto' CHECK (sales_fact_source IN ('auto', 'manual')),
        leads_fact_source    text NOT NULL DEFAULT 'auto' CHECK (leads_fact_source IN ('auto', 'manual')),
        version              integer NOT NULL DEFAULT 1,
        created_at           timestamptz NOT NULL DEFAULT now(),
        updated_at           timestamptz NOT NULL DEFAULT now(),
        UNIQUE (period, direction_id)
      );
    `,
  },
  {
    // Онлайн-чат на сайте — третий канал общей системы обращений (рядом с MAX и Telegram).
    // Посетитель определяется только по случайному токену в cookie (в базе — SHA-256), без имени и телефона.
    // Прочтение: оператором (operator_read_at) и посетителем (visitor_read_at); набор ответа оператором —
    // operator_typing_until (показывается посетителю, пока не истёк).
    id: "009_web_chat",
    sql: `
      ALTER TABLE chat_clients DROP CONSTRAINT chat_clients_channel_check;
      ALTER TABLE chat_clients ADD CONSTRAINT chat_clients_channel_check CHECK (channel IN ('max', 'telegram', 'web'));
      ALTER TABLE chat_clients ADD COLUMN web_session_hash text UNIQUE CHECK (web_session_hash ~ '^[0-9a-f]{64}$');
      ALTER TABLE chat_clients ADD COLUMN web_session_expires_at timestamptz;
      ALTER TABLE chat_clients ADD COLUMN operator_read_at timestamptz;
      ALTER TABLE chat_clients ADD COLUMN visitor_read_at timestamptz;
      ALTER TABLE chat_clients ADD COLUMN visitor_active_at timestamptz;
      ALTER TABLE chat_clients ADD COLUMN operator_typing_until timestamptz;
      CREATE SEQUENCE web_chat_visitor_seq;

      -- Ответы, ставшие видимыми посетителю, выбираются по времени отправки (sent_at).
      CREATE INDEX chat_messages_client_sent_idx ON chat_messages (client_id, sent_at) WHERE direction = 'out';

      ALTER TABLE requests DROP CONSTRAINT requests_channel_check;
      ALTER TABLE requests ADD CONSTRAINT requests_channel_check
        CHECK (channel IN ('site', 'max', 'telegram', 'web', 'whatsapp', 'avito', 'phone', 'email', 'other'));
    `,
  },
  {
    // Файлы, приложенные к заявке с сайта (необязательно). Удаляются вместе с заявкой.
    // Ограничения размера дублируют проверку в src/lib/request-files.ts.
    id: "010_request_files",
    sql: `
      CREATE TABLE request_files (
        id          bigserial PRIMARY KEY,
        request_id  uuid NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
        file_name   text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 200),
        mime        text NOT NULL,
        size_bytes  integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
        sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
        data        bytea NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX request_files_request_idx ON request_files (request_id);
    `,
  },
  {
    // Маркетинг: короткие ссылки /go/<slug> для соцсетей и рекламы. Переход засчитывается (только ссылка
    // и время, без данных о посетителе) и ведёт на сайт с UTM-метками — по ним заявка связывается со ссылкой.
    id: "011_marketing_links",
    sql: `
      CREATE TABLE marketing_links (
        id            serial PRIMARY KEY,
        slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
        title         text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
        owner_label   text NOT NULL DEFAULT '' CHECK (char_length(owner_label) <= 100),
        target_path   text NOT NULL DEFAULT '/' CHECK (target_path ~ '^/[A-Za-z0-9_./-]*$' AND char_length(target_path) <= 200),
        utm_source    text NOT NULL CHECK (utm_source ~ '^[a-z0-9_.-]{1,40}$'),
        utm_medium    text NOT NULL DEFAULT 'social' CHECK (utm_medium ~ '^[a-z0-9_.-]{1,40}$'),
        utm_campaign  text NOT NULL DEFAULT '' CHECK (utm_campaign ~ '^[a-z0-9_.-]{0,40}$'),
        active        boolean NOT NULL DEFAULT true,
        created_at    timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE marketing_link_clicks (
        id          bigserial PRIMARY KEY,
        link_id     integer NOT NULL REFERENCES marketing_links (id) ON DELETE CASCADE,
        created_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX marketing_link_clicks_link_created_idx ON marketing_link_clicks (link_id, created_at);
      CREATE INDEX requests_attribution_utm_content_idx ON requests ((attribution->>'utm_content')) WHERE attribution IS NOT NULL;

      INSERT INTO marketing_links (slug, title, owner_label, utm_source, utm_medium, utm_campaign) VALUES
        ('threads-vera', 'Threads — Вера (HR)', 'Вера, HR', 'threads', 'social', 'threads'),
        ('threads', 'Threads — владелец', 'Владелец', 'threads', 'social', 'threads');
    `,
  },
  {
    // Сессии, выданные до появления логинов, останутся без аккаунта и больше не дают доступ.
    id: "012_admin_session_accounts",
    sql: `
      ALTER TABLE admin_sessions
        ADD COLUMN account text CHECK (account IN ('primary', 'manager'));
    `,
  },
  {
    id: "013_finance_expenses",
    sql: `
      CREATE TABLE finance_expenses (
        id          uuid PRIMARY KEY,
        paid_on     date NOT NULL,
        title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
        amount      numeric(14, 2) NOT NULL CHECK (amount > 0),
        version     integer NOT NULL DEFAULT 1 CHECK (version > 0)
      );
      CREATE INDEX finance_expenses_paid_on_idx ON finance_expenses (paid_on DESC, id DESC);
    `,
  },
  {
    id: "014_crm_contractors_and_weekly_reporting",
    sql: `
      CREATE TABLE contractors (
        id uuid PRIMARY KEY,
        name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
        specialty text NOT NULL DEFAULT '' CHECK (char_length(specialty) <= 200),
        city text NOT NULL DEFAULT '' CHECK (char_length(city) <= 160),
        organization text NOT NULL DEFAULT '' CHECK (char_length(organization) <= 160),
        phone text NOT NULL DEFAULT '' CHECK (char_length(phone) <= 40),
        email text NOT NULL DEFAULT '' CHECK (char_length(email) <= 120),
        messenger text NOT NULL DEFAULT '' CHECK (char_length(messenger) <= 200),
        qualifications text NOT NULL DEFAULT '' CHECK (char_length(qualifications) <= 2000),
        terms text NOT NULL DEFAULT '' CHECK (char_length(terms) <= 2000),
        notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 5000),
        archived boolean NOT NULL DEFAULT false,
        version integer NOT NULL DEFAULT 1 CHECK (version > 0),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX contractors_list_idx ON contractors (archived, lower(name), id);
      CREATE INDEX chat_clients_first_seen_idx ON chat_clients (first_seen_at);
      CREATE INDEX requests_contract_date_idx ON requests (contract_date) WHERE contract_date IS NOT NULL;
      CREATE INDEX requests_paid_date_idx ON requests (paid_at)
        WHERE payment_status <> 'none' AND paid_amount IS NOT NULL;
    `,
  },
  {
    id: "015_max_notifications_and_weekly_digest",
    sql: `
      ALTER TABLE notification_recipients DROP CONSTRAINT notification_recipients_transport_check;
      ALTER TABLE notification_recipients ADD CONSTRAINT notification_recipients_transport_check
        CHECK (transport IN ('telegram', 'max'));
      ALTER TABLE notification_recipients ADD COLUMN account text CHECK (account IN ('primary', 'manager'));

      -- До появления персональной привязки владельцем считаем единственный действующий личный чат Telegram.
      UPDATE notification_recipients SET account = 'primary'
       WHERE transport = 'telegram' AND active AND chat_id > 0
         AND (SELECT count(*) FROM notification_recipients WHERE transport = 'telegram' AND active) = 1;

      ALTER TABLE admin_link_codes ADD COLUMN transport text NOT NULL DEFAULT 'telegram' CHECK (transport IN ('telegram', 'max'));
      ALTER TABLE admin_link_codes ADD COLUMN account text NOT NULL DEFAULT 'primary' CHECK (account IN ('primary', 'manager'));

      ALTER TABLE notification_deliveries DROP CONSTRAINT notification_deliveries_transport_check;
      ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_transport_check
        CHECK (transport IN ('push', 'telegram', 'max'));

      ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
      ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
        CHECK (type IN ('message', 'request_site', 'request_bot', 'needs_reply', 'send_failed', 'processing_failed', 'backup_failed', 'system', 'weekly_report'));
      ALTER TABLE notifications ADD COLUMN external_body text CHECK (char_length(external_body) <= 3900);

      INSERT INTO app_settings (key, value) VALUES ('weekly_digest_start', to_jsonb(now()));
    `,
  },
  {
    id: "016_remove_request_files_and_allow_empty_description",
    sql: `
      DROP TABLE request_files;
      ALTER TABLE requests DROP CONSTRAINT requests_message_check;
      ALTER TABLE requests ADD CONSTRAINT requests_message_check CHECK (char_length(message) <= 3000);
    `,
  },
  {
    id: "017_sales_regulation",
    sql: `
      CREATE TABLE sales_deals (
        request_id uuid PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
        stage text NOT NULL CHECK (stage IN ('new','contact','qualification','documents','expert','proposal_ready','proposal_sent','negotiation','contract','payment','won','lost','deferred')),
        revision integer NOT NULL DEFAULT 1,
        details jsonb NOT NULL DEFAULT '{}',
        responsible text CHECK (responsible IN ('primary', 'manager')),
        next_at timestamptz,
        next_action text NOT NULL DEFAULT '',
        first_contact_at timestamptz,
        qualified_at timestamptz,
        coordinator text CHECK (coordinator IN ('primary', 'manager')),
        assigned_at timestamptz,
        accepted_at timestamptz,
        handoff_return text,
        no_contact boolean NOT NULL DEFAULT false,
        manager_loss boolean NOT NULL DEFAULT false,
        related_request uuid REFERENCES requests(id) ON DELETE SET NULL,
        relation text CHECK (relation IN ('duplicate','new_task')),
        won_at timestamptz
      );
      CREATE INDEX sales_deals_stage_idx ON sales_deals(stage, next_at);
      CREATE TABLE sales_tasks (
        request_id uuid NOT NULL REFERENCES sales_deals(request_id) ON DELETE CASCADE,
        key text NOT NULL,
        kind text NOT NULL,
        label text NOT NULL,
        due_at timestamptz NOT NULL,
        completed_at timestamptz,
        cancelled_at timestamptz,
        PRIMARY KEY (request_id, key)
      );
      CREATE INDEX sales_tasks_due_idx ON sales_tasks(due_at) WHERE cancelled_at IS NULL AND completed_at IS NULL;
      CREATE TABLE sales_proposals (
        request_id uuid NOT NULL REFERENCES sales_deals(request_id) ON DELETE CASCADE,
        version integer NOT NULL,
        template text NOT NULL,
        fields jsonb NOT NULL,
        body text NOT NULL,
        complete boolean NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        actor text NOT NULL,
        sent_at timestamptz,
        sent_channel text,
        PRIMARY KEY (request_id, version)
      );
      CREATE TABLE sales_events (
        id bigserial PRIMARY KEY,
        request_id uuid NOT NULL REFERENCES sales_deals(request_id) ON DELETE CASCADE,
        actor text NOT NULL,
        kind text NOT NULL,
        note text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX sales_events_request_idx ON sales_events(request_id, id DESC);
      CREATE TABLE sales_documents (
        id uuid PRIMARY KEY,
        request_id uuid NOT NULL REFERENCES sales_deals(request_id) ON DELETE CASCADE,
        name text NOT NULL,
        content bytea NOT NULL CHECK (octet_length(content) <= 5242880),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX sales_documents_request_idx ON sales_documents(request_id);
      CREATE TABLE sales_revenue (
        reference text PRIMARY KEY,
        recognized_on date NOT NULL,
        amount numeric(14, 2) NOT NULL CHECK (amount > 0),
        currency text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE sales_payments (
        request_id uuid NOT NULL REFERENCES sales_deals(request_id) ON DELETE CASCADE,
        reference text NOT NULL,
        paid_on date NOT NULL,
        amount numeric(14, 2) NOT NULL CHECK (amount > 0),
        currency text NOT NULL,
        actor text NOT NULL CHECK (actor IN ('primary','manager','system')),
        PRIMARY KEY (request_id, reference)
      );
      CREATE INDEX sales_payments_date_idx ON sales_payments(paid_on);
      CREATE TABLE sales_reconciliation (
        month date PRIMARY KEY,
        found integer NOT NULL CHECK (found >= 0),
        registered integer NOT NULL CHECK (registered BETWEEN 0 AND found),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    id: "018_tax_calendar",
    sql: `
      CREATE TABLE tax_obligations (
        id text PRIMARY KEY, code text NOT NULL, period text NOT NULL,
        source_due date NOT NULL, due_override date, kind text NOT NULL CHECK (kind IN ('payment','report','notice')),
        agency text NOT NULL, condition text NOT NULL, source_amount numeric(14,2),
        formula text, source_note text, title text,
        applicability text NOT NULL DEFAULT 'unknown' CHECK (applicability IN ('unknown','applies','excluded')),
        execution text NOT NULL DEFAULT 'unknown' CHECK (execution IN ('unknown','open','paid','filed')),
        deadline_source text, execution_evidence text, checked_on date, executed_on date,
        plan_amount numeric(14,2) CHECK (plan_amount >= 0), actual_amount numeric(14,2) CHECK (actual_amount >= 0),
        debt_amount numeric(14,2) CHECK (debt_amount > 0),
        inputs jsonb NOT NULL DEFAULT '{}', revision integer NOT NULL DEFAULT 1,
        updated_at timestamptz NOT NULL DEFAULT now(), actor text,
        CHECK (debt_amount IS NULL OR (kind='payment' AND applicability='applies' AND execution='open'
          AND execution_evidence IS NOT NULL AND checked_on IS NOT NULL))
      );
      CREATE INDEX tax_due_idx ON tax_obligations ((COALESCE(due_override, source_due)));
      CREATE TABLE tax_documents (
        id uuid PRIMARY KEY, obligation_id text NOT NULL REFERENCES tax_obligations(id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('report','receipt','order')),
        name text NOT NULL, content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880),
        actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX tax_documents_obligation_idx ON tax_documents (obligation_id);
      ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
      ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN
        ('message','request_site','request_bot','needs_reply','send_failed','processing_failed','backup_failed','system','weekly_report','tax_deadline'));
    `,
  },
  {
    id: "019_ad_campaigns",
    sql: `
      CREATE TABLE ad_campaigns (
        id uuid PRIMARY KEY, link_id integer NOT NULL UNIQUE REFERENCES marketing_links(id),
        platform text NOT NULL CHECK (platform IN ('avito','yandex_business','yandex_direct','social_post')),
        status text NOT NULL CHECK (status IN ('planned','active','paused','completed')),
        service text NOT NULL DEFAULT '', starts_on date NOT NULL, ends_on date,
        placement text NOT NULL DEFAULT '', publication_url text, published_on date,
        revision integer NOT NULL DEFAULT 1,
        CHECK (ends_on IS NULL OR ends_on >= starts_on)
      );
      CREATE TABLE ad_budgets (
        campaign_id uuid NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
        month date NOT NULL CHECK (extract(day FROM month) = 1),
        planned numeric(14,2) NOT NULL CHECK (planned >= 0),
        PRIMARY KEY (campaign_id, month)
      );
      CREATE TABLE ad_expenses (
        id uuid PRIMARY KEY, campaign_id uuid NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
        month date NOT NULL CHECK (extract(day FROM month) = 1),
        paid_on date NOT NULL, amount numeric(14,2) NOT NULL CHECK (amount >= 0),
        description text NOT NULL DEFAULT '', revision integer NOT NULL DEFAULT 1
      );
      CREATE INDEX ad_expenses_month_idx ON ad_expenses(month, campaign_id);
      CREATE INDEX ad_expenses_paid_idx ON ad_expenses(paid_on);
      CREATE TABLE ad_request_sources (
        request_id uuid PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
        campaign_id uuid REFERENCES ad_campaigns(id),
        contact_type text CHECK (contact_type IN ('call','message','other')),
        CHECK ((campaign_id IS NULL) = (contact_type IS NULL))
      );
      CREATE INDEX ad_request_sources_campaign_idx ON ad_request_sources(campaign_id);
    `,
  },
  {
    id: "020_avito_chat",
    sql: `
      ALTER TABLE chat_clients DROP CONSTRAINT chat_clients_channel_check;
      ALTER TABLE chat_clients ADD CONSTRAINT chat_clients_channel_check CHECK (channel IN ('max', 'telegram', 'web', 'avito'));
      ALTER TABLE chat_clients ALTER COLUMN external_user_id DROP NOT NULL;
      ALTER TABLE chat_clients
        ADD COLUMN avito_account_id text CHECK (char_length(avito_account_id) BETWEEN 1 AND 100),
        ADD COLUMN avito_thread_id text CHECK (char_length(avito_thread_id) BETWEEN 1 AND 200),
        ADD COLUMN avito_contact_id text CHECK (char_length(avito_contact_id) BETWEEN 1 AND 100),
        ADD COLUMN avito_listing_id text CHECK (char_length(avito_listing_id) BETWEEN 1 AND 100),
        ADD COLUMN avito_listing_title text CHECK (char_length(avito_listing_title) BETWEEN 1 AND 200),
        ADD CONSTRAINT chat_clients_platform_identity_check CHECK (
          (channel = 'avito' AND external_user_id IS NULL AND avito_account_id IS NOT NULL AND avito_thread_id IS NOT NULL)
          OR (channel <> 'avito' AND external_user_id IS NOT NULL AND avito_account_id IS NULL AND avito_thread_id IS NULL)
        );
      CREATE UNIQUE INDEX chat_clients_avito_thread_key ON chat_clients (avito_account_id, avito_thread_id) WHERE channel = 'avito';
    `,
  },
  {
    // Разовая очистка маркетинга. Все зависимые таблицы перечислены явно, без CASCADE.
    id: "021_reset_marketing",
    sql: `
      TRUNCATE TABLE ad_request_sources, ad_budgets, ad_expenses, ad_campaigns, marketing_link_clicks, marketing_links;
    `,
  },
  {
    id: "023_public_request_abuse_controls",
    sql: `
      ALTER TABLE requests ADD COLUMN review_reasons text[] DEFAULT '{}';
      ALTER TABLE requests ADD COLUMN review_completed_at timestamptz;
      CREATE INDEX requests_review_pending_idx ON requests (created_at DESC)
        WHERE cardinality(review_reasons) > 0 AND review_completed_at IS NULL;
      CREATE INDEX requests_recent_phone_idx ON requests (phone_digits, created_at DESC) WHERE phone_digits <> '';
      CREATE INDEX requests_recent_email_idx ON requests (lower(trim(email)), created_at DESC) WHERE email <> '';
      CREATE TABLE public_rate_limits (
        key text PRIMARY KEY, hits integer NOT NULL, expires_at timestamptz NOT NULL
      );
      CREATE INDEX public_rate_limits_expiry_idx ON public_rate_limits(expires_at);
      CREATE TABLE webchat_ai_leases (id uuid PRIMARY KEY, expires_at timestamptz NOT NULL);
    `,
  },
  {
    id: "024_admin_email_devices",
    sql: `
      ALTER TABLE admin_sessions ALTER COLUMN expires_at DROP NOT NULL;
      ALTER TABLE admin_sessions
        ADD COLUMN device_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
        ADD COLUMN device_label text,
        ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();
      CREATE INDEX admin_sessions_account_idx ON admin_sessions(account, last_seen_at DESC);
      CREATE TABLE admin_email_challenges (
        token_hash text PRIMARY KEY,
        account text NOT NULL CHECK (account IN ('primary','manager')),
        code_hash text NOT NULL,
        expires_at timestamptz NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
      );
      CREATE INDEX admin_email_challenges_expiry_idx ON admin_email_challenges(expires_at);
    `,
  },
  {
    // В резервных копиях до этой миграции у оплат нет вида. При чтении NULL считается «Без категории».
    id: "025_ad_expense_kind",
    sql: `
      ALTER TABLE ad_expenses ADD COLUMN kind text DEFAULT 'other'
        CHECK (kind IN ('other','avito_subscription','avito_listing'));
    `,
  },
  {
    id: "026_email_mailings",
    sql: `
      CREATE TABLE mailing_subscriptions (
        email text PRIMARY KEY,
        request_id uuid NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        consent_revision text NOT NULL,
        requested_at timestamptz NOT NULL DEFAULT now(),
        confirmation_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
        confirmation_started_at timestamptz,
        confirmed_at timestamptz,
        unsubscribe_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
        unsubscribed_at timestamptz
      );
      CREATE INDEX mailing_subscriptions_request_idx ON mailing_subscriptions(request_id);
      CREATE INDEX mailing_subscriptions_pending_idx ON mailing_subscriptions(requested_at) WHERE confirmation_started_at IS NULL AND confirmed_at IS NULL AND unsubscribed_at IS NULL;
      CREATE TABLE mailing_campaigns (
        id uuid PRIMARY KEY,
        subject text NOT NULL,
        body text NOT NULL,
        actor text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE mailing_recipients (
        campaign_id uuid NOT NULL REFERENCES mailing_campaigns(id) ON DELETE CASCADE,
        email text NOT NULL REFERENCES mailing_subscriptions(email) ON DELETE CASCADE,
        opt_in_token uuid NOT NULL,
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','skipped','unknown')),
        started_at timestamptz,
        PRIMARY KEY (campaign_id, email)
      );
      CREATE INDEX mailing_recipients_started_idx ON mailing_recipients(started_at) WHERE started_at IS NOT NULL;
      CREATE INDEX mailing_recipients_pending_idx ON mailing_recipients(campaign_id, email) WHERE status = 'pending';
    `,
  },
  {
    id: "027_request_email_unavailable",
    sql: `
      ALTER TABLE requests ADD COLUMN email_unavailable boolean;
    `,
  },
  {
    id: "028_request_no_answer",
    sql: `
      ALTER TABLE requests DROP CONSTRAINT requests_status_check, DROP CONSTRAINT requests_stage_check;
      ALTER TABLE requests ADD COLUMN stage_before_no_answer text;
      ALTER TABLE requests ADD CONSTRAINT requests_status_check
        CHECK (status IN ('new','in_progress','waiting_client','done','rejected','no_answer')),
        ADD CONSTRAINT requests_stage_check CHECK (stage IN ('request','negotiation','priced','won','lost','no_answer')),
        ADD CONSTRAINT requests_no_answer_check CHECK (
          (status='no_answer') = (stage='no_answer') AND
          (stage='no_answer') = (stage_before_no_answer IS NOT NULL) AND
          (stage_before_no_answer IS NULL OR stage_before_no_answer IN ('request','negotiation','priced'))
        );
    `,
  },
  {
    id: "029_retire_appraisal_direction",
    sql: retireAppraisalDataSql,
  },
  {
    id: "030_monthly_revenue_plan",
    sql: `
      CREATE TABLE monthly_revenue_plans (
        period date PRIMARY KEY CHECK (extract(day FROM period) = 1),
        amount numeric(14, 2) CHECK (amount >= 0),
        version integer NOT NULL DEFAULT 1 CHECK (version > 0)
      );
    `,
  },
];
