# PostgreSQL и размещение Flowbot

**2026-11-25: платформа остановлена и убрана с VPS по прямой просьбе основателя.** Web/worker/pgAdmin/backup и PostgreSQL 17 Flowbot inactive/masked, порты 3004/5050/5433 не слушают. Активные файлы приложения/venv/ключей/настроек удалены после проверенного backup; исходные файлы PostgreSQL и закрытые recovery-архивы сохранены. Прежние домены отвечают HTTP 410 через отдельную заглушку nginx. Deploy-only SSH-ключ отозван; шаг деплоя удалён из Actions. Соседние приложения и PG14 работают. [Проверки, расположение backup и условия восстановления](RETIREMENT.md). Описание размещения ниже — история, не инструкция запускать сервис.

Последний работавший release на 2026-10-25: `f874f60f61921c31773d51d92786dd48d39caeda`, D084 — фиолетовая/розовая hover-подсветка двух hero-карточек лендинга, [manual run 40186232090](https://github.com/Neumann96/killer-SB/actions/runs/40186232090) success. 280/280 PostgreSQL tests/25 файлов, types/build/bundle/nginx/package/deploy прошли. Public health exact SHA/postgres/worker=true; /landing, ?lang=en, /, /bots, /broadcasts и все их 11/11/12/11/11 JS/CSS — 200. HTTPS browser1280×720/442×764 подтвердил оба hover-акцента, обратное затухание, keyboard focus и отсутствие overflow/console ошибок; [отчёт](landing-card-hover-verification.json). Включены ранее размещённые D082/D083 (5000 без split, компактное меню, palettes route удалён). Local web/poller выключены; схема7/инфраструктура не менялись. Последующий docs-коммит не меняет установленный SHA приложения. На 2026-11-25 этот релиз снят с размещения.

Состояние 2026-10-22: данные перенесены локально и на VPS. Первый CI-deploy dd053a1 успешен (GitHub run 39803871942). HTTPS, web/worker, вход в pgAdmin и соединение с БД проверены. В браузере на временном QA-проекте прошли сохранение/reload/Ctrl+Z/Ctrl+Shift+Z; этот аккаунт/проект после проверки удалены, исходные данные сохранены. 55 тестов с PG проходят; SQLite — 54 pass / 1 PG-only skip; типы и сборка проходят.

## Данные и локальная работа

Основная БД — PostgreSQL 17. Драйвер `pg` 8.23.1, пул до 8 соединений на процесс, миграция `schema_migrations` под advisory lock. Составные изменения используют SERIALIZABLE с ограниченными повторами конфликтов; вложенные транзакции используют savepoint. История/аренды/аккаунты/задания — в PostgreSQL. SQLite сохранён для миграции и изолированных тестов. Названия `LocalRepository`/`LocalEngine` пока исторические.

На Windows создан отдельный кластер `%LOCALAPPDATA%/flowbot/postgres17`, порт **55433**, базы `flowbot` и `flowbot_test`. Установленная ранее служба PostgreSQL не менялась. Игнорируемый `.env.local` в корне содержит адреса/пароли. `pnpm dev` загружает его и запускает отдельный кластер при необходимости. Для новой Windows-машины с PostgreSQL 17: `node scripts/init-local-postgres.mjs`; скрипт откажется перезаписывать конфигурацию. На Linux подготовить PostgreSQL и `.env.local` по `.env.example`.

`FLOWBOT_HOME` содержит ключ `keys/local-v1.key`; без прежнего ключа восстановленная БД не расшифруется. Ключ не лежит в PostgreSQL или Git. Пароли аккаунтов scrypt, профили/токены/приватные payload AES-256-GCM. Права участников/владельца сохранены.

После копирования данных в прод локальные боты **выключены**. Не запускать локальную и серверную копию одного Telegram-бота одновременно. Для разработки подключать отдельного тестового бота.

## Перенос SQLite

1. Остановить исходный worker, убедиться, что второй процесс не опрашивает этих же ботов.
2. `node scripts/backup-local-sqlite.mjs work/cutover-backup` создаёт согласованный SQLite snapshot через online backup и сохраняет соответствующий ключ. Исходная БД не удаляется.
3. Подготовить **пустую** целевую PostgreSQL. `node --env-file=.env.local --import tsx scripts/migrate-sqlite.mts work/cutover-backup/flowbot.sqlite`.
4. Импорт — одна транзакция, явные столбцы, исходные ID/шифротекст/хеши; для каждой таблицы проверяются число строк и SHA-256 всех значений. Непустая целевая таблица вызывает отказ и rollback. Счётчик истории восстанавливается.
5. Перенести тот же `local-v1.key`, проверить чтение, права/сохранение/публикации и запустить только новый worker.

Это инструмент переноса небольшой начальной базы Flowbot, не потоковый импорт миллионов контактов из Salebot.

## VPS и доставка релиза

Авторизованный сервер Camp: отдельный пользователь `flowbot`, `/opt/flowbot/releases/<commit>`, `/opt/flowbot/current`, данные `/var/lib/flowbot`, конфигурация `/etc/flowbot/flowbot.env` (root-only). Node 22.19.0 в `/opt/node/bin/node`. Отдельный кластер **PostgreSQL 17.11 / flowbot / 5433**, доступ только loopback. Существующий PG14/5432 и соседние приложения сохранены. Ранее остановленный Umschool Camp не запускается.

Адрес приложения: **https://flowbot.5-129-195-206.sslip.io**. Панель: **https://flowbot-db.5-129-195-206.sslip.io**. Временные домены по IP; свой домен ещё не выбран. Сертификат Let’s Encrypt выпущен, продление через certbot. Nginx передаёт точный Host; API сравнивает Host/Origin с APP_URL, сессии Secure/HttpOnly/SameSite. Для SSE отключена буферизация, async polling не накладывается.

Службы `flowbot-web` (loopback:3004), `flowbot-worker`; запускаются от отдельного пользователя с ограничениями systemd. Память VPS около 1 ГБ, сборки происходят **в GitHub Actions**. Это личное размещение, не подтверждение заявленного большого масштаба.

**Правило основателя от 2026-10-23: копить обновления в коммитах и выкладывать пачкой по отдельной команде.** `.github/workflows/deploy.yml`: push в `main` запускает только PostgreSQL-тесты/typecheck/build/package. Шаг «Deploy and verify» имеет условие `github.event_name == 'workflow_dispatch'`; автоматически при push не выполняется. Устаревшие push-проверки отменяются новыми, ручные production-запуски сериализованы и друг друга не отменяют. Run 39975471120 подтвердил успешные проверки и skipped у deploy. Не вызывать workflow_dispatch без команды пользователя выложить накопленную пачку.

При разрешённом ручном запуске: проверки → standalone Next.js + bundled worker → tar → SSH → атомарное переключение current → перезапуск двух служб → healthcheck БД/worker. Неуспешный healthcheck возвращает прежний релиз; автоматического отката схемы БД нет. CI-проверки должны пройти до отправки релиза. Пачка с migration 4 размещена по явной команде основателя: workflow_dispatch run 39980676050, 6b6758d9ea06e8564de3b18ec9d5e7e0dc92a03f, 191 тест/16 файлов с PostgreSQL, типы/build/package/deploy успешны. Публичный health подтвердил точный SHA, postgres, готовность адаптера и worker=true; опубликованные CSS/JS нового меню и 18 px проверены. Новые push по-прежнему не публикуются автоматически.

GitHub Secrets: `DEPLOY_HOST`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`. Ключ отдельный, forced command `/usr/local/sbin/flowbot-deploy`, `restrict`; произвольного shell/scp доступа у него нет. Полный администраторский ключ не помещён в GitHub. Службы/nginx/root-скрипты обновляются администратором отдельно; CI доставляет только приложение. Шаблоны — `deploy/`.

Проверка состояния: `systemctl status flowbot-web flowbot-worker`; журналы `journalctl -u flowbot-web -u flowbot-worker`; публичный `/api/health` возвращает состояние и SHA, без секретов. Для БД только SSH-туннель или pgAdmin, порт PostgreSQL извне не открыт.

## Backup и ограничения

`flowbot-backup.timer`: ежедневно в 03:30 по времени VPS и перед каждым релизом. `/var/backups/flowbot` root-only, дамп custom + ключ + private env; локальное хранение 7 дней. Эти копии содержат секреты; не отдавать из nginx/Git. Внешняя копия на независимом хранилище **ещё не настроена**. **Проверено:** custom dump восстановлен через pg_restore в отдельную временную БД flowbot_restore_check, количества исходных аккаунтов/проектов/ботов/листов сверены; временная БД удалена. Одна копия дампа/ключа скачана на компьютер в игнорируемый work/deploy/verified-backup. Это разовая копия, не offsite-автоматизация.

Восстановление: остановить flowbot-web/worker; создать отдельную пустую БД; `pg_restore -p 5433 -d <new_database> --no-owner --no-privileges flowbot.dump` от нужного владельца/администратора; вернуть matching local-v1.key с владельцем flowbot и режимом 600, переключить DATABASE_URL, проверить данные и только затем запустить один worker. Пароли аккаунтов не менять. Не восстанавливать поверх работающей БД.

Нет Redis/BullMQ, очередей больших кампаний, горизонтального исполнения, восстановления пароля/верификации email. Много пользователей/большие воронки по публичной сети ещё не замерены. Текущий worker один, его остановка дожидается pollers и освобождает аренду. Неоднозначные отправки при аварии сохраняют `unknown`, без автоматического дублирования.

## Веб-pgAdmin

pgAdmin 9.18 + Gunicorn 26.2.0 установлен в отдельный Python 3.10 venv, один процесс/4 потока, служба flowbot-pgadmin, loopback:5050. Отдельный системный пользователь flowbot-pgadmin. Шаблон deploy/pgadmin-config.py копируется в venv site-packages/pgadmin4/config_local.py, воспроизводимые Python-версии — deploy/pgadmin-requirements.txt.

Логин администратора/случайный пароль сохранены в root-only /etc/flowbot/pgadmin-access.json и отдельном закрытом локальном файле вне Git. Соединение Flowbot PostgreSQL уже добавлено: 127.0.0.1:5433 / flowbot / flowbot, PassFile в домашнем каталоге pgAdmin (0600). Порт БД не открыт наружу. Не публиковать .pgpass или файл доступа. Внутренняя SQLite pgAdmin хранит только настройки самой панели; данные Flowbot в PostgreSQL.

Для тестов: `pnpm test` использует SQLite; `node --env-file=.env.local node_modules/vitest/vitest.mjs run` переводит серверные тесты в отдельные временные схемы тестовой PostgreSQL. Файловые проверки legacy SQLite остаются отдельными. Не указывать рабочую БД в `FLOWBOT_TEST_DATABASE_URL`.


## Медиа

Приватные объекты находятся в /var/lib/flowbot/data/media/objects, вне релизов; staging отдельно. PostgreSQL migration v2 выполняется при запуске адаптера под прежним advisory lock. Nginx и backup.sh обновлены для stream upload и snapshot media-objects, подробности — [MEDIA_UPLOADS.md](MEDIA_UPLOADS.md). Восстановить дамп + объекты + соответствующий ключ. При административном полном удалении личного проекта учитывать его media_assets/cache и зашифрованные файлы, сохраняя другие проекты.

Повторная доставка одного push в GitHub обнаружена при a3b8f55: один запуск успешен, второй встретил существующий релиз. /usr/local/sbin/flowbot-deploy теперь дочитывает архив и при совпадении current/SHA/health подтверждает уже установленную версию без перезапуска. Существующий неактивный/нездоровый релиз по-прежнему не перезаписывается. Root-helper установлен отдельно и проверен bash -n/повторным вызовом; изменение только helper/документации не требует повторной сборки приложения.
