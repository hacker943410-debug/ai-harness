import {createHash, timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';

const maxMessage = 2 * 1024 * 1024;
const magic = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(opcode, body) {
 const header = Buffer.alloc(body.length < 126 ? 2 : body.length < 65536 ? 4 : 10);
 header[0] = 128 | opcode;
 if (header.length === 2) header[1] = body.length;
 else if (header.length === 4) {
  header[1] = 126;
  header.writeUInt16BE(body.length, 2);
 } else {
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(body.length), 2);
 }
 return Buffer.concat([header, body]);
}

// The official TUI is the only client. This listener has no HTTP routes.
export async function openLocalSessionSocket(token, {onMessage, onClose}) {
 const secret = Buffer.from('Bearer ' + token);
 let peer, admitted = false, closed = false;
 const server = createServer((_, response)=>response.writeHead(404).end());
 server.maxConnections = 4;
 server.requestTimeout = 8000;
 server.headersTimeout = 8000;
 server.on('upgrade', (request, socket, head)=>{
  const credentials = Buffer.from(request.headers.authorization ?? '');
  const key = request.headers['sec-websocket-key'];
  if (admitted || request.url !== '/' || request.method !== 'GET' ||
      request.headers.upgrade?.toLowerCase() !== 'websocket' ||
      request.headers['sec-websocket-version'] !== '13' ||
      typeof key !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
      credentials.length !== secret.length || !timingSafeEqual(secret, credentials)) {
   socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
   return;
  }
  admitted = true;
  peer = socket;
  socket.setNoDelay(true);
  const accept = createHash('sha1').update(key + magic).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');

  let pending = Buffer.alloc(0), fragments = [], fragmentBytes = 0;
  function receive(chunk) {
   if (pending.length + chunk.length > maxMessage + 14) return socket.destroy();
   pending = Buffer.concat([pending, chunk]);
   try {
    while (pending.length >= 2) {
     const fin = (pending[0] & 128) !== 0, opcode = pending[0] & 15;
     let size = pending[1] & 127, at = 2;
     if ((pending[0] & 112) || !(pending[1] & 128)) throw Error();
     if (size === 126) {
      if (pending.length < 4) return;
      size = pending.readUInt16BE(2);
      at = 4;
     } else if (size === 127) {
      if (pending.length < 10) return;
      const large = pending.readBigUInt64BE(2);
      if (large > BigInt(maxMessage)) throw Error();
      size = Number(large);
      at = 10;
     }
     if (opcode >= 8 && (!fin || size > 125)) throw Error();
     if (pending.length < at + 4 + size) return;
     const body = Buffer.from(pending.subarray(at + 4, at + 4 + size));
     for (let i = 0; i < size; i++) body[i] ^= pending[at + (i % 4)];
     pending = pending.subarray(at + 4 + size);
     if (opcode === 8) { socket.end(frame(8, body)); return; }
     if (opcode === 9) { socket.write(frame(10, body)); continue; }
     if (opcode === 10) continue;
     if (!(opcode === (fragments.length ? 0 : 1)) || fragmentBytes + size > maxMessage) throw Error();
     fragments.push(body);
     fragmentBytes += size;
     if (fin) {
      const message = new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(fragments));
      fragments = [];
      fragmentBytes = 0;
      onMessage(JSON.parse(message));
     }
    }
   } catch {
    socket.destroy();
   }
  }
  socket.on('data', receive);
  socket.on('error', ()=>socket.destroy());
  socket.once('close', onClose);
  if (head.length) receive(head);
 });
 await new Promise((resolve, reject)=>{
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
 });
 return {
  url: 'ws://127.0.0.1:' + server.address().port,
  send(message) {
   const payload = Buffer.from(JSON.stringify(message));
   if (!peer || peer.destroyed || payload.length > maxMessage || peer.writableLength > maxMessage) {
    throw Error('VERIFIED_CODEX_SESSION_TRANSPORT_CLOSED');
   }
   peer.write(frame(1, payload));
  },
  close() {
   if (closed) return;
   closed = true;
   peer?.destroy();
   server.closeAllConnections();
   server.close();
  },
 };
}
