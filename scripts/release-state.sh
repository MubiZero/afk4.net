#!/usr/bin/env bash
# Что выкатывать в прод. Зовёт coolify-production-deploy.yml: `pick` до выкладки, `done <commit>` после неё.
# Две отметки в репозитории:
#   production-deployed: коммит, выкладка которого дошла до конца. Упавший выпуск сюда не попадает
#                        и повторяется следующим утром.
#   release-hold:        самый новый тег на момент ручного отката. Без явного тега всё, что не новее,
#                        не выкатывается, иначе утро вернуло бы только что снятый релиз.
set -euo pipefail

output="${GITHUB_OUTPUT:-/dev/stdout}"
requested="$(printf '%s' "${REQUESTED_TAG:-}" | tr -d '[:space:]')"

remote_ref() { git ls-remote origin "refs/heads/$1" | cut -f1; }
drop_hold() {
  if [ -n "$(remote_ref release-hold)" ]; then git push --quiet origin :refs/heads/release-hold; fi
}
skip() {
  echo "$1"
  echo "deploy=false" >> "$output"
  exit 0
}

if [ "${1:-}" = "done" ]; then
  git push --quiet --force origin "${2:?commit}:refs/heads/production-deployed"
  # Дошли сюда без явного тега, значит вышел тег новее удержания.
  if [ -z "$requested" ]; then drop_hold; fi
  exit 0
fi

git fetch --quiet --force --tags origin
# Только календарные теги: старый v0.2.0 из первых сборок иначе выглядел бы релизом и откатил прод.
newest="$(git tag --list 'v20[0-9][0-9].*' --sort=-version:refname | sed -n 1p)"
tag="${requested:-$newest}"
if [ -z "$tag" ]; then skip "No release tag yet; production stays as it is."; fi

if ! commit="$(git rev-list -n 1 "refs/tags/$tag")"; then
  echo "Release tag $tag does not exist." >&2
  exit 1
fi
# В прод идёт только то, что прошло проверку PR и уже стоит на staging.
if ! git merge-base --is-ancestor "$commit" origin/main; then
  echo "Release tag $tag ($commit) is not on main." >&2
  exit 1
fi

deployed="$(remote_ref production-deployed)"
if [ -z "$requested" ]; then
  hold="$(remote_ref release-hold)"
  if [ -n "$hold" ] && git merge-base --is-ancestor "$commit" "$hold"; then
    skip "Automatic release is held after a manual rollback: $tag is not newer than the rolled back release. Tag a fix, or run the workflow with an explicit tag."
  fi
  if [ "$deployed" = "$commit" ] && [ "${COOLIFY_FORCE_REBUILD:-false}" != "true" ]; then
    skip "Production already runs $tag ($commit)."
  fi
else
  newest_commit="$(git rev-list -n 1 "refs/tags/${newest:-$tag}")"
  # Удержание ставится до выкладки: даже упавший откат не должен утром смениться снятым релизом.
  if [ "$commit" = "$newest_commit" ]; then
    drop_hold
  elif [ "$commit" != "$deployed" ] || [ "$commit" != "$(remote_ref production)" ]; then
    # Пересборка того, что целиком стоит в проде, не откат: удержание остаётся как было.
    git push --quiet --force origin "$newest_commit:refs/heads/release-hold"
    echo "Automatic release is now held until a tag newer than $newest."
  fi
fi

previous="${deployed:-$(remote_ref production)}"
echo "Releasing $tag ($commit); production was at '$previous'."
{
  echo "deploy=true"
  echo "tag=$tag"
  echo "commit=$commit"
  echo "previous=$previous"
} >> "$output"
