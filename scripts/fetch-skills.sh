#!/usr/bin/env bash
# Fetches Anthropic's public design skill (frontend-design) at the commit pinned in claude.json
# ("skills_commit") and points the flyer maker at it (FLYER_EXTRA_SKILLS). Every workflow that
# makes flyers uses this one script, the golden set included, so a flyer checked by the golden set
# is made with exactly the skills a paying customer's flyer is made with.
# With no pin it uses the newest commit and prints a warning naming it, to copy into claude.json.
set -u
dest="${RUNNER_TEMP:-/tmp}/anthropic-skills"
repo=$(python -c 'import json;print(json.load(open("claude.json")).get("skills_repo","https://github.com/anthropics/skills"))')
pin=$(python -c 'import json;print(json.load(open("claude.json")).get("skills_commit",""))')
rm -rf "$dest"
if [ -n "$pin" ]; then
  git init -q "$dest" && git -C "$dest" fetch -q --depth 1 "$repo" "$pin" && git -C "$dest" checkout -q FETCH_HEAD \
    || { echo "::warning::Could not fetch the pinned design skill ($pin); flyers are made with this repo's skills only."; exit 0; }
else
  git clone -q --depth 1 "$repo" "$dest" \
    || { echo "::warning::Could not fetch the design skill; flyers are made with this repo's skills only."; exit 0; }
  echo "::warning::claude.json has no skills_commit, so the newest design skill ($(git -C "$dest" rev-parse HEAD)) was used. Put that commit in claude.json to pin it."
fi
design=$(find "$dest" -type d -name frontend-design 2>/dev/null | head -1)
if [ -n "$design" ]; then
  echo "FLYER_EXTRA_SKILLS=$design" >> "${GITHUB_ENV:-/dev/null}"
  echo "Design skill: $(git -C "$dest" rev-parse --short HEAD) $design"
else
  echo "::warning::frontend-design skill not found in $repo"
fi
