import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { WebSocketServer, WebSocket } from 'ws';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const relayTypes = new Set(['offer', 'answer', 'candidate', 'stop']);
const discoveryPort = 37_021;

function getLanAddresses() {
  const addresses = [];
  for (const networkInterfaces of Object.values(os.networkInterfaces())) {
    for (const address of networkInterfaces ?? []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      const ip = address.address.split('.').reduce((value, part) => (value << 8) | Number(part), 0) >>> 0;
      const mask = address.netmask.split('.').reduce((value, part) => (value << 8) | Number(part), 0) >>> 0;
      const broadcast = ((ip & mask) | (~mask >>> 0)) >>> 0;
      addresses.push({
        host: address.address,
        broadcast: [24, 16, 8, 0].map((shift) => (broadcast >>> shift) & 255).join('.'),
      });
    }
  }
  return addresses;
}

function getLanAddress() {
  return getLanAddresses()[0]?.host ?? 'localhost';
}

export async function startMiroServer({ port = Number(process.env.PORT) || 3000, host = '0.0.0.0', enableDiscovery = false } = {}) {
  const app = express();
  const server = createServer(app);
  const socketServer = new WebSocketServer({ server });
  const rooms = new Map();
  const publicOrigin = process.env.MIRO_PUBLIC_ORIGIN ? new URL(process.env.MIRO_PUBLIC_ORIGIN).origin : null;
  const discoverySocket = enableDiscovery ? dgram.createSocket({ type: 'udp4', reuseAddr: true }) : null;
  let receiverRoom;

  app.use(express.static(path.join(projectRoot, 'public')));

  app.get('/api/health', (request, response) => response.json({ ok: true }));

  app.get('/download/android', (request, response) => {
    const apkPath = path.join(projectRoot, 'public', 'download', 'miro-android.apk');
    response.download(apkPath, 'miro-android.apk', (error) => {
      if (error && !response.headersSent) response.status(404).send('APK Android indisponible.');
    });
  });

  app.get('/download/linux', (request, response) => {
    response.redirect(302, 'https://github.com/justehien55-cmyk/miro-screen-share/releases/latest/download/MIRO-1.2.0.AppImage');
  });

  app.get('/download/windows', (request, response) => {
    response.redirect(302, 'https://github.com/justehien55-cmyk/miro-screen-share/releases/latest/download/MIRO%20Setup%201.2.0.exe');
  });

  app.get('/api/connection-info', (request, response) => {
    if (request.query.mode === 'local') {
      const forwardedHost = request.get('host') ?? request.hostname;
      const hostname = forwardedHost.split(':')[0];
      const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';
      const isPrivateIpv4 = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(hostname);
      if (!isLocalhost && !isPrivateIpv4) {
        response.status(409).json({ error: 'Pour le mode hors-ligne, lancez MIRO sur le PC connecté au même point d’accès que le téléphone.' });
        return;
      }
      const currentPort = server.address()?.port ?? port;
      const hostWithPort = isLocalhost ? `${getLanAddress()}:${currentPort}` : forwardedHost;
      const protocol = isLocalhost ? 'http' : request.protocol;
      response.json({ phoneOrigin: `${protocol}://${hostWithPort}` });
      return;
    }

    if (publicOrigin) {
      response.json({ phoneOrigin: publicOrigin });
      return;
    }

    const forwardedHost = request.get('x-forwarded-host') ?? request.get('host') ?? request.hostname;
    const hostname = forwardedHost.split(':')[0];
    const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';
    if (!isLocalhost && request.get('referer')) {
      try {
        response.json({ phoneOrigin: new URL(request.get('referer')).origin });
        return;
      } catch {}
    }

    const protocol = request.get('x-forwarded-proto')?.split(',')[0] ?? request.protocol;
    const hostWithPort = isLocalhost ? `${getLanAddress()}:${server.address()?.port ?? port}` : forwardedHost;
    response.json({ phoneOrigin: `${protocol}://${hostWithPort}` });
  });

  app.get('/api/qr', async (request, response) => {
    const text = String(request.query.text ?? '');
    if (!text || text.length > 500) return response.status(400).json({ error: 'Invalid QR content' });

    try {
      const dataUrl = await QRCode.toDataURL(text, {
        width: 240,
        margin: 1,
        color: { dark: '#172522', light: '#ffffff' },
      });
      response.json({ dataUrl });
    } catch {
      response.status(500).json({ error: 'QR generation failed' });
    }
  });

  socketServer.on('connection', (socket) => {
    let roomId;
    let role;
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });

    socket.on('message', (rawMessage) => {
      let message;
      try {
        message = JSON.parse(rawMessage.toString());
      } catch {
        return;
      }

      if (message.type === 'join') {
        if (roomId || !/^[a-zA-Z0-9_-]{6,32}$/.test(message.room) || !['receiver', 'sender'].includes(message.role)) {
          socket.close(1008, 'Invalid room or role');
          return;
        }

        roomId = message.room;
        role = message.role;
        const peers = rooms.get(roomId) ?? new Set();
        if (peers.size >= 2) {
          socket.close(1008, 'Room is full');
          return;
        }

        socket.roomId = roomId;
        socket.role = role;
        socket.send(JSON.stringify({ type: 'joined', peers: [...peers].map((peer) => peer.role) }));
        for (const peer of peers) peer.send(JSON.stringify({ type: 'peer-joined', role }));
        peers.add(socket);
        rooms.set(roomId, peers);
        if (enableDiscovery && role === 'receiver') receiverRoom = roomId;
        return;
      }

      if (!roomId || !relayTypes.has(message.type)) return;
      const peers = rooms.get(roomId);
      for (const peer of peers ?? []) {
        if (peer !== socket && peer.readyState === WebSocket.OPEN) {
          peer.send(JSON.stringify({ type: message.type, payload: message.payload }));
        }
      }
    });

    socket.on('close', () => {
      if (!roomId) return;
      const peers = rooms.get(roomId);
      if (!peers) return;
      peers.delete(socket);
      if (role === 'receiver' && receiverRoom === roomId) receiverRoom = undefined;
      for (const peer of peers) peer.send(JSON.stringify({ type: 'peer-left', role }));
      if (peers.size === 0) rooms.delete(roomId);
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const socket of socketServer.clients) {
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 20_000);
  server.on('close', () => clearInterval(heartbeatInterval));

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  let discoveryInterval;
  if (discoverySocket) {
    await new Promise((resolve, reject) => {
      discoverySocket.once('error', reject);
      discoverySocket.bind(discoveryPort, '0.0.0.0', resolve);
    });
    discoverySocket.setBroadcast(true);
    const announce = () => {
      for (const address of getLanAddresses()) {
        const interfaceData = Buffer.from(JSON.stringify({
          type: 'miro-discovery',
          host: address.host,
          port: server.address().port,
          room: receiverRoom ?? null,
        }));
        discoverySocket.send(interfaceData, discoveryPort, address.broadcast, (error) => {
          if (error) console.error(`MIRO LAN discovery failed: ${error.message}`);
        });
      }
    };
    announce();
    discoveryInterval = setInterval(announce, 1_500);
  }

  const listeningPort = server.address().port;
  console.log(`MIRO is ready at http://localhost:${listeningPort}`);
  console.log(`On your phone: http://${getLanAddress()}:${listeningPort}`);

  return {
    port: listeningPort,
    close: async () => {
      clearInterval(discoveryInterval);
      discoverySocket?.close();
      for (const socket of socketServer.clients) socket.terminate();
      socketServer.close();
      await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startMiroServer();
}