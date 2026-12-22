const net = require('net')
const path = require('path')
const crypto = require('crypto')

const DISCORD_CLIENT_ID = '1584426880352919685'
const LARGE_IMAGE_KEY = 'kantora_logo'
const LARGE_IMAGE_TEXT = 'Kantora by Hizoka'
const WEBSITE_URL = 'https://karaokstudio.vercel.app'

const OP_HANDSHAKE = 0
const OP_FRAME = 1
const OP_CLOSE = 2
const OP_PING = 3
const OP_PONG = 4

function truncate(str, max = 128) {
  const clean = String(str || '').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}

function padMin(str, fallback) {
  const clean = truncate(str, 128)
  return clean.length >= 2 ? clean : fallback
}

function encodePacket(op, data) {
  const payload = Buffer.from(JSON.stringify(data), 'utf8')
  const header = Buffer.alloc(8)
  header.writeInt32LE(op, 0)
  header.writeInt32LE(payload.length, 4)
  return Buffer.concat([header, payload])
}

function getIpcPaths() {
  const paths = []
  if (process.platform === 'win32') {
    for (let i = 0; i < 10; i += 1) {
      paths.push(`\\\\?\\pipe\\discord-ipc-${i}`)
    }
    return paths
  }

  const dirs = [
    process.env.XDG_RUNTIME_DIR,
    process.env.TMPDIR,
    process.env.TMP,
    process.env.TEMP,
    '/tmp',
  ].filter(Boolean)

  const uniqueDirs = [...new Set(dirs)]
  for (const dir of uniqueDirs) {
    for (let i = 0; i < 10; i += 1) {
      paths.push(path.join(dir, `discord-ipc-${i}`))
      paths.push(path.join(dir, 'app', 'com.discordapp.Discord', `discord-ipc-${i}`))
      paths.push(path.join(dir, 'snap.discord', `discord-ipc-${i}`))
    }
  }
  return paths
}

class KantoraDiscordRPC {
  constructor(clientId = DISCORD_CLIENT_ID) {
    this.clientId = clientId
    this.enabled = true
    this.socket = null
    this.ready = false
    this.connecting = false
    this.destroyed = false
    this.reconnectTimer = null
    this.recvBuffer = Buffer.alloc(0)
    this.sessionStartSec = Math.floor(Date.now() / 1000)
    this.lastPayload = null
  }

  start() {
    this.destroyed = false
    if (!this.enabled) return
    this._connect()
  }

  setEnabled(flag) {
    const next = Boolean(flag)
    if (this.enabled === next) return
    this.enabled = next
    if (!this.enabled) {
      this._clearReconnect()
      this._clearAndDisconnect()
    } else if (!this.destroyed) {
      this._connect()
    }
  }

  updatePresence(payload = null) {
    this.lastPayload = payload
    if (!this.enabled || this.destroyed) return
    if (!this.ready || !this.socket) {
      if (!this.connecting) this._connect()
      return
    }
    this._sendActivity(payload)
  }

  destroy() {
    this.destroyed = true
    this._clearReconnect()
    this._clearAndDisconnect()
  }

  _clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  _scheduleReconnect() {
    if (this.destroyed || !this.enabled || this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this._connect()
    }, 15000)
  }

  _clearAndDisconnect() {
    const sock = this.socket
    this.socket = null
    this.ready = false
    this.connecting = false
    this.recvBuffer = Buffer.alloc(0)
    if (sock && !sock.destroyed) {
      try {
        sock.write(
          encodePacket(OP_FRAME, {
            cmd: 'SET_ACTIVITY',
            args: { pid: process.pid, activity: null },
            nonce: crypto.randomUUID(),
          })
        )
      } catch {}
      try {
        sock.end()
      } catch {}
      try {
        sock.destroy()
      } catch {}
    }
  }

  _connect() {
    if (this.destroyed || !this.enabled || this.connecting || this.ready) return
    this.connecting = true
    const candidates = getIpcPaths()

    const tryNext = (idx) => {
      if (this.destroyed || !this.enabled) {
        this.connecting = false
        return
      }
      if (idx >= candidates.length) {
        this.connecting = false
        this._scheduleReconnect()
        return
      }

      const ipcPath = candidates[idx]
      const sock = net.createConnection(ipcPath)
      let opened = false

      sock.once('connect', () => {
        opened = true
        this.socket = sock
        this.recvBuffer = Buffer.alloc(0)
        try {
          sock.write(encodePacket(OP_HANDSHAKE, { v: 1, client_id: this.clientId }))
        } catch {
          sock.destroy()
        }
      })

      sock.on('data', (chunk) => {
        this._onData(sock, chunk)
      })

      sock.once('error', () => {
        if (!opened) {
          sock.destroy()
          tryNext(idx + 1)
        }
      })

      sock.once('close', () => {
        if (opened) {
          if (this.socket === sock) {
            this.socket = null
            this.ready = false
            this.connecting = false
            this.recvBuffer = Buffer.alloc(0)
          }
          this._scheduleReconnect()
        }
      })
    }

    tryNext(0)
  }

  _onData(sock, chunk) {
    this.recvBuffer = Buffer.concat([this.recvBuffer, chunk])
    while (this.recvBuffer.length >= 8) {
      const op = this.recvBuffer.readInt32LE(0)
      const len = this.recvBuffer.readInt32LE(4)
      if (len < 0 || len > 1024 * 1024) {
        sock.destroy()
        return
      }
      if (this.recvBuffer.length < 8 + len) break

      const raw = this.recvBuffer.subarray(8, 8 + len).toString('utf8')
      this.recvBuffer = this.recvBuffer.subarray(8 + len)

      let msg = null
      try {
        msg = JSON.parse(raw)
      } catch {
        continue
      }

      if (op === OP_PING) {
        try {
          sock.write(encodePacket(OP_PONG, msg || {}))
        } catch {}
      } else if (op === OP_CLOSE) {
        sock.destroy()
        return
      } else if (op === OP_FRAME && msg?.cmd === 'DISPATCH' && msg?.evt === 'READY') {
        this.ready = true
        this.connecting = false
        this._sendActivity(this.lastPayload)
      }
    }
  }

  _buildActivity(payload) {
    const base = {
      assets: {
        large_image: LARGE_IMAGE_KEY,
        large_text: LARGE_IMAGE_TEXT,
      },
      buttons: [{ label: 'Descargar Kantora', url: WEBSITE_URL }],
      instance: false,
    }

    if (payload && payload.title) {
      const title = padMin(payload.title, 'Kantora')
      const artist = truncate(payload.artist || '', 72)
      const statusLabel = payload.playing
        ? payload.isKaraoke
          ? 'Modo Karaoke'
          : 'Cantando'
        : 'En pausa'
      const stateText = artist ? `${artist} · ${statusLabel}` : statusLabel

      const activity = {
        ...base,
        details: title,
        state: padMin(stateText, 'Kantora'),
      }

      const nowSec = Math.floor(Date.now() / 1000)
      const dur = Number(payload.duration) || 0
      const cur = Math.max(0, Number(payload.currentTime) || 0)
      if (payload.playing && dur > 5 && cur < dur) {
        activity.timestamps = {
          start: Math.max(1, Math.floor(nowSec - cur)),
          end: Math.floor(nowSec + Math.max(1, dur - cur)),
        }
      } else {
        activity.timestamps = { start: this.sessionStartSec }
      }
      return activity
    }

    return {
      ...base,
      details: 'Buscando qué cantar',
      timestamps: { start: this.sessionStartSec },
    }
  }

  _sendActivity(payload) {
    if (!this.socket || this.socket.destroyed || !this.ready) return
    const activity = this._buildActivity(payload)
    try {
      this.socket.write(
        encodePacket(OP_FRAME, {
          cmd: 'SET_ACTIVITY',
          args: {
            pid: process.pid,
            activity,
          },
          nonce: crypto.randomUUID(),
        })
      )
    } catch {}
  }
}

module.exports = { KantoraDiscordRPC, DISCORD_CLIENT_ID }
