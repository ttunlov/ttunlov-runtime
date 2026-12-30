#!/usr/bin/env bash
# Shared GitHub Release tag resolution and SHA-256-verified archive download helpers
# for .github/actions/setup-ttunlov and .github/actions/setup-ttunlov-template.

resolve_release_tag() {
  local requested_version="$1"
  local repository="$2"
  if [[ "${requested_version}" == "latest" ]]; then
    gh release view --repo "${repository}" --json tagName --jq '.tagName'
  else
    printf '%s\n' "${requested_version}"
  fi
}

download_and_verify_release_archive() {
  local tag="$1"
  local repository="$2"
  local archive="$3"
  local download_directory="$4"

  gh release download "${tag}" --repo "${repository}" --dir "${download_directory}" \
    --pattern "${archive}" --pattern "${archive}.sha256"
  (
    cd "${download_directory}"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum -c "${archive}.sha256"
    else
      shasum -a 256 -c "${archive}.sha256"
    fi
  )
}
