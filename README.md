# hypersm64

[sm64coopdx](https://github.com/coop-deluxe/sm64coopdx) running in the
HyperBrowser, with coop over P2P (no server setup, simply "host" or "join")

## Playing together

Press Play, then use the game's own menus. HyperBrowser asks whether the app may see your contacts: that is how
"Friends" games find your friends.

- **Host**: "Visible to" is Friends (the default), Public, or Invite only. While hosting, the pause menu has
  Invite (anyone who has the app open), Server Settings and Stop Hosting.
- **Join**: lists the games you may play in. Refresh to update it.

## Your game folder

Choose a folder in the menu (not your home folder itself). The app makes in it:

- `roms/`: your Super Mario 64 (USA) `.z64`. Without a folder the app asks for the file instead.
- `mods/`: your mods, as the game takes them: a `.lua` file, or a folder with a `main.lua` (unzip downloads first).
- `saves/`: the save file, the game's settings and mods' saves. What is there wins over what the browser kept.

To have it on your other computers, link the folder to a space in HyperBrowser's Files app. Don't invite anyone to
that space: it holds your ROM.

## Building

`./build.sh` writes `site/` from [sm64coopdx-wasm](https://github.com/tibocub/sm64coopdx-wasm), branch `hyperbrowser`,
expected at `../../sm64-discord` (or give its path), with emsdk. Check: `node test.js`.
