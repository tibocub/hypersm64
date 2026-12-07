#!/bin/sh
# Builds sm64coopdx for the browser (../../sm64-discord, branch hyperbrowser, needs emsdk) into ./site: the engine files and web/.
set -e
cd "$(dirname "$0")"
src="${1:-../../sm64-discord}"
( cd "$src" && . "${EMSDK:-$HOME/Code/emsdk}/emsdk_env.sh" >/dev/null && make -j"$(nproc)" TARGET_WEB=1 web-dist )
# site/ itself stays: HyperBrowser may have it open as a project
mkdir -p site/mods
cp "$src"/build/us_web/dist/sm64coopdx.* site/
cp "$src"/mods/cheats.lua "$src"/mods/faster-swimming.lua "$src"/mods/hide-and-seek.lua "$src"/mods/personal-starcount-ex.lua site/mods/
cp -r site.json web/. site/
