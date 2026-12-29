#!/usr/bin/env bash
# Быстрые ворота перед пушем: то, что чаще всего краснит CI из-за забытого прогона, и только по затронутому.
# Полный прогон дорожек: scripts/verify.sh. Здесь секунды, не минуты: без PostgreSQL, без Flutter, без Windows.
#
#   .NET (src/, tests/, scripts/, .github/workflows/, docs/): сборка Windows-фильтра и наборы, которые читают
#     workflow, скрипты и доки и закрепляют их строки (Agent.Service.Tests, SetupWizard.Tests);
#     платформенный API только собирается.
#   Веб (packages/, src/*.Web, locales/): линтер.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# git push передаёт хуку GIT_DIR: с ним тест, который заводит свой репозиторий, писал бы в этот.
# shellcheck disable=SC2046
unset $(git rev-parse --local-env-vars)

[ -d "$HOME/.dotnet" ] && PATH="$HOME/.dotnet:$PATH"
export PATH TMPDIR=/tmp

base=$(git merge-base HEAD origin/main 2>/dev/null || echo '')
[ -z "$base" ] && exit 0
changed=$(git diff --name-only "$base"...HEAD)
[ -z "$changed" ] && exit 0

run_dotnet='' run_api='' run_web=''
while IFS= read -r path; do
  case "$path" in
    src/AFK4.Platform.*|tests/AFK4.Platform.*) run_api=1 ;;
    .github/workflows/*|docs/*|installers/*|scripts/*|src/*|tests/*|AFK4.sln|AFK4.Windows.slnf|Directory.*|global.json|NuGet.config) run_dotnet=1 ;;
  esac
  case "$path" in
    brand/*|packages/*|locales/*|src/*.Web/*|package.json|bun.lock) run_web=1 ;;
  esac
done <<< "$changed"

fail() { echo "pre-push: $1. Пуш остановлен (в крайнем случае: git push --no-verify)." >&2; exit 1; }

if [ -n "$run_dotnet" ]; then
  echo "pre-push: сборка Windows-фильтра и наборы, закрепляющие workflow и доки"
  dotnet build AFK4.Windows.slnf --nologo -v q -p:EnableWindowsTargeting=true -p:NuGetAudit=false || fail "сборка не прошла"
  for project in tests/AFK4.Agent.Service.Tests tests/AFK4.SetupWizard.Tests; do
    scripts/run-dotnet-tests.sh --no-build "$project" || fail "тесты $project не прошли"
  done
fi

if [ -n "$run_api" ]; then
  echo "pre-push: платформенный API собирается"
  dotnet build tests/AFK4.Platform.Api.Tests --nologo -v q -p:NuGetAudit=false || fail "API не собирается"
fi

if [ -n "$run_web" ] && command -v bun >/dev/null 2>&1; then
  echo "pre-push: линтер веба"
  bun run lint || fail "линтер веба не прошёл"
fi
exit 0
