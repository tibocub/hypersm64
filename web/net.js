// Lobby and packets over HyperBrowser's live rooms. No DOM here: the game's menus ask for lists and rows by index.
// Players are peers as the game sees them: the host is 0, guests are 1, 2, ... in the order they joined.
export const MAX_PLAYERS = 16
export const FRIENDS = 0
export const PUBLIC = 1
export const INVITE = 2

const encode = (m) => new TextEncoder().encode(JSON.stringify(m))
const decode = (d) => { try { return JSON.parse(new TextDecoder().decode(d)) } catch (e) { return null } }
const text = (v) => typeof v === 'string' ? v.slice(0, 24) : ''
const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')
const count = (v) => Number.isInteger(v) && v >= 1 && v <= MAX_PLAYERS
const validGame = (m) => /^[a-f0-9]{12}$/.test(m.id) && typeof m.build === 'string' && count(m.players) && count(m.max)

// hyper: window.hyper. name(): ours. friends: a Set of identity keys the page keeps up to date.
// on: { packet(peer, bytes), join() (we are in a game's room: connect), popup(text) }
export function lobby ({ hyper, build, name, friends, on }) {
  const peers = new Map() // device -> { identity, name, game }
  let room = null
  let hosting = null // { id, visibility, max, name, guests: Map device -> peer, next, invited: Set identity, told: Set device, room }
  let joined = null // { host, room }
  let listed = [] // the devices of the rows last given to the game

  const quiet = (p) => p.catch((e) => on.popup(e.message || String(e)))
  const send = (m, to) => quiet(room.send(encode(m), to))

  // Who may see the game and play in it. Only the host decides: what a guest's page believes doesn't matter.
  function allowed (device) {
    if (hosting.visibility === PUBLIC) return true
    const id = peers.get(device)?.identity
    return !!id && (hosting.invited.has(id) || (hosting.visibility === FRIENDS && friends.has(id)))
  }

  function offer (device) {
    if (!hosting) return
    if (allowed(device)) {
      hosting.told.add(device)
      send({ t: 'game', id: hosting.id, build, name: hosting.name, players: hosting.guests.size + 1, max: hosting.max, friends: hosting.visibility === FRIENDS, invited: hosting.invited.has(peers.get(device)?.identity) }, device)
    } else if (hosting.told.delete(device)) send({ t: 'closed' }, device)
  }

  const offerAll = () => { for (const device of peers.keys()) offer(device) }

  function heard (e) {
    if (e.type === 'leave') { peers.delete(e.device); hosting?.told.delete(e.device); return }
    const peer = peers.get(e.device) || { identity: null, name: '', game: null }
    peers.set(e.device, peer)
    const learned = !!e.identity && !peer.identity // it is null for a moment after a peer connects
    peer.identity = e.identity || peer.identity
    if (e.type === 'join') { send({ t: 'hi', name: text(name()) }, e.device); offer(e.device); return }
    const m = decode(e.data)
    if (m?.t === 'hi') peer.name = text(m.name)
    if (m?.t === 'game' && validGame(m)) { peer.game = { ...m, name: text(m.name) }; peer.name = peer.game.name }
    if (m?.t === 'closed') peer.game = null
    if (m?.t === 'invite' && peer.game) on.popup((peer.game.name || 'Someone') + ' invites you to play: see Join.')
    if (learned) offer(e.device)
  }

  async function enter () {
    if (room) return
    room = hyper.room('lobby', heard)
    try { await room.joined } catch (e) { room = null; throw e }
  }

  function gameRoom (id) {
    const r = hyper.room('game-' + id, (e) => {
      if (e.type === 'message' && e.data.length) receive(e.device, e.data)
      if (e.type === 'leave' && hosting?.guests.delete(e.device)) offerAll()
    })
    return r
  }

  function receive (device, data) {
    if (joined) { if (device === joined.host) on.packet(0, data); return }
    if (!hosting) return
    if (!hosting.guests.has(device)) {
      if (!allowed(device) || hosting.guests.size >= hosting.max - 1) return
      hosting.guests.set(device, hosting.next++)
      offerAll()
    }
    on.packet(hosting.guests.get(device), data)
  }

  // Called when the game starts hosting, and again when its host settings are applied.
  function host (visibility, max, hostName) {
    if (!room) return on.popup('Not connected: others can’t see your game.')
    if (max < 2) return close()
    const settings = { visibility, max: Math.min(max, MAX_PLAYERS), name: text(hostName) }
    if (hosting) {
      Object.assign(hosting, settings)
      for (const device of hosting.guests.keys()) if (!allowed(device)) hosting.guests.delete(device)
      return offerAll()
    }
    const id = random(6)
    const mine = hosting = { id, ...settings, guests: new Map(), next: 1, invited: new Set(), told: new Set(), room: gameRoom(id) }
    quiet(mine.room.joined.then(() => { if (hosting === mine) offerAll() }))
  }

  function close () {
    const old = (hosting || joined)?.room
    if (hosting) for (const device of hosting.told) send({ t: 'closed' }, device)
    hosting = joined = null
    if (old) setTimeout(() => old.leave(), 500) // let the game's goodbye leave first
  }

  function games () {
    listed = []
    const rows = []
    for (const [device, { identity, game }] of peers) {
      if (!game) continue
      listed.push(device)
      rows.push({
        name: game.name || 'Someone',
        label: game.build !== build ? 'Other version' : game.invited ? 'Invited' : game.friends || friends.has(identity) ? 'Friend' : 'Public',
        info: game.players + '/' + game.max,
        disabled: game.build !== build || game.players >= game.max
      })
    }
    return rows
  }

  function join (index) {
    const device = listed[index]
    const game = peers.get(device)?.game
    if (!game) return on.popup('That game is gone.')
    if (hosting || joined) return
    const mine = joined = { host: device, room: gameRoom(game.id) }
    quiet(mine.room.joined.then(() => { if (joined === mine) on.join() }, (e) => { if (joined === mine) joined = null; throw e }))
  }

  function people () {
    listed = [...peers.keys()]
    return [...peers.values()].map((p) => ({
      name: p.name || p.identity?.slice(0, 6) || '…',
      label: friends.has(p.identity) ? 'Friend' : '',
      info: hosting?.invited.has(p.identity) ? 'Invited' : '',
      disabled: !p.identity
    }))
  }

  function invite (index) {
    const device = listed[index]
    const id = peers.get(device)?.identity
    if (!hosting || !id) return
    hosting.invited.add(id)
    offer(device)
    send({ t: 'invite' }, device)
    on.popup('Invitation sent.')
  }

  return {
    enter,
    host,
    close,
    games,
    join,
    people,
    invite,
    send: (peer, data) => {
      const r = (hosting || joined)?.room
      const device = hosting ? [...hosting.guests].find(([, p]) => p === peer)?.[0] : joined?.host
      if (device) r.send(data, device).catch(() => {}) // a lost packet is the game's to resend
    }
  }
}
