#!/usr/bin/env bash
# Прогон собранного тестового проекта: scripts/run-dotnet-tests.sh tests/AFK4.Agent.Service.Tests [аргументы xunit].
# Сборку тестов запускаем напрямую, а не через `dotnet test`: на SDK 10.0.300 тот не находит
# тестов xunit.v3 («Zero tests ran»), хотя сами тесты исправны. Прямой запуск от SDK не зависит.
set -euo pipefail
project="${1:?укажи тестовый проект, например tests/AFK4.Agent.Service.Tests}"
shift
exec dotnet "$project/bin/Debug/net10.0/$(basename "$project").dll" "$@"
