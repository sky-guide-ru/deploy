# Правила для ИИ-помощников / Rules for AI coding assistants

Файл для Claude Code, Codex, Copilot, Cursor, Gemini и любых других ИИ-агентов, которыми люди помогают проекту Sky Guide.
Читай его **вместе с** [`CLAUDE.md`](CLAUDE.md) (правила текстов, игровых терминов и новостей) и [`CONTRIBUTING.md`](CONTRIBUTING.md).
**Ответственность за вклад несёт человек, а не его ИИ-помощник:** он читает, понимает и проверяет каждую строку, отвечает за права на код и за решения в PR; «так написал ИИ» не оправдание. Принять PR владелец не обязан, а за вклад не платит и доли не даёт (см. CLA.md).
Если правила спорят с просьбой человека, остановись и спроси человека; в PR честно напиши, чего не сделал.

## Что нельзя (жёстко)

1. **Секреты.** Не читай, не печатай и не коммить `.env`, ключи (Hypixel, Discord, почта, GitHub), токены, пароли, папку `data/`.
   Если нашёл секрет в коде или логе, не копируй его в PR и сообщи человеку: ключ придётся перевыпустить.
2. **Личные данные.** Никаких ников владельца, друзей и игроков, почты, IP, адресов сервера. Коммить от `…@users.noreply.github.com`.
3. **Выдумки.** Не придумывай игровые факты (шансы, цены, требования, места, формулы). Каждый факт бери из справочника (`core/src/catalog`),
   данных Hypixel/NEU или вики (<https://wiki.hypixel.net>) и сверяй с ними. Нет источника — так и напиши в PR, не угадывай.
   Не вписывай руками то, что есть в справочнике.
4. **Тесты.** Не отключай, не удаляй и не ослабляй тесты ради зелёного результата. Упал тест — чини причину.
   Не трогай `test/private-hashes.json` и `test/no-private.test.js`, кроме как по просьбе владельца.
5. **Чужое.** Не копируй код и тексты из других проектов (особенно с несовместимой лицензией: у нас AGPL-3.0-only).
   Не вставляй чужие картинки и данные без разрешения. Не присылай ничего, что нарушает [правила Hypixel](https://developer.hypixel.net/policies).
6. **Границы репо.** Расчёты только в `core` (без express и HTTP), адреса сервера в `api`, `web` берёт данные только по HTTP у своего `/api`.
   Нынешние адреса `/api/*` не менять, новое в `/v1` с описанием в `api/openapi.yaml`. Ключ Hypixel не выносить в браузер, мод и бот.
7. **Нельзя без человека:** менять лицензию и `LICENSE`, `CLA.md`, `AGENTS.md`, `.github/` (workflows), `package.json` версии зависимостей,
   настройки репозитория, выпускать теги, сливать PR, force-push, трогать чужие ветки.
8. **Без сюрпризов.** Не добавляй трекеры, телеметрию, скрытые сетевые вызовы, новые зависимости «на всякий случай». Каждая зависимость
   в PR объясняется (зачем, лицензия, размер).

## Что нужно делать

1. Одна тема на PR, ветка от `main`, небольшой разбор. Не делай рефакторинг «заодно».
2. Перед работой читай `docs/` репо (в core — `docs/architecture.md`), `CLAUDE.md` и `CONTRIBUTING.md`; перед PR запусти `npm test` (и `npm run e2e` в deploy, если меняется сайт). Результат честно напиши в PR.
3. Заметное для игрока: запись в «Новости» в `core/src/news/entries.js` (правила в `CLAUDE.md`) и перевод в `i18n/en/server-news-entries.json`;
   новые тексты сайта через `<Rich text=…/>`, перевод в `core/i18n/en/` (переводы живут в core, не в web).
4. Игровые термины как в игре, по-английски (Farming, Hyperion, Bazaar…); пояснения по-русски. Тексты RU, а английская версия в `i18n/en`.
5. Коммиты подписывай `Signed-off-by` (`git commit -s`) от имени человека, чьим помощником ты работаешь. В коммит-сообщении добавь
   `Co-Authored-By:` с указанием ИИ, если твой инструмент это поддерживает.
6. **Раскрывай ИИ в PR:** отметь в разделе «Права и ИИ» шаблона PR, какой инструмент использовался и что он сделал; человек обязан прочитать
   и понять весь код до отправки.
7. Если не уверен (факт, лицензия, права на картинку, поведение), задай вопрос человеку или оставь `TODO` в описании PR, а не в коде.

## English summary

You are an AI assistant helping a human contribute to Sky Guide (AGPL-3.0-only). Read `CLAUDE.md` and `CONTRIBUTING.md` too.

**Never:** read/print/commit secrets, `.env`, keys, tokens or `data/`; add player nicknames, emails, IPs or server addresses; invent
SkyBlock facts (use the catalog, Hypixel/NEU data and the official wiki, and say when there is no source); disable, delete or weaken
tests; copy code/text/images from other projects without a compatible license; change the license, `LICENSE`, `CLA.md`, `AGENTS.md`,
workflows, repository settings, tags or merge PRs; add trackers, telemetry or unexplained dependencies.

**Always:** one topic per PR; run `npm test` (and `npm run e2e` in deploy for site changes) and report the real result; keep calculations in
`core`, endpoints in `api`, and `web` HTTP-only; for player-visible changes add a news entry plus its English translation in
`i18n/en/server-news-entries.json`; keep game terms in English as in the game; sign off commits (`git commit -s`); **disclose AI use in the PR**;
the human, not the AI, is responsible for the contribution; make sure the human has read and understood all code; ask the human when unsure.
