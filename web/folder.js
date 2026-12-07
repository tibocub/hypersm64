// The player's game folder: roms/, mods/, saves/. It is a plain folder, so HyperBrowser's Files app can link it to a
// space to sync it between their devices. The engine only sees its own memory: files go in before it starts, and
// saves come back out while it runs.
const DIRS = ['roms', 'mods', 'saves']
const SAVED = ['sm64_save_file.bin', 'sm64config.txt', 'sav'] // in the engine's /save: saves, settings, mods' saves

function handles (mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('hypersm64', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('handles')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('handles', mode)
      const req = run(tx.objectStore('handles'))
      tx.oncomplete = () => { open.result.close(); resolve(req.result) }
      tx.onerror = () => reject(tx.error)
    }
  })
}

async function use (handle) {
  for (const name of DIRS) await handle.getDirectoryHandle(name, { create: true })
  return handle
}

// The folder picked before, if we may still use it. { state: '' | 'ok' | 'lost', root }
export async function restore () {
  const handle = await handles('readonly', (s) => s.get('root'))
  if (!handle) return { state: '', root: null }
  try {
    if (handle.queryPermission && await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') return { state: 'lost', root: null }
    return { state: 'ok', root: await use(handle) }
  } catch (e) {
    return { state: 'lost', root: null } // removed in HyperBrowser's Configuration, or the folder is gone
  }
}

export async function pick () {
  const root = await use(await window.showDirectoryPicker({ mode: 'readwrite', id: 'hypersm64' }))
  await handles('readwrite', (s) => s.put(root, 'root'))
  return root
}

// Every file under a directory: [{ path, handle }]. Dot names are not the player's (SwarmFS's trash and ignore list).
export async function walk (dir, prefix = '') {
  const out = []
  for await (const [name, handle] of dir.entries()) {
    if (name.startsWith('.')) continue
    if (handle.kind === 'directory') out.push(...await walk(handle, prefix + name + '/'))
    else out.push({ path: prefix + name, handle })
  }
  return out
}

const bytes = async (handle) => new Uint8Array(await (await handle.getFile()).arrayBuffer())

export async function write (dir, path, data) {
  const parts = path.split('/')
  const name = parts.pop()
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true })
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
  await w.write(data)
  await w.close()
}

// Copies a directory of the folder into the engine's memory; the paths written.
export async function load (FS, dir, to) {
  const files = await walk(dir)
  for (const { path, handle } of files) {
    const full = to + '/' + path
    FS.mkdirTree(full.slice(0, full.lastIndexOf('/')))
    FS.writeFile(full, await bytes(handle))
  }
  return files.map((f) => f.path)
}

// Removes what is under a directory of the engine's memory, so a mod taken out of the folder is gone.
export function clear (FS, dir) {
  if (!FS.analyzePath(dir).exists) return
  for (const name of FS.readdir(dir)) {
    if (name === '.' || name === '..') continue
    const full = dir + '/' + name
    if (FS.isDir(FS.stat(full).mode)) { clear(FS, full); FS.rmdir(full) } else FS.unlink(full)
  }
}

function stamps (FS, root) {
  const out = new Map()
  const add = (path) => {
    if (!FS.analyzePath(root + '/' + path).exists) return
    const s = FS.stat(root + '/' + path)
    if (!FS.isDir(s.mode)) { out.set(path, s.size + ':' + s.mtime.getTime()); return }
    for (const name of FS.readdir(root + '/' + path)) if (name !== '.' && name !== '..') add(path + '/' + name)
  }
  SAVED.forEach(add)
  return out
}

// Brings the folder's saves into the engine's `root` (the folder wins), and returns the function that writes back what
// changed since. A save the engine has and the folder doesn't (made before the folder was picked) is written out too.
export async function mirror (FS, dir, root) {
  const loaded = await load(FS, dir, root)
  const known = new Map([...stamps(FS, root)].filter(([p]) => loaded.includes(p)))
  let queue = Promise.resolve()
  return () => {
    const changed = [...stamps(FS, root)].filter(([p, s]) => known.get(p) !== s).map(([p, s]) => [p, s, FS.readFile(root + '/' + p)])
    queue = queue.catch(() => {}).then(async () => {
      for (const [path, stamp, data] of changed) { await write(dir, path, data); known.set(path, stamp) }
    })
    return queue
  }
}
