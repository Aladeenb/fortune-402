#!/bin/sh
# Pre-commit secret scan. Blocks the commit when gitleaks finds a secret in the staged
# changes. Fails closed: if gitleaks is not installed, the commit is refused, because a
# hook that silently skips is no protection on a public repo.
set -eu

if ! command -v gitleaks >/dev/null 2>&1; then
  echo "check-secrets: gitleaks is not installed, so this commit is blocked." >&2
  echo "  macOS:  brew install gitleaks" >&2
  echo "  Linux:  see https://github.com/gitleaks/gitleaks#installing" >&2
  exit 1
fi

root=$(git rev-parse --show-toplevel)
exec gitleaks git "$root" --pre-commit --staged --redact --no-banner --config "$root/.gitleaks.toml"
