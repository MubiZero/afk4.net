#!/usr/bin/env bash
# Локальные ворота — те же, что в .github/workflows/pr-verification.yml, только на этой машине и
# сразу. Смысл в скорости обратной связи: дождаться GitHub — это пять-десять минут на правку,
# из которых половина уходит на очередь и установку инструментов, уже стоящих здесь.
#
# Чего этот прогон НЕ доказывает (и о чём честно пишет в конце):
#   • Windows-часть — Windows-программы, агент и их тесты собираются здесь, но не запускаются;
#     `Build And Test Windows` в CI остаётся единственной их проверкой.
#   • Версии инструментов здесь свои. CI прибит к bun 1.3.14 и flutter 3.47.8.
#
# Использование:
#   scripts/verify.sh              — только затронутые дорожки (как «Detect Relevant Changes»)
#   scripts/verify.sh --all        — все дорожки
#   scripts/verify.sh --fast       — без медленного хвоста (сборка Flutter web, сквозной сценарий)
#   scripts/verify.sh dotnet web   — только названные дорожки (dotnet | web | flutter | windows)
#
# Дорожка windows сама не набивается — её зовут: `scripts/verify.sh windows`. Со своей машиной
# в AFK4_WINDOWS_HOST она идёт по SSH, без неё — на Windows-раннере GitHub по требованию.
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

[ -d "$HOME/.dotnet" ] && PATH="$HOME/.dotnet:$PATH"
export PATH

# Тестовая база: имя обязано оканчиваться на _test — иначе тесты откажутся её трогать, и прогон
# станет зелёным на пропущенных проверках. Порт 5433, чтобы не столкнуться с рабочим Postgres.
PG_HOST=${AFK4_LOCAL_PG_HOST:-127.0.0.1}
PG_PORT=${AFK4_LOCAL_PG_PORT:-5433}
PG_DB=${AFK4_LOCAL_PG_DB:-afk4_test}
PG_USER=${AFK4_LOCAL_PG_USER:-postgres}
PG_CONTAINER=${AFK4_LOCAL_PG_CONTAINER:-afk4-test-pg}

lanes=()
fast=0
all=0
for argument in "$@"; do
  case "$argument" in
    --all) all=1 ;;
    --fast) fast=1 ;;
    dotnet|web|flutter|windows) lanes+=("$argument") ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Неизвестный аргумент: $argument" >&2; exit 2 ;;
  esac
done

# Что менялось относительно main — те же префиксы, что у CI. Логика одна: дорожка, которую
# изменения не задели, не запускается, и это не «пропущено», а «нечего проверять».
detect_lanes() {
  local base changed
  base=$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main 2>/dev/null || echo '')
  if [ -z "$base" ]; then echo "dotnet web flutter"; return; fi
  changed=$( { git diff --name-only "$base"...HEAD; git diff --name-only; git ls-files --others --exclude-standard; } | sort -u)
  [ -z "$changed" ] && { echo ""; return; }

  local run_dotnet='' run_web='' run_flutter=''
  while IFS= read -r path; do
    case "$path" in
      .github/workflows/*|deploy/*|installers/*|scripts/*|src/*|tests/*|AFK4.sln|.config/dotnet-tools.json|Directory.Build.props|Directory.Packages.props|global.json|NuGet.config)
        run_dotnet=dotnet ;;
    esac
    case "$path" in
      brand/*|packages/*|src/AFK4.PlatformControl.Web/*|src/AFK4.OrganizationAdmin.Web/*|src/AFK4.SetupWizard.Web/*|src/AFK4.Player.Shell.Web/*|package.json|bun.lock|bunfig.toml|.github/workflows/pr-verification.yml)
        run_web=web ;;
    esac
    # Контракты — исходник типов веба: правка записи C# обязана поднимать веб-дорожку, иначе
    # расхождение уедет в сгенерированный файл незамеченным.
    # Контракты — исходник типов и веба, и мобильного приложения: правка записи C# обязана
    # поднимать обе дорожки, иначе расхождение уедет в сгенерированные файлы незамеченным.
    case "$path" in
      src/AFK4.Shared.Contracts/*)
        run_web=web
        run_flutter=flutter ;;
    esac
    case "$path" in
      locales/*|packages/i18n/*|packages/contracts/*|src/afk4_customer_app/*|.github/workflows/pr-verification.yml)
        run_flutter=flutter ;;
    esac
  done <<< "$changed"
  # Windows-дорожка идёт вместе с .NET, но сама не набивается: она либо стучится на чужую
  # машину, либо тратит минуты GitHub, и решать это должен человек — `scripts/verify.sh windows`
  # или AFK4_WINDOWS_HOST для своей машины.
  local run_windows=''
  [ -n "$run_dotnet" ] && [ -n "${AFK4_WINDOWS_HOST:-}" ] && run_windows=windows
  echo "$run_dotnet $run_web $run_flutter $run_windows"
}

if [ ${#lanes[@]} -eq 0 ]; then
  if [ "$all" = 1 ]; then
    lanes=(dotnet web flutter)
    [ -n "${AFK4_WINDOWS_HOST:-}" ] && lanes+=(windows)
  else
    read -r -a lanes <<< "$(detect_lanes)"
  fi
fi
if [ ${#lanes[@]} -eq 0 ]; then
  echo "Изменений в проверяемых дорожках нет. Нечего прогонять."
  exit 0
fi

logs=$(mktemp -d "${TMPDIR:-/tmp}/afk4-verify.XXXXXX")
started=$(date +%s)

step() { printf '\n\033[1m▸ %s\033[0m\n' "$1"; }

# ── Postgres ────────────────────────────────────────────────────────────────────────────────────
# Без базы тесты молча пропускают всё денежное и все миграции, поэтому её отсутствие — отказ, а
# не предупреждение: зелёный прогон на пропущенных проверках хуже красного.
ensure_postgres() {
  if pg_isready -h "$PG_HOST" -p "$PG_PORT" >/dev/null 2>&1; then return 0; fi
  if command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' | grep -qx "$PG_CONTAINER"; then
    docker start "$PG_CONTAINER" >/dev/null
    for _ in $(seq 1 30); do
      pg_isready -h "$PG_HOST" -p "$PG_PORT" >/dev/null 2>&1 && return 0
      sleep 1
    done
  fi
  cat >&2 <<EOF
Тестовая база на $PG_HOST:$PG_PORT не отвечает. Поднять одноразовую:

  docker run -d --name $PG_CONTAINER -p 127.0.0.1:$PG_PORT:5432 \\
    -e POSTGRES_DB=$PG_DB -e POSTGRES_USER=$PG_USER \\
    -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine -c max_connections=300

Подключений нужно больше стандартных ста: здесь тесты API идут одним прогоном, а не четырьмя
частями со своими базами, как в CI, и на ста падают с «too many clients already».
EOF
  return 1
}

# ── Дорожки ─────────────────────────────────────────────────────────────────────────────────────
lane_dotnet() {
  set -e
  # EnableWindowsTargeting: Windows-проекты решения на macOS иначе не собираются вовсе, а собрать их
  # стоит — половина поломок видна уже на компиляции.
  dotnet build AFK4.sln --nologo -v q -p:EnableWindowsTargeting=true -p:NuGetAudit=false

  local connection="Host=$PG_HOST;Port=$PG_PORT;Database=$PG_DB;Username=$PG_USER"
  export AFK4_REQUIRE_POSTGRES_TESTS=1
  export AFK4_POS_POSTGRES_TEST_CONNECTION_STRING="$connection"
  export AFK4_RESERVATION_POSTGRES_TEST_CONNECTION_STRING="$connection"
  export AFK4_COMMERCE_TEST_POSTGRES="$connection"
  export AFK4_PLATFORM_ADMIN_POSTGRES_TEST_CONNECTION_STRING="$connection"

  # Именованные каналы .NET на macOS ложатся в TMPDIR, а путь unix-сокета не длиннее 104
  # символов — временный каталог macOS в него не влезает. Короткий TMPDIR возвращает в прогон
  # тесты каналов агента; на Windows и в CI ничего не меняет.
  export TMPDIR=/tmp

  # Всё, что запускается вне Windows. За бортом остаются только наборы Windows-программ: они и
  # собираются лишь под Windows. Тесты агента, зовущие powershell.exe и signtool.exe, помечены
  # WindowsOnly — здесь они сообщаются пропущенными, а в Windows-джобе CI идут по-настоящему.
  for project in \
    tests/AFK4.Platform.Api.Tests tests/AFK4.Shared.Contracts.Tests \
    tests/AFK4.Agent.Service.Tests \
    tests/AFK4.Localization.Tests tests/AFK4.SetupWizard.Tests \
    tests/AFK4.Update.Publisher.Tests; do
    echo "── $project"
    scripts/run-dotnet-tests.sh --no-build "$project"
  done
}

lane_web() {
  set -e
  # Линтер первым: он занимает секунды и ловит то, что не ловят ни тесты, ни сборка.
  echo "── lint"
  bun run lint
  # Список дословно повторяет CI: рабочая область, забытая здесь, — это не «пока не покрыта», а
  # набор тестов, который краснеет, и никто об этом не узнаёт.
  for dir in \
    packages/formatting packages/host-bridge packages/http packages/i18n packages/money \
    packages/tokens packages/ui \
    src/AFK4.PlatformControl.Web src/AFK4.OrganizationAdmin.Web \
    src/AFK4.SetupWizard.Web \
    src/AFK4.Player.Shell.Web; do
    echo "── test $dir"
    (cd "$dir" && bun run test)
  done

  # brand своей рабочей области не имеет (нет package.json), поэтому в цикл выше не попадает —
  # и ровно поэтому его набор однажды покраснел незамеченным.
  echo "── test brand"
  bun test brand/afk4-brand.test.ts

  # Сборка — это ещё и проверка типов: `bun test` типы не смотрит, и ошибка доезжает до CI.
  for dir in \
    src/AFK4.PlatformControl.Web src/AFK4.OrganizationAdmin.Web \
    src/AFK4.SetupWizard.Web \
    src/AFK4.Player.Shell.Web; do
    echo "── build $dir"
    (cd "$dir" && bun run build)
  done
}

# Единственное, чего на macOS нет вовсе: наборы Windows-программ и тесты, зовущие инструменты
# Windows. Два способа их увидеть, и выбирается тот, что доступен:
#
#   1. Своя машина — виртуалка или ПК в сети. Быстрее, работает без интернета:
#        export AFK4_WINDOWS_HOST=mubidev@192.168.64.5
#        export AFK4_WINDOWS_DIR=C:/afk4-verify        # необязательно
#      На той стороне нужен .NET SDK и включённый OpenSSH-сервер. Исходники едут `git archive` —
#      только отслеживаемые файлы текущего коммита, без bin/obj и без секретов рабочего дерева.
#
#   2. Windows-раннер GitHub по требованию — когда своей машины нет. Мак при этом не грузится
#      вовсе, а прогон идёт минуты, потому что гоняется только Windows-часть, а не все ворота PR.
lane_windows() {
  set -e
  if [ -z "${AFK4_WINDOWS_HOST:-}" ]; then
    windows_on_github
    return
  fi
  local host="${AFK4_WINDOWS_HOST}" dir="${AFK4_WINDOWS_DIR:-C:/afk4-verify}"

  ssh "$host" "powershell -NoProfile -Command \"if (Test-Path '$dir') { Remove-Item -Recurse -Force '$dir' }; New-Item -ItemType Directory -Path '$dir' | Out-Null\""
  git archive --format=tar HEAD | ssh "$host" "tar -xf - -C $dir"

  # Сборка решения целиком — там, где Windows-проекты собираются по-настоящему, а не с EnableWindowsTargeting.
  ssh "$host" "powershell -NoProfile -Command \"cd '$dir'; dotnet build AFK4.sln -v minimal -p:NuGetAudit=false\""

  # Только то, чего нет на этой машине: оболочки и наборы с тестами, помеченными WindowsOnly.
  # Остальное уже проверено дорожкой dotnet, и гонять его второй раз — тратить минуты впустую.
  # По одному проекту за раз: `dotnet test` принимает ровно один, перечисленные подряд ломают
  # MSBuild.
  for project in \
    tests/AFK4.OrganizationAdmin.App.Tests tests/AFK4.Player.Shell.Tests \
    tests/AFK4.Agent.Service.Tests tests/AFK4.SetupWizard.Tests; do
    echo "── $project"
    ssh "$host" "powershell -NoProfile -Command \"cd '$dir'; dotnet test --project $project --no-build -v minimal -p:NuGetAudit=false\""
  done
}

# Своей машины нет — гоняем Windows-часть на раннере GitHub и ждём здесь. Ветку не пушим сами:
# пуш — это уже внешнее действие, и делать его молча за спиной у человека нельзя.
windows_on_github() {
  local branch commit run_id
  branch=$(git rev-parse --abbrev-ref HEAD)
  commit=$(git rev-parse HEAD)

  if ! git branch -r --contains "$commit" 2>/dev/null | grep -q .; then
    echo "Коммит $(git rev-parse --short HEAD) ещё не на origin — раннеру нечего забирать." >&2
    echo "Запушь ветку (git push) или задай AFK4_WINDOWS_HOST=user@адрес, чтобы гонять у себя." >&2
    return 1
  fi

  gh workflow run windows-checks.yml --ref "$branch"
  sleep 5
  run_id=$(gh run list --workflow windows-checks.yml --branch "$branch" --limit 1 --json databaseId -q '.[0].databaseId')
  echo "Прогон GitHub: $(gh run view "$run_id" --json url -q .url)"
  gh run watch "$run_id" --exit-status
}

lane_flutter() {
  set -e
  cd src/afk4_customer_app
  flutter pub get
  dart format --output=none --set-exit-if-changed $(git ls-files '*.dart' | grep -v -e lib/api/contracts.dart -e lib/theme/tokens.g.dart)
  flutter analyze
  flutter test
  if [ "$fast" = 0 ]; then
    flutter test integration_test -d flutter-tester
    flutter build web --release --no-web-resources-cdn
  fi
}

# ── Общий шаг: сгенерированная локализация ──────────────────────────────────────────────────────
# Идёт до дорожек и не параллельно с ними: генератор переписывает те самые файлы, которые
# читают веб-тесты.
if printf '%s\n' "${lanes[@]}" | grep -qx -e web -e flutter; then
  step "Локализация сгенерирована заново"
  # CI сравнивает с чистым деревом, здесь дерево обычно грязное — поэтому проверяется само
  # свойство: перегенерация ничего не меняет. Так же ловит правку каталога без генерации и не
  # ругается на работу, которую ещё не закоммитили.
  generated="src/afk4_customer_app/lib/l10n packages/i18n/src"
  before=$(git hash-object $(git ls-files $generated) | shasum)
  if ! (cd packages/i18n && bun run gen) >"$logs/i18n.log" 2>&1; then
    tail -30 "$logs/i18n.log"
    exit 1
  fi
  after=$(git hash-object $(git ls-files $generated) | shasum)
  if [ "$before" != "$after" ]; then
    echo "Каталог правили без перегенерации: (cd packages/i18n && bun run gen) поменял вывод — закоммить его." >&2
    git status --short -- $generated >&2
    exit 1
  fi
  echo "ок"
fi

if printf '%s\n' "${lanes[@]}" | grep -qx web; then
  step "Контракты сгенерированы заново"
  # То же свойство, что у локализации: перегенерация ничего не меняет. Ловит правку записи C#
  # без перегенерации — а это ровно тот молчаливый дрейф, ради которого генератор и заведён.
  generated="packages/contracts/src src/afk4_customer_app/lib/api/contracts.dart"
  before=$(git hash-object $(git ls-files $generated) | shasum)
  if ! (cd packages/contracts && bun run gen) >"$logs/contracts.log" 2>&1; then
    tail -30 "$logs/contracts.log"
    exit 1
  fi
  after=$(git hash-object $(git ls-files $generated) | shasum)
  if [ "$before" != "$after" ]; then
    echo "Контракты правили без перегенерации: (cd packages/contracts && bun run gen) поменял вывод — закоммить его." >&2
    git status --short -- $generated >&2
    exit 1
  fi
  echo "ок"
fi

if printf '%s\n' "${lanes[@]}" | grep -qx dotnet; then
  step "Тестовая база"
  ensure_postgres || exit 1
  echo "ок: $PG_HOST:$PG_PORT/$PG_DB"
fi

# ── Прогон ──────────────────────────────────────────────────────────────────────────────────────
# Дорожки идут разом, но сборки уступают: тесты в happy-dom живут таймерами, и рядом с
# `flutter build web --release` и сборкой решения их таймеры голодают так, что краснеет здоровый
# тест. Уступчивость дешевле, чем разбираться каждый раз, машина это или код.
declare -a pids=() names=()
for lane in "${lanes[@]}"; do
  step "Дорожка $lane — пошла"
  # Уступают только те, кто ест процессор: windows-дорожка почти всё время ждёт сеть, а её
  # помощники в отдельный bash не уезжают.
  if [ "$lane" = web ] || [ "$lane" = windows ]; then
    ( "lane_$lane" ) >"$logs/$lane.log" 2>&1 &
  else
    ( nice -n 10 bash -c "$(declare -f "lane_$lane"); fast=$fast; PG_HOST=$PG_HOST; PG_PORT=$PG_PORT; PG_DB=$PG_DB; PG_USER=$PG_USER; lane_$lane" ) >"$logs/$lane.log" 2>&1 &
  fi
  pids+=($!) ; names+=("$lane")
done

failed=()
for index in "${!pids[@]}"; do
  if wait "${pids[$index]}"; then
    printf '\033[32m✓ %s\033[0m (%s)\n' "${names[$index]}" "$logs/${names[$index]}.log"
  else
    failed+=("${names[$index]}")
    printf '\033[31m✗ %s\033[0m\n' "${names[$index]}"
  fi
done

for lane in "${failed[@]}"; do
  step "Хвост $lane"
  tail -40 "$logs/$lane.log"
done

elapsed=$(( $(date +%s) - started ))
printf '\n%s за %dм %02dс. Логи: %s\n' \
  "$([ ${#failed[@]} -eq 0 ] && echo 'Всё зелено' || echo "Красное: ${failed[*]}")" \
  $((elapsed / 60)) $((elapsed % 60)) "$logs"

if [ ${#failed[@]} -eq 0 ]; then
  if printf '%s\n' "${lanes[@]}" | grep -qx windows; then
    echo "Windows-часть прогнана ${AFK4_WINDOWS_HOST:+на $AFK4_WINDOWS_HOST}${AFK4_WINDOWS_HOST:-на раннере GitHub}. Не проверено нигде, кроме живого зала: само железо — ПК, мониторы, платёжный терминал."
  else
    echo "Не проверено здесь: наборы Windows-программ (собираются, но не запускаются) и тесты, помеченные WindowsOnly."
    echo "Прогнать их: scripts/verify.sh windows — на раннере GitHub, или со своей машиной в AFK4_WINDOWS_HOST."
  fi
  [ "$fast" = 1 ] && echo "Пропущено по --fast: сквозной сценарий приложения и сборка Flutter web."
fi

[ ${#failed[@]} -eq 0 ]
