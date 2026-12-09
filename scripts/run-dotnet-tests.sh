#!/usr/bin/env bash
# Прогон тестового проекта: scripts/run-dotnet-tests.sh [--no-build] tests/AFK4.Agent.Service.Tests [аргументы xunit].
# Сборку тестов запускаем напрямую, а не через `dotnet test`: на SDK 10.0.300 тот не находит
# тестов xunit.v3 («Zero tests ran»), хотя сами тесты исправны. Прямой запуск от SDK не зависит.
# Перед прогоном проект пересобирается (инкрементально, секунды): иначе после правки тестов
# гонялись бы старые бинарники, и результат ничего бы не доказывал. --no-build — для тех,
# кто только что собрал сам (verify.sh, pre-push-check.sh).
set -euo pipefail
build=1
if [ "${1:-}" = "--no-build" ]; then
  build=''
  shift
fi
project="${1:?укажи тестовый проект, например tests/AFK4.Agent.Service.Tests}"
shift
if [ -n "$build" ]; then
  dotnet build "$project" --nologo -v q
fi
exec dotnet "$project/bin/Debug/net10.0/$(basename "$project").dll" "$@"
