#!/bin/sh
# Ручная выкладка в обход проверки DEPLOY_MERGERS (аварийный путь владельца).
#   sh approve.sh            — что ждёт: для deploy, api, web — стоит на сервере / есть в main / почему не ставится
#   sh approve.sh api        — выложить main этого репо (api, web или deploy) прямо сейчас, с пересборкой
#   sh approve.sh api 1a2b3c — выложить main до этого коммита (не дальше)
# Пересборка та же, что у updater (updater.sh: apply). При сбое откат на прошлый коммит — тоже как у updater.
set -u
cd "${APP_DIR:-/opt/sky-guide}" || exit 1

dir_of() { case $1 in deploy) echo . ;; api) echo src/api ;; web) echo src/web ;; *) return 1 ;; esac; }

if [ $# -eq 0 ]; then
  for r in deploy api web; do
    d=$(dir_of "$r")
    [ -d "$d/.git" ] || { echo "$r: нет клона в $d"; continue; }
    git -C "$d" fetch --quiet origin main 2>/dev/null || echo "$r: GitHub не ответил, показываю что было"
    h=$(git -C "$d" rev-parse --short HEAD); m=$(git -C "$d" rev-parse --short origin/main 2>/dev/null)
    if [ "$h" = "$m" ]; then echo "$r: выложено всё ($h)"; continue; fi
    echo "$r: на сервере $h, в main $m — ждут:"
    git -C "$d" log --first-parent --format='  %h %s' HEAD..origin/main
  done
  echo
  echo "Почему не ставится — в журнале: docker compose logs --tail 30 updater | grep 'не ставлю'"
  echo "Выложить: sh approve.sh <deploy|api|web> [коммит]"
  exit 0
fi

name=$1
d=$(dir_of "$name") || { echo "Репо: deploy, api или web"; exit 1; }
git -C "$d" fetch --quiet origin main || { echo "GitHub не ответил"; exit 1; }
to=$(git -C "$d" rev-parse --verify --quiet "${2:-origin/main}^{commit}") || { echo "Нет такого коммита: $2"; exit 1; }
git -C "$d" merge-base --is-ancestor "$to" origin/main || { echo "$(echo "$to" | cut -c1-7) не из main — не ставлю"; exit 1; }
head=$(git -C "$d" rev-parse HEAD)
[ "$head" = "$to" ] && { echo "$name: уже стоит"; exit 0; }
git -C "$d" merge-base --is-ancestor "$head" "$to" || { echo "$name: на сервере новее или своя ветка — разберись руками"; exit 1; }

echo "$name: ставлю $(echo "$to" | cut -c1-7)"
git -C "$d" merge --ff-only --quiet "$to" || exit 1
case $name in
  api) ok() { docker compose build api && docker compose up -d api; } ;;
  web) ok() { docker compose build web && docker compose up -d web; } ;;
  deploy) ok() { docker compose up -d --build --remove-orphans api web caddy notes && docker compose up -d --build updater; } ;;
esac
if ok; then
  # updater помнит пропущенный main (в своём /tmp) и до нового коммита его не проверяет — забываем, чтобы он проверил остаток
  docker compose exec -T updater rm -f "/tmp/sky-updater/skip-$name" >/dev/null 2>&1
  echo "$name: готово. Проверь сайт; журнал updater: docker compose logs --tail 20 updater"
else
  echo "$name: не собралось — возвращаю $(echo "$head" | cut -c1-7)"
  git -C "$d" reset --keep "$head" && ok
  exit 1
fi
