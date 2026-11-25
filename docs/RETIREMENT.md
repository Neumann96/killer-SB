# Остановка Flowbot — 2026-11-25

Основатель прямо поручил отправить оставшиеся изменения в GitHub и убрать платформу с сервера: «останавливаем её». Разработка и размещение остановлены; новое продолжение требует нового поручения. Последний работавший релиз — `f874f60f61921c31773d51d92786dd48d39caeda`.

## Выполнено на VPS

- `flowbot-web`, `flowbot-worker`, `flowbot-pgadmin`, `flowbot-backup.service`, `flowbot-backup.timer` и `postgresql@17-flowbot` остановлены и masked. У процессов MainPID=0; порты 3004, 5050, 5433 не слушают. Конфигурация запуска отдельного PG17 — `disabled`.
- После проверенного backup удалены активные каталоги `/opt/flowbot`, `/opt/flowbot-pgadmin-venv`, `/var/lib/flowbot`, `/var/lib/flowbot-pgadmin`, `/etc/flowbot`. Последний собранный релиз, приватные данные и конфигурация сохранены в recovery-архиве. Старые сборки восстанавливаются из Git при необходимости.
- Сняты активные `/usr/local/sbin/flowbot-deploy` и `flowbot-backup`, отозвана единственная строка deploy-only SSH-ключа Flowbot. Административный доступ сохранён и проверен новым подключением. Шаг деплоя удалён из GitHub Actions: push и ручной workflow запускают только проверки/сборку. Неиспользуемые repository secrets `DEPLOY_SSH_KEY`, `DEPLOY_HOST`, `DEPLOY_KNOWN_HOSTS` удалены; повторный список secrets пуст.
- Прежний nginx proxy заменён `/etc/nginx/sites-available/flowbot-retired`. Оба точных имени хоста, `flowbot.5-129-195-206.sslip.io` и `flowbot-db.5-129-195-206.sslip.io`, возвращают HTTP **410** по HTTP/HTTPS. Это небольшая заглушка общего nginx; приложений за ней нет. Сертификат и ACME location оставлены для корректного HTTPS этих адресов.
- Исходные файлы PostgreSQL 17 `/var/lib/postgresql/17/flowbot`, его конфигурация и прежние root-only backups сохранены выключенными. Они не удалены и не опубликованы.
- `nginx -t` и reload прошли; пять других vhost-конфигураций имеют прежние SHA-256. При сравнении списка работающих служб остановлены только web/worker/pgAdmin/PG17 Flowbot. PG14/main остаётся online; соседние процессы на 3002/3003/3100 сохранены. Свободное место выросло примерно с 4,3 до 6,6 GiB.

## Резервная копия

Создана после остановки web/worker/pgAdmin, до удаления активных файлов. Custom PostgreSQL dump — **981090 байт**, `pg_restore --list` выполнен успешно. Recovery-архив содержит dump, последний собранный релиз, runtime-данные/медиа, matching encryption key, private env, pgAdmin state и конфигурацию служб/nginx/helpers. Размер **16662930 байт**, **2109** записей; структура архива и наличие dump/ключа/env/release проверены. Контрольная сумма совпала после скачивания:

```text
SHA256 65daeb8e52e76ac6a8d5d8426f058e58a12939b9ba9a656c08195fec5f5c367b
```

Копии:

- VPS, root-only: `/var/backups/flowbot-retired/20261125T102303Z/flowbot-recovery.tar.gz`. В том же каталоге сохранены отдельный dump, описи, прежние unit-файлы/nginx и снятые helpers.
- Компьютер основателя, вне Git: `%LOCALAPPDATA%/flowbot/retirement/20261125T102303Z/flowbot-recovery.tar.gz`. Абсолютный путь на текущей машине: `C:/Users/karac/AppData/Local/flowbot/retirement/20261125T102303Z/flowbot-recovery.tar.gz`. Доступ к каталогу и архиву — только основной пользователь и SYSTEM, наследование ACL отключено.

Архив содержит секреты и приватные данные; в репозиторий включены только это описание и контрольная сумма. Полное восстановление после этой остановки не выполнялось; проверены читаемость custom dump, tar/gzip и совпадение байтов локальной и серверной копий. Прежний restore smoke описан в [DEPLOYMENT.md](DEPLOYMENT.md).

## Если основатель поручит восстановление

Сначала проверить SHA-256 архива и актуальное состояние сервера. Восстанавливать в отдельный закрытый каталог и отдельную БД; не извлекать архив поверх работающих соседних приложений. Использовать matching encryption key и private env; прежний PG17 data directory также сохранён. Проверить данные до включения web и единственного Telegram-worker. Для pgAdmin при необходимости заново создать venv по сохранённым требованиям и вернуть его конфигурацию/state.

Unit-файлы и helpers сохранены, но masked и отозванный deploy-key намеренно не восстанавливаются автоматически. Возврат публичного nginx proxy, автозапуска и механизма деплоя — отдельные действия только в рамках нового поручения на возобновление.

## Проверки публичного доступа

2026-11-25 после удаления, с компьютера основателя: HTTP/HTTPS `/` обоих бывших хостов, HTTPS `/landing` и `/api/health` Flowbot — **6/6 HTTP 410**. Дополнительно с VPS проверены HTTP/HTTPS обоих хостов с явным разрешением на loopback — **4/4 HTTP 410**. Telegram-запросы для QA не выполнялись, локальные web/poller не запускались.

## Сохранение в GitHub

Основная пачка `4cf8dddf2bedc03bca95f176cb741f676a6ab74b` отправлена в `main`; удалённый SHA и чистый worktree подтверждены. Включены оставшийся публичный PNG, документы остановки и workflow без deploy. [Проверка GitHub Actions 45595602045](https://github.com/Neumann96/killer-SB/actions/runs/45595602045) — **success**: **280/280 PostgreSQL tests, 25 файлов**, typecheck, nginx validation, production build, bundle и package прошли. Итоговый docs-коммит фиксирует эти результаты с `[skip ci]`; приложение и workflow после успешной проверки не менялись.
