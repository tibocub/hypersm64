// The menu (name, ROM, host or join a game) and the engine. One game per page load: the engine can't be restarted.
import { lobby } from './net.js'
import { setupPointerLock } from './pointerlock.js'

const BUILD = '1' // peers must run the same build: bump with every engine rebuild
const SAVE_DIR = '/save'
const ROM_PATH = SAVE_DIR + '/baserom.us.z64'
const $ = (id) => document.getElementById(id)
const say = (t) => { $('status').textContent = t || '' }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

$('name').value = localStorage.getItem('name') || ''
const playerName = () => $('name').value.replace(/[^\w-]/g, '').slice(0, 20) // the game rejects spaces and backslashes
$('name').addEventListener('change', () => { localStorage.setItem('name', playerName()); net.rename() })

let started = false
const net = lobby({
  hyper: window.hyper,
  build: BUILD,
  name: playerName,
  on: { change: draw, say, play: (g) => start(g).catch((e) => { started = false; $('menu').hidden = false; say(e.message || String(e)) }) }
})

function draw () {
  const list = $('games')
  list.replaceChildren(...[...net.games].map(([device, g]) => {
    const row = document.createElement('div')
    const join = document.createElement('button')
    join.textContent = 'Join'
    join.onclick = () => net.join(device).catch((e) => say(e.message))
    row.append(`${g.name || 'Player'} (${g.players})`, join)
    return row
  }))
  if (!net.games.size) list.textContent = 'No games right now.'
}
$('host').onclick = () => net.host().catch((e) => say(e.message))
net.enter().then(draw, (e) => say('No lobby: ' + (e.message || e) + ' (offline play only)'))
draw()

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
  $('rom').hidden = false
  for (;;) {
    const file = await new Promise((resolve) => { $('rom-input').onchange = (e) => e.target.files[0] && resolve(e.target.files[0]) })
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (await sha1(bytes) === ROM_SHA1) { FS.writeFile(ROM_PATH, bytes); break }
    $('rom-input').value = ''
    say(`"${file.name}" is not the right ROM. It must be Super Mario 64 (USA), a .z64 file (not .v64 or .n64, byte-swapped), SHA-1 ${ROM_SHA1}.`)
  }
  $('rom').hidden = true
  say('Saving the ROM…')
  await syncFs(false)
}

async function start ({ role, net: link }) {
  if (started) return
  started = true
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
    netSend: link.send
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
  await ensureRom()
  setInterval(() => syncFs(false).catch((e) => console.warn('saving:', e)), 5000)

  const args = ['--savepath', SAVE_DIR]
  if (playerName()) args.push('--playername', playerName())
  args.push(...(role === 'host' ? ['--server', '7777'] : ['--client', 'relay', '7777']))
  $('menu').hidden = true
  Module.callMain(args)
  link.started((peer, data) => Module.ccall('web_net_packet', null, ['number', 'array', 'number'], [peer, data, data.length]))
  setupPointerLock($('canvas'))
  $('canvas').focus()
}
