#!/bin/sh
# Builds sm64coopdx for the browser (../../sm64-discord, branch hyperbrowser, needs emsdk) into ./site: the engine files and web/.
set -e
cd "$(dirname "$0")"
src="${1:-../../sm64-discord}"
( cd "$src" && . "${EMSDK:-$HOME/Code/emsdk}/emsdk_env.sh" >/dev/null && make -j"$(nproc)" TARGET_WEB=1 web-dist )
rm -rf site
mkdir site
cp "$src"/build/us_web/dist/sm64coopdx.* site/
cp -r site.json web/. site/
