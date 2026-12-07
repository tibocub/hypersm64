// Lobby and packets over HyperBrowser's live rooms. No DOM here: the page reads `games` and `hosting` and redraws on `change`.
// Players are peers as the game sees them: the host is 0, guests are 1, 2, ... in the order they joined.
export const MAX_PLAYERS = 16

const encode = (m) => new TextEncoder().encode(JSON.stringify(m))
const decode = (d) => { try { return JSON.parse(new TextDecoder().decode(d)) } catch (e) { return null } }
const text = (v) => typeof v === 'string' ? v.slice(0, 24) : ''
const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('')
const validGame = (m) => !!m && /^[a-f0-9]{12}$/.test(m.id) && typeof m.build === 'string' && Number.isInteger(m.players) && m.players >= 1 && m.players <= MAX_PLAYERS

// hyper: window.hyper. on: { change(), say(text), play({ role: 'host' | 'guest', net }) }
// net: { send(peer, bytes), started(deliver) }: the page gives `deliver(peer, bytes)` to the game once it runs.
export function lobby ({ hyper, build, name, on }) {
  const games = new Map() // host device -> { id, name, players, build }
  let room = null
  let hosting = null // { game, peers: Map device -> peer, room }
  let joined = null // { host, game, room }
  let deliver = null
  const early = []

  const quiet = (p) => p.catch((e) => on.say(e.message || String(e)))
  const send = (m, to) => quiet(room.send(encode(m), to))
  const offer = (to) => { if (hosting) send({ t: 'game', ...hosting.game, players: hosting.peers.size + 1 }, to) }

  function heard (e) {
    if (e.type === 'leave') { games.delete(e.device); on.change(); return }
    if (e.type === 'join') { offer(e.device); on.change(); return }
    const m = decode(e.data)
    if (!m) return
    if (m.t === 'game' && validGame(m)) games.set(e.device, { ...m, name: text(m.name) })
    if (m.t === 'closed') games.delete(e.device)
    on.change()
  }

  async function open () {
    if (room) return
    room = hyper.room('lobby', heard)
    try { await room.joined } catch (e) { room = null; throw e }
    on.change()
  }

  // The game's own room: guests are peers in the order they arrive.
  async function gameRoom (id, onMessage, onLeave) {
    const r = hyper.room('game-' + id, (e) => {
      if (e.type === 'message' && e.data.length) onMessage(e.device, e.data)
      if (e.type === 'leave') onLeave(e.device)
    })
    await r.joined
    return r
  }

  // the host numbers guests as they first speak; a guest knows only the host
  function peerOf (device) {
    if (joined) return device === joined.host ? 0 : -1
    if (!hosting.peers.has(device)) {
      if (hosting.peers.size >= MAX_PLAYERS - 1) return -1
      hosting.peers.set(device, hosting.next++)
    }
    return hosting.peers.get(device)
  }

  function receive (device, data) {
    const peer = peerOf(device)
    if (peer < 0) return
    if (deliver) deliver(peer, data)
    else if (early.length < 4096) early.push([peer, data]) // before the game runs
    if (hosting) { offer(); on.change() }
  }

  const net = () => ({
    send: (peer, data) => {
      const r = hosting ? hosting.room : joined.room
      const device = hosting ? [...hosting.peers].find(([, p]) => p === peer)?.[0] : joined.host
      if (device) r.send(data, device).catch(() => {}) // a lost packet is the game's to resend
    },
    started: (d) => { deliver = d; for (const [peer, data] of early.splice(0)) d(peer, data) }
  })

  async function host () {
    await open()
    const game = { id: random(6), build, name: text(name()) }
    hosting = { game, peers: new Map(), next: 1 }
    hosting.room = await gameRoom(game.id, receive, (device) => { hosting.peers.delete(device); offer(); on.change() })
    offer()
    on.play({ role: 'host', net: net() })
  }

  async function join (device) {
    const game = games.get(device)
    if (!game) throw new Error('That game is gone.')
    if (game.build !== build) throw new Error('That game runs another version of this app. Reload both.')
    joined = { host: device, game }
    joined.room = await gameRoom(game.id, receive, () => {})
    on.play({ role: 'guest', net: net() })
  }

  return {
    games,
    get hosting () { return hosting },
    get open () { return !!room },
    enter: open,
    host,
    join,
    rename: () => offer()
  }
}
