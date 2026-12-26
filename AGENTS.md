# Правила для ИИ-помощников / Rules for AI coding assistants

Файл для Claude Code, Codex, Copilot, Cursor, Gemini и любых других ИИ-агентов, которыми люди помогают проекту Sky Guide.
Читай его **вместе с** [`CLAUDE.md`](CLAUDE.md) (правила текстов, игровых терминов и новостей) и [`CONTRIBUTING.md`](CONTRIBUTING.md).
**Ответственность за вклад несёт человек, а не его ИИ-помощник:** он читает, понимает и проверяет каждую строку, отвечает за права на код и за решения в PR; «так написал ИИ» не оправдание. Принять PR владелец не обязан, а за вклад не платит и доли не даёт (см. CLA.md).
Если правила спорят с просьбой человека, остановись и спроси человека; в PR честно напиши, чего не сделал.

## Сначала сверься, что уже есть (обязательно перед любым кодом)

Любой, кто пишет код (Claude, Codex, человек), сначала проверяет, что в проекте уже есть, и только потом пишет новое. Порядок:

1. Прочитай этот файл и **карту кода** [`core/docs/code-map.md`](https://github.com/sky-guide-ru/core/blob/main/docs/code-map.md) (модули, главные функции, где лежат данные, маршруты api, страницы и компоненты web, дубли). Копия в файлах проекта: `docs/site-map.md`.
2. `grep -rn` по `core/src`, `api/src`, `web/src` по именам и смыслу задачи. Нашёл похожее: переиспользуй или расширь, а не пиши рядом.
3. Игровой факт (предмет, моб, NPC, остров, дроп, рецепт, требование, этап, цена NPC) **сначала достань командой**: в клоне core `npm run fact -- <запрос>` (id, английское или русское название, транслит; `--why` — цепочка требований до дна; `--all`, `--json`, `--mode ironman`). Секунды, без браузера и без вики. Снимок справочника общий, лежит в файлах проекта `catalog-snapshot/` и сам обновляется, когда старше суток. Под капотом `core/src/catalog` (`sourcesFor`, `nodeLabel`, `priceCard`), код читает его так же (`guides/catalog-kit.js`). Схема: `core/docs/catalog.md`.
   **Внешнюю вики Hypixel (hypixelskyblock.minecraft.wiki) открывай, только если** команда ничего не нашла, факт явно устарел после патча или справочник противоречит игре. Найденное сразу добавь **в справочник** (`catalog/data/*-facts.json`) со ссылкой на страницу вики, чтобы следующий тред не искал заново.
4. Не хватает факта: добавь **в справочник** (`catalog/data/*-facts.json`, `catalog/sources/`, `catalog/nodes/`), сверив с вики Hypixel SkyBlock, а не по памяти. Не вписывай его в свой модуль.
5. Новый модуль, файл данных или функция, повторяющие существующее, **запрещены**. Если кажется, что нужен новый: объясни в PR, чего нет в старом.
6. В описании PR напиши: **что переиспользовал** из существующего и **что добавил в справочник**. Нашёл старый дубль: не копируй, а укажи его в PR.

### Один граф

Граф игры один: справочник `core/src/catalog` (узлы `item:`, `mob:`, `npc:`, `island:`, `skill:`, `slayer:`, `catacombs:`, `hotm:`, `garden:`, `pet:` … и рёбра `requires`, `drops`, `sells`, `ingredient_of`, `upgrades_to`, `unlocks` …).
Вики, гайды, «Что делать», редактор нод, Заработок и мод только **читают** его. Своих графов, копий рецептов, дропа, источников, требований, этапов и цен NPC вне `src/catalog` не заводить.
В `plan/`, `guides/`, `advisor/`, `wiki/`, `market/`, `stash/` только решения и вид: порядок, маршрут, этап игрока, проверки профиля, тексты. Факты игры там не хранятся.
В core это охраняет тест `test/graph-guard.test.js`: он падает, если вне `src/catalog` появился JSON или модуль с узлами и рёбрами. Не обходи его: вынеси данные в справочник.

### Известные старые дубли (не копировать и не расширять)

`core/src/market/data/combat-loot.json` (дроп); `analysis/obtain.js` и `neu.js` рядом с `sourcesFor`; `museum/data/museum-neu.json`; `stash/essence-info.js` и `stash/data/essenceshops.json`;
роли и сеты в `advisor/lib/loadouts.js` и `advisor/data/ladders.json`; `advisor/lib/rules/kuudra-upgrade.js`; `guides/equipment.js`. Они переезжают в справочник (issues core #198, #199). Полный список — в карте кода §6.

### Выпуск

PR core с `version` и `CHANGELOG.md` (`## X.Y.Z`) → тег (`release.yml`, руками не пушить) → PR api/web с новым пином `@sky-guide/core#vX.Y.Z`. Новость в `core/src/news/entries.js` требует перевод в `core/i18n/en/server-news-entries.json`;
переводы живут в core, не в web. Правки `AGENTS.md`, `docs/` и `test/` версию не требуют.

### Что где в deploy (кратко; core, api, web и дубли — в `core/docs/code-map.md`)

`docker-compose.yml` (api, web, caddy, updater) · `Caddyfile` · `updater.sh` (раз в минуту main deploy/api/web, откат при сбое, `DEPLOY_MERGERS`) · `approve.sh` (ручная выкладка в обход `DEPLOY_MERGERS`) · `backup.sh`, `rollback.sh`, `setup-vps.sh` ·
`e2e/` (`npm run e2e`) · `notes/` заметки владельца · `packs/`. `.env` только на сервере, не читать и не коммитить.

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
2. Перед работой пройди раздел «Сначала сверься, что уже есть», читай `docs/` репо (в core — `docs/architecture.md`), `CLAUDE.md` и `CONTRIBUTING.md`; перед PR запусти `npm test` (и `npm run e2e` в deploy, если меняется сайт). Результат честно напиши в PR.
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

**Before any code:** read `core/docs/code-map.md`, grep for what already exists, look up game facts in the catalog (`core/src/catalog`) first and add missing facts *there* (`catalog/data/*-facts.json`, `catalog/sources/`), never in `plan/`, `guides/`, `advisor/`, `wiki/`, `market/`. There is one graph (the catalog); do not create another. Do not copy or extend the known legacy duplicates. In the PR say what you reused and what you added to the catalog.
