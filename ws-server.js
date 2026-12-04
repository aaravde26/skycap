'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 256 * 1024;

const OPEN = 1;
const CLOSED = 3;

function encodeFrame(opcode, payloadBuffer) {
  const payload = Buffer.isBuffer(payloadBuffer)
    ? payloadBuffer
    : Buffer.from(String(payloadBuffer || ''), 'utf8');
  const len = payload.length;

  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
}

class WSClient extends EventEmitter {
  constructor(socket, req) {
    super();
    this.socket = socket;
    this.req = req;
    this.readyState = OPEN;
    this.isAlive = true;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOpcode = null;

    socket.setNoDelay(true);

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._cleanup());
    socket.on('end', () => this._cleanup());
    socket.on('error', (err) => {
      if (this.listenerCount('error') > 0) {
        this.emit('error', err);
      }
      this._cleanup();
    });
  }

  send(data) {
    if (this.readyState !== OPEN || this.socket.destroyed) return false;
    try {
      const text = typeof data === 'string' ? data : JSON.stringify(data);
      this.socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8')));
      return true;
    } catch {
      this._cleanup();
      return false;
    }
  }

  ping() {
    if (this.readyState !== OPEN || this.socket.destroyed) return;
    try {
      this.socket.write(encodeFrame(0x9, Buffer.alloc(0)));
    } catch {
      this._cleanup();
    }
  }

  close(code = 1000, reason = '') {
    if (this.readyState !== OPEN) return;
    const reasonBuf = Buffer.from(String(reason), 'utf8').subarray(0, 120);
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    try {
      if (!this.socket.destroyed) {
        this.socket.write(encodeFrame(0x8, payload));
        this.socket.end();
      }
    } catch {
      // Ignore write errors during shutdown
    }
    this._cleanup();
  }

  _cleanup() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    if (!this.socket.destroyed) {
      this.socket.destroy();
    }
    this.emit('close');
  }

  _onData(chunk) {
    if (this.readyState !== OPEN) return;
    this._buffer = Buffer.concat([this._buffer, chunk]);

    while (this._buffer.length >= 2) {
      const b0 = this._buffer[0];
      const b1 = this._buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buffer.length < 4) return;
        payloadLen = this._buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return;
        const bigLen = this._buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close(1009, 'Message too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Message too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const frameLen = offset + maskLen + payloadLen;
      if (this._buffer.length < frameLen) return;

      const payload = Buffer.allocUnsafe(payloadLen);
      if (masked) {
        const mask = this._buffer.subarray(offset, offset + 4);
        const raw = this._buffer.subarray(offset + 4, frameLen);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw[i] ^ mask[i & 3];
        }
      } else {
        this._buffer.copy(payload, 0, offset, frameLen);
      }

      this._buffer = this._buffer.subarray(frameLen);
      this._handleFrame(fin, opcode, payload);
      if (this.readyState !== OPEN) return;
    }
  }

  _handleFrame(fin, opcode, payload) {
    if (opcode === 0x8) {
      // Close frame
      this.close(1000);
      return;
    }
    if (opcode === 0x9) {
      // Ping -> Pong
      this.isAlive = true;
      if (this.readyState === OPEN && !this.socket.destroyed) {
        try {
          this.socket.write(encodeFrame(0xa, payload));
        } catch {
          this._cleanup();
        }
      }
      return;
    }
    if (opcode === 0xa) {
      // Pong
      this.isAlive = true;
      return;
    }

    if (opcode === 0x1 || opcode === 0x2) {
      if (fin) {
        this.emit('message', opcode === 0x1 ? payload.toString('utf8') : payload);
      } else {
        this._fragmentOpcode = opcode;
        this._fragments = [payload];
      }
      return;
    }

    if (opcode === 0x0 && this._fragmentOpcode !== null) {
      this._fragments.push(payload);
      const totalSize = this._fragments.reduce((sum, b) => sum + b.length, 0);
      if (totalSize > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Message too large');
        return;
      }
      if (fin) {
        const combined = Buffer.concat(this._fragments);
        const op = this._fragmentOpcode;
        this._fragments = [];
        this._fragmentOpcode = null;
        this.emit('message', op === 0x1 ? combined.toString('utf8') : combined);
      }
    }
  }
}

class WSServer extends EventEmitter {
  constructor(httpServer, options = {}) {
    super();
    this.clients = new Set();
    this.heartbeatMs = options.heartbeatMs || 25000;

    httpServer.on('upgrade', (req, socket) => this._handleUpgrade(req, socket));

    this._heartbeatTimer = setInterval(() => {
      for (const client of this.clients) {
        if (!client.isAlive) {
          client.close(1001, 'Heartbeat timeout');
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
    }, this.heartbeatMs);
    if (this._heartbeatTimer.unref) this._heartbeatTimer.unref();
  }

  _handleUpgrade(req, socket) {
    const upgrade = String(req.headers['upgrade'] || '').toLowerCase();
    const key = req.headers['sec-websocket-key'];
    if (upgrade !== 'websocket' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const acceptKey = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ];
    socket.write(headers.join('\r\n'));

    const client = new WSClient(socket, req);
    this.clients.add(client);
    client.on('close', () => {
      this.clients.delete(client);
    });
    this.emit('connection', client, req);
  }

  broadcast(data, filterFn = null) {
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    for (const client of this.clients) {
      if (client.readyState !== OPEN) continue;
      if (filterFn && !filterFn(client)) continue;
      client.send(text);
    }
  }

  close() {
    clearInterval(this._heartbeatTimer);
    for (const client of this.clients) {
      client.close(1001, 'Server shutting down');
    }
    this.clients.clear();
  }
}

module.exports = { WSServer, WSClient, OPEN, CLOSED };
