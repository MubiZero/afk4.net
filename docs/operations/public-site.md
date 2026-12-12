# Публичный сайт afk4.net

Последнее обновление 2026-10-29.

Лендинг AFK4.NET для владельцев клубов. Заодно на нём лежит то, что
[SignPath Foundation](https://signpath.org/terms) требует от проекта, чтобы бесплатно подписывать установщик
(Authenticode): описание возможностей, страница загрузки, «Code signing policy» с дословной строкой SignPath и ролями
команды, политика конфиденциальности, перечень изменений в Windows и инструкция по удалению.

## Где что

- **Исходник**: `site/`:
  - `content/ru.json`, `tg.json`, `en.json`, тексты на трёх языках одной структурой, `links.json`, ссылки и контакты;
  - `main.go` и `templates/*.gohtml`: генератор на Go (`html/template`, `embed`), без зависимостей;
  - `static/`: `styles.css`, `app.js`, `lite.js`; токены и логотип берутся при сборке из `packages/tokens` и `brand/`;
  - `static/img/`: настоящие снимки демо-Панели и экрана игрока с обрезанной полосой «Демо».
- **Сборка**: `cd site && go run .` → `site/dist/`. Адреса:
  - русский: `/`;
  - таджикский: `/tg/`;
  - английский: `/en/`.

  Страницы: `index.html`, `download.html`, `code-signing.html`, `privacy.html`. Локальный просмотр:
  `cd site && go run . && python3 -m http.server 4180 --bind 127.0.0.1 --directory dist`.
- **Форма связи**: на главной, пишет в Telegram владельцу через API:
  - Ручка `POST /api/public/contact` в `AFK4.Platform.Api` (`Endpoints/ContactEndpoints.cs`): без входа, не больше 5 заявок за 10 минут с адреса,
    ловушка для ботов, CORS только `afk4.net` и `www.afk4.net`, текст в Telegram экранируется.
  - Окружение API (Coolify): `Telegram__BotToken` (бот `@AFK4netbot`, уже есть) и `Contact__TelegramChatId`: id чата владельца
    (узнать: написать боту любое сообщение и открыть `https://api.telegram.org/bot<токен>/getUpdates`, поле `chat.id`).
    Без них ручка отвечает 503, а форма на сайте показывает ошибку и контакты рядом.
  - Порядок выкладки: сначала API с ручкой, потом сайт. Адрес ручки: `contactEndpoint` в `site/content/links.json`;
    пустой адрес прячет форму и раздел «Форма связи» в политике конфиденциальности.
- **Выкладка**: `.github/workflows/public-site.yml`: на каждую правку `site/**` в `main` собирает и выкладывает на
  Cloudflare Pages, проект `afk4-site`.
  - Секрет `CLOUDFLARE_PAGES_API_TOKEN`: узкий токен «Pages: изменение» этого аккаунта.
  - Переменная `CLOUDFLARE_ACCOUNT_ID`.
  - GitHub Pages этого репозитория занят демо-Панелью (`demo.afk4.net`), а второго сайта из одного репозитория Pages
    не даёт.
- **Домены:** `afk4.net` и `www.afk4.net`: свои домены проекта Pages.
- **Без сторонних ресурсов:**
  - шрифт системный (Segoe UI на Windows, Roboto на Android; оба знают таджикские буквы);
  - нет cookie, счётчиков и внешних скриптов;
  - CSP в `_headers` разрешает только свой домен. Политика конфиденциальности это и обещает.

## Правила текста

- Только то, что программа уже умеет. Новая возможность попадает на сайт вместе с PR, который её вводит.
- Перечень «Что установка меняет в Windows» обязан совпадать с кодом агента и мастера. SignPath запрещает менять
  систему без предупреждения. Добавили правило брандмауэра, запись в реестр или файл: допишите сюда и в уборку
  при удалении: `UninstallCleanup` агента (`--uninstall-cleanup`) или снятие киоска мастером (`--remove-kiosk`);
  обе зовёт установщик агента (`installers/agent/Package.wxs`) при удалении, но не при обновлении.
- Строку «Free code signing provided by SignPath.io, certificate by SignPath Foundation.» не переводить: SignPath
  требует её дословно.

## Что ещё нужно для подписи

1. **Свежий выпуск на GitHub.** SignPath подписывает только уже выпущенное (сейчас на GitHub есть прежний выпуск `v0.2.0`, кнопка «Скачать» ведёт на `releases/latest`).
2. **Заявка в SignPath Foundation**: от владельца, с его учётной записью и двухфакторной проверкой (см. также статус в `docs/roadmap/pilot-plan-2026-10.md` §0).
