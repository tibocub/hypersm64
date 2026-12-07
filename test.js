// node test.js: the folder's copy in and out, and who the lobby lets in, on stand-ins for the engine and HyperBrowser.
import assert from 'assert/strict'
import { load, clear, mirror } from './web/folder.js'
import { lobby, FRIENDS, PUBLIC, INVITE } from './web/net.js'

let clock = 0
function memory () {
  const files = new Map() // path -> { data, mtime }
  const dirs = new Set()
  const children = (d) => [...new Set([...files.keys(), ...dirs].filter((p) => p.startsWith(d + '/')).map((p) => p.slice(d.length + 1).split('/')[0]))]
  const isDir = (p) => dirs.has(p) || (!files.has(p) && children(p).length > 0)
  return {
    files,
    mkdirTree: (d) => dirs.add(d),
    writeFile: (p, data) => files.set(p, { data, mtime: ++clock }),
    readFile: (p) => files.get(p).data,
    analyzePath: (p) => ({ exists: files.has(p) || isDir(p) }),
    stat: (p) => ({ mode: isDir(p), size: files.get(p)?.data.length, mtime: new Date(files.get(p)?.mtime ?? 0) }),
    isDir: (mode) => mode,
    readdir: (d) => ['.', '..', ...children(d)],
    unlink: (p) => files.delete(p),
    rmdir: (d) => dirs.delete(d)
  }
}

function folder (tree = {}, written = []) {
  const file = (name) => ({
    kind: 'file',
    getFile: async () => ({ arrayBuffer: async () => new TextEncoder().encode(tree[name]).buffer }),
    createWritable: async () => ({ write: async (d) => { tree[name] = new TextDecoder().decode(d); written.push(name) }, close: async () => {} })
  })
  const dir = (t) => folder(t, written)
  return {
    kind: 'directory',
    tree,
    written,
    async * entries () { for (const [name, v] of Object.entries(tree)) yield [name, typeof v === 'string' ? file(name) : dir(v)] },
    getDirectoryHandle: async (name) => dir(tree[name] ??= {}),
    getFileHandle: async (name) => { tree[name] ??= ''; return file(name) }
  }
}

const text = (s) => new TextEncoder().encode(s)

{ // mods go in with their folders, dot entries stay out, and clear() empties
  const FS = memory()
  const paths = await load(FS, folder({ 'a.lua': 'A', big: { 'main.lua': 'M' }, '.swarmfs-trash': { x: 'X' } }), '/save/mods')
  assert.deepEqual(paths.sort(), ['a.lua', 'big/main.lua'])
  assert.deepEqual([...FS.files.keys()].sort(), ['/save/mods/a.lua', '/save/mods/big/main.lua'])
  clear(FS, '/save/mods')
  assert.equal(FS.files.size, 0)
}

{ // saves: the folder wins, only what changed goes back, and a save made before the folder is kept
  const FS = memory()
  FS.writeFile('/save/sm64_save_file.bin', text('old'))
  FS.writeFile('/save/sav/cheats.sav', text('before the folder'))
  FS.writeFile('/save/baserom.us.z64', text('ROM'))
  const dir = folder({ 'sm64_save_file.bin': 'from folder' })
  const save = await mirror(FS, dir, '/save')
  assert.equal(new TextDecoder().decode(FS.readFile('/save/sm64_save_file.bin')), 'from folder')
  await save()
  assert.deepEqual(dir.written, ['cheats.sav'])
  FS.writeFile('/save/sm64_save_file.bin', text('played'))
  await save()
  await save()
  assert.deepEqual(dir.written, ['cheats.sav', 'sm64_save_file.bin'])
  assert.equal(dir.tree['sm64_save_file.bin'], 'played')
  assert.equal(dir.tree['baserom.us.z64'], undefined)
}

{ // visibility is enforced by the host: who sees the game, and whose packets reach it
  const rooms = new Map() // name -> device -> handler
  const hyperFor = (device) => ({
    room (name, fn) {
      const members = rooms.get(name) || new Map()
      rooms.set(name, members)
      const event = (from, type, data) => ({ type, device: from, identity: 'id-' + from, data })
      for (const [other, theirs] of members) { queueMicrotask(() => { theirs(event(device, 'join')); fn(event(other, 'join')) }) }
      members.set(device, fn)
      return {
        joined: Promise.resolve(),
        send: async (data, to) => { for (const [other, theirs] of members) if (other !== device && (!to || to === other)) theirs(event(device, 'message', data)) },
        leave: () => members.delete(device)
      }
    }
  })
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10))
  const player = (device, friends = []) => {
    const got = []
    const net = lobby({ hyper: hyperFor(device), build: '1', name: () => device, friends: new Set(friends), on: { packet: (peer, d) => got.push([peer, d[0]]), join: () => {}, popup: () => {} } })
    return { net, got }
  }
  const host = player('host', ['id-pal'])
  const pal = player('pal')
  const other = player('other')
  for (const p of [host, pal, other]) await p.net.enter()
  await tick()
  const sees = (p) => p.net.games().map((g) => g.label)

  host.net.host(FRIENDS, 16, 'Mario')
  await tick()
  assert.deepEqual(sees(pal), ['Friend']) // labelled so even if the guest hasn't allowed their contacts
  assert.deepEqual(sees(other), [])
  pal.net.join(0)
  await tick()
  pal.net.send(0, Uint8Array.of(7))
  const gameRoom = [...rooms.keys()].find((n) => n !== 'lobby')
  hyperFor('sneak').room(gameRoom, () => {}).send(Uint8Array.of(9), 'host') // knows the room's name, isn't allowed
  await tick()
  assert.deepEqual(host.got, [[1, 7]])

  host.net.host(INVITE, 16, 'Mario') // settings applied: the friend is no longer in
  await tick()
  assert.deepEqual(sees(pal), [])
  host.net.people()
  host.net.invite([...rooms.get('lobby').keys()].filter((d) => d !== 'host').indexOf('other'))
  await tick()
  assert.deepEqual(sees(other), ['Invited'])

  host.net.host(PUBLIC, 16, 'Mario')
  await tick()
  assert.equal(sees(pal).length, 1)
  host.net.close()
  await tick()
  assert.deepEqual(sees(other), [])
}

console.log('ok')
