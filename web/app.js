// What must happen before the game (name, game folder, ROM), then the engine: hosting and joining are in its own menus.
import { lobby } from './net.js'
import { setupPointerLock } from './pointerlock.js'
import * as folder from './folder.js'

const BUILD = '2' // peers must run the same build: bump with every engine rebuild
const SAVE_DIR = '/save'
const ROM_PATH = SAVE_DIR + '/baserom.us.z64'
const MODS = ['cheats.lua', 'faster-swimming.lua', 'hide-and-seek.lua', 'personal-starcount-ex.lua'] // shipped with the app
const $ = (id) => document.getElementById(id)
const say = (t) => { $('status').textContent = t || '' }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

$('name').value = localStorage.getItem('name') || ''
const playerName = () => $('name').value.replace(/[^\w-]/g, '').slice(0, 20) // the game rejects spaces and backslashes
$('name').addEventListener('change', () => localStorage.setItem('name', playerName()))

// "Friends only" needs to know who they are: HyperBrowser asks the person before telling us. Their own other
// devices count as friends.
const friends = new Set() // identity keys, kept current: net.js reads it
let myName = ''
async function readFriends () {
  const me = await window.hyper.contacts.me()
  const list = await window.hyper.contacts.list()
  friends.clear()
  friends.add(me.identity)
  for (const c of list) if (c.state === 'friend') friends.add(c.identity)
  myName = (me.name || '').replace(/[^\w-]/g, '').slice(0, 20)
}

let notice = '' // shown in the game once it runs
let running = false
const popup = (t) => { if (running) Module.ccall('web_popup', null, ['string'], [t]); else notice = t }
const net = lobby({
  hyper: window.hyper,
  build: BUILD,
  name: () => playerName() || myName,
  friends,
  on: {
    popup,
    packet: (peer, data) => Module.ccall('web_net_packet', null, ['number', 'array', 'number'], [peer, data, data.length]),
    join: () => Module.ccall('web_join_start', null, [], [])
  }
})

async function connect () {
  try {
    await readFriends()
    window.hyper.contacts.on(() => readFriends().catch((e) => console.warn('contacts:', e)))
  } catch (e) {
    popup('Without your contacts, "Friends" games are shown to nobody.')
  }
  await net.enter().catch((e) => popup('No lobby, offline play only: ' + (e.message || e)))
}

let started = false
$('play').onclick = () => start().catch((e) => { started = false; $('menu').hidden = false; say(e.message || String(e)) })

let game = { state: '', root: null }
function showFolder () {
  $('folder-name').textContent = game.state === 'ok' ? game.root.name : game.state === 'lost' ? 'access lost: pick it again' : 'none'
}
const folderReady = folder.restore().then((f) => { game = f; showFolder() }, (e) => say('Your game folder: ' + e.message))
$('folder').onclick = () => folder.pick().then((root) => { game = { state: 'ok', root }; showFolder() }, (e) => { if (e.name !== 'AbortError') say(e.message) })

const syncFs = (populate) => new Promise((resolve, reject) => Module.FS.syncfs(populate, (err) => err ? reject(err) : resolve()))

// The game takes exactly one ROM: the US one, big-endian (.z64), by its hash; any other file leaves it on its logo screen.
const ROM_SHA1 = '9bef1128717f958171a4afac3ed78ee2bb4e86ce'
const sha1 = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', bytes)), (b) => b.toString(16).padStart(2, '0')).join('')

async function ensureRom () {
  const FS = Module.FS
  if (FS.analyzePath(ROM_PATH).exists) {
    if (await sha1(FS.readFile(ROM_PATH)) === ROM_SHA1) return
    FS.unlink(ROM_PATH) // kept from an earlier try, and not the right one
  }
  const roms = game.root && await game.root.getDirectoryHandle('roms', { create: true })
  for (const { handle } of roms ? await folder.walk(roms) : []) {
    const file = await handle.getFile()
    if (file.size !== 8 * 1024 * 1024) continue
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (await sha1(bytes) === ROM_SHA1) { FS.writeFile(ROM_PATH, bytes); return }
  }
  $('rom').hidden = false
  for (;;) {
    const file = await new Promise((resolve) => { $('rom-input').onchange = (e) => e.target.files[0] && resolve(e.target.files[0]) })
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (await sha1(bytes) === ROM_SHA1) {
      FS.writeFile(ROM_PATH, bytes)
      if (roms) await folder.write(roms, 'baserom.us.z64', bytes)
      break
    }
    $('rom-input').value = ''
    say(`"${file.name}" is not the right ROM. It must be Super Mario 64 (USA), a .z64 file (not .v64 or .n64, byte-swapped), SHA-1 ${ROM_SHA1}.`)
  }
  $('rom').hidden = true
  say('Saving the ROM…')
  await syncFs(false)
}

// On a phone (HyperBrowser's touch controls, which turn the view with mouse movement) the camera is the game's mouse look. Switched
// on the first time only: the player's own choice in the camera options stays.
function touchCamera (FS) {
  try {
    if (!window.__hsControls || localStorage.getItem('touch-camera')) return
    const file = SAVE_DIR + '/sm64config.txt'
    let text = ''
    try { text = new TextDecoder().decode(FS.readFile(file)) } catch (e) {}
    for (const name of ['bettercam_enable', 'bettercam_mouse_look']) {
      const line = new RegExp('^' + name + ' .*$', 'm')
      text = line.test(text) ? text.replace(line, name + ' true') : text + (text && !text.endsWith('\n') ? '\n' : '') + name + ' true\n'
    }
    FS.writeFile(file, text)
    localStorage.setItem('touch-camera', '1')
  } catch (e) { console.warn('touch camera:', e) }
}

async function start () {
  if (started) return
  started = true
  say('Connecting…')
  await connect()
  say('Loading the game…')
  let ready
  const runtime = new Promise((resolve) => { ready = resolve })
  window.Module = {
    canvas: $('canvas'),
    print: (t) => console.log(t),
    printErr: (t) => console.warn(t),
    preRun: [() => { Module.FS.mkdirTree('/app/mods') }],
    onRuntimeInitialized: ready,
    setStatus: (t) => { if (t) say(t) },
    net,
    netSend: net.send
  }
  // a file no online player holds yet answers 503 until one is found: try again before giving up
  for (let tries = 1; ; tries++) {
    const r = await fetch('sm64coopdx.js').catch((e) => ({ status: 0, statusText: e.message }))
    if (r.status === 200) break
    const why = r.text ? await r.text().catch(() => '') : r.statusText // HyperBrowser's answer is the error's code
    if (tries >= 10) throw new Error(`The game did not load (${r.status} ${why}). The one who published this app must be online.`)
    say(`Fetching the game files… (${r.status} ${why}, try ${tries})`)
    await sleep(3000)
  }
  const script = document.createElement('script')
  script.src = 'sm64coopdx.js'
  script.onerror = () => say('The game did not load.')
  document.body.append(script)
  await runtime
  const FS = Module.FS
  FS.mkdirTree(SAVE_DIR)
  FS.mount(Module.IDBFS, {}, SAVE_DIR)
  await syncFs(true)
  await folderReady
  await ensureRom()
  for (const name of MODS) {
    const r = await fetch('mods/' + name)
    if (r.ok) FS.writeFile('/app/mods/' + name, new Uint8Array(await r.arrayBuffer()))
    else console.warn('mod', name, r.status)
  }
  let saveFolder = () => Promise.resolve()
  if (game.root) {
    say('Reading your game folder…')
    folder.clear(FS, SAVE_DIR + '/mods')
    await folder.load(FS, await game.root.getDirectoryHandle('mods', { create: true }), SAVE_DIR + '/mods')
    saveFolder = await folder.mirror(FS, await game.root.getDirectoryHandle('saves', { create: true }), SAVE_DIR)
  }
  const save = () => Promise.all([syncFs(false), saveFolder()]).catch((e) => console.warn('saving:', e))
  setInterval(save, 5000)
  document.addEventListener('visibilitychange', () => { if (document.hidden) save() })

  touchCamera(FS)
  const args = ['--savepath', SAVE_DIR]
  const name = playerName() || myName
  if (name) args.push('--playername', name)
  $('menu').hidden = true
  Module.callMain(args)
  running = true
  if (notice) popup(notice)
  setupPointerLock($('canvas'))
  $('canvas').focus()
}
