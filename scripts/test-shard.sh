#!/usr/bin/env bash
# Гоняет одну из N частей тестового проекта, собранного заранее (--no-build).
#   scripts/test-shard.sh tests/AFK4.Platform.Api.Tests 2 3 [аргументы dotnet test]
# Классы делятся по весам (время из scripts/test-shard-weights.tsv), поэтому части выходят равными по
# времени; новый тест сам попадает в какую-то часть, а ничего из набора не выпадает: сверка в конце
# требует, чтобы прогнано было не меньше тестов, чем назначено части. Строка теории с данными в
# списке одна, а в прогоне их несколько, поэтому сверка проверяет «не меньше», а не равенство.
# Недобор: красный прогон, а не молча пропущенные тесты.
#
# Веса обновляются редко: полный прогон с `--report-xunit-junit --report-xunit-junit-filename api.xml`
# и сумма `time` по классам (имя без аргументов теории и без последней точки). Устаревший вес только
# ухудшает баланс, на полноту прогона он не влияет.
set -euo pipefail

project=$1
index=$2
count=$3
shift 3

listing=$(mktemp)
trap 'rm -f "$listing"' EXIT
dotnet test --project "$project" --no-build --list-tests "$@" | sed -n 's/^  \([^ ].*\)$/\1/p' > "$listing"

# Класс — всё до последней точки перед именем метода; аргументы теории (после «(») отбрасываются.
# Классы раздаются жадно, от тяжёлого к лёгкому, в самую лёгкую часть. Вес — секунды из
# scripts/test-shard-weights.tsv («класс<TAB>секунды»); у класса без записи вес — число его тестов,
# умноженное на среднее время теста по файлу, так что новый класс сам попадает в какую-то часть.
# Ничего из набора не выпадает при любых весах: каждый класс достаётся ровно одной части.
weights="$(dirname "$0")/test-shard-weights.tsv"
[ -f "$weights" ] || weights=/dev/null

assigned=$(sed -E 's/\(.*//; s/\.[^.]*$//' "$listing" | sort | uniq -c \
  | awk -v index_="$index" -v count="$count" -v weights="$weights" '
    BEGIN {
      while ((getline line < weights) > 0) {
        split(line, f, "\t")
        if (f[1] != "" && f[2] + 0 > 0) { known[f[1]] = f[2] + 0 }
      }
    }
    { n[NR] = $1; name[NR] = $2; total += $1 }
    END {
      # Среднее время теста по классам, у которых вес известен.
      for (i = 1; i <= NR; i++) if (name[i] in known) { sec += known[name[i]]; tests += n[i] }
      per_test = (tests > 0) ? sec / tests : 1
      for (i = 1; i <= NR; i++) w[i] = (name[i] in known) ? known[name[i]] : n[i] * per_test
      # Порядок: вес по убыванию, при равенстве по имени (результат одинаков у всех частей).
      for (i = 1; i <= NR; i++) order[i] = i
      for (i = 2; i <= NR; i++) {
        v = order[i]; j = i - 1
        while (j >= 1 && (w[order[j]] < w[v] || (w[order[j]] == w[v] && name[order[j]] > name[v]))) { order[j + 1] = order[j]; j-- }
        order[j + 1] = v
      }
      for (k = 0; k < count; k++) load[k] = 0
      for (i = 1; i <= NR; i++) {
        c = order[i]; best = 0
        for (k = 1; k < count; k++) if (load[k] < load[best]) best = k
        load[best] += w[c]
        if (best == index_ % count) { out[name[c]] = n[c] }
      }
      for (cls in out) print cls "\t" out[cls]
    }' | sort)

[ -n "$assigned" ] || { echo "Часть $index из $count пуста: в проекте меньше классов, чем частей." >&2; exit 1; }

classes=$(printf '%s\n' "$assigned" | cut -f1 | paste -sd ' ' -)
expected=$(printf '%s\n' "$assigned" | awk -F'\t' '{ n += $2 } END { print n }')
echo "Часть $index из $count: $(printf '%s\n' "$assigned" | wc -l | tr -d ' ') классов, ждём $expected тестов"

output=$(mktemp)
trap 'rm -f "$listing" "$output"' EXIT
# Имена классов без пробелов: каждое — отдельное значение --filter-class.
# shellcheck disable=SC2086
dotnet test --project "$project" --no-build --filter-class $classes "$@" | tee "$output"

# На раннере MTP красит итог (ESC[..m перед «total:»), локально — нет: цвет убираем перед разбором.
actual=$(sed "s/$(printf '\033')\[[0-9;]*m//g" "$output" | sed -n 's/^ *total: *\([0-9][0-9]*\)$/\1/p' | tail -1)
if [ "${actual:-0}" -lt "$expected" ]; then
  echo "Часть $index из $count прогнала ${actual:-0} тестов, а назначено не меньше $expected: фильтр не совпал со списком." >&2
  exit 1
fi
