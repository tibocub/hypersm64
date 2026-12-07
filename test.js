// node test.js: the folder's copy in and out, on stand-ins for the engine's memory and the picked folder.
import assert from 'assert/strict'
import { load, clear, mirror } from './web/folder.js'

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

console.log('ok')
