const params = new URLSearchParams(window.location.search);
const roomFromUrl = params.get('room');
const roleFromUrl = params.get('role');
const isSender = roleFromUrl === 'sender' && roomFromUrl;
const desktopMode = params.get('desktop') === '1';
if (desktopMode) document.body.classList.add('desktop-mode');

const receiverView = document.querySelector('#receiver-view');
const senderView = document.querySelector('#sender-view');
if (isSender) {
  receiverView.classList.add('hidden');
  senderView.classList.remove('hidden');
  document.querySelector('.topbar-right').innerHTML = '<span class="live-dot"></span><span>SESSION TROUVÉE</span>';
}

const ui = {
  createButton: document.querySelector('#create-session'),
  remoteMode: document.querySelector('#remote-mode'),
  localMode: document.querySelector('#local-mode'),
  receiverControls: document.querySelector('#receiver-controls'),
  sessionDetails: document.querySelector('#session-details'),
  qrArea: document.querySelector('#qr-area'),
  receiverNotice: document.querySelector('#receiver-notice'),
  roomCode: document.querySelector('#room-code'),
  roomLabel: document.querySelector('#room-label'),
  endButton: document.querySelector('#end-session'),
  video: document.querySelector('#shared-screen'),
  remoteControlToggle: document.querySelector('#remote-control-toggle'),
  screenColumn: document.querySelector('.screen-column'),
  screenFrame: document.querySelector('#screen-frame'),
  screenZoom: document.querySelector('#screen-zoom'),
  zoomValue: document.querySelector('#zoom-value'),
  fitToggle: document.querySelector('#fit-toggle'),
  fullscreenButton: document.querySelector('#fullscreen-button'),
  emptyState: document.querySelector('#empty-state'),
  emptyTitle: document.querySelector('#empty-title'),
  emptyCopy: document.querySelector('#empty-copy'),
  screenTitle: document.querySelector('#screen-title'),
  frameResolution: document.querySelector('#frame-resolution'),
  connectionLabel: document.querySelector('#connection-label'),
  connectionState: document.querySelector('.connection-state'),
  headerStatus: document.querySelector('#header-status'),
  startButton: document.querySelector('#start-sharing'),
  stopButton: document.querySelector('#stop-sharing'),
  senderTitle: document.querySelector('#sender-title'),
  senderCopy: document.querySelector('#sender-copy'),
  senderStatus: document.querySelector('#sender-status'),
  secureNote: document.querySelector('#secure-note'),
};

let roomId = roomFromUrl;
let role = isSender ? 'sender' : 'receiver';
let connectionMode = desktopMode || params.get('mode') === 'local' ? 'local' : 'remote';
let socket;
let peerConnection;
let localStream;
let hasReceiver = false;
let remoteDescriptionSet = false;
let remoteControlChannel;
let remoteControlEnabled = false;
let activePointer;
const pendingCandidates = [];

function setReceiverStatus(label, connected = false) {
  ui.connectionLabel.textContent = label;
  ui.connectionState.classList.toggle('connected', connected);
  ui.headerStatus.textContent = connected ? 'TÉLÉPHONE CONNECTÉ' : 'PRÊT À CONNECTER';
  document.querySelector('.topbar-right').classList.toggle('connected', connected);
}

function applyZoom(value) {
  const zoom = Math.max(25, Math.min(300, Number(value)));
  ui.screenZoom.value = String(zoom);
  ui.zoomValue.value = `${zoom}%`;
  ui.zoomValue.textContent = `${zoom}%`;
  ui.screenFrame.style.setProperty('--video-zoom', String(zoom / 100));
}

function updateVideoDetails() {
  if (!ui.video.videoWidth || !ui.video.videoHeight) return;
  if (ui.video.videoHeight > ui.video.videoWidth && ui.screenFrame.classList.contains('fit-cover')) {
    ui.screenFrame.classList.remove('fit-cover');
    ui.fitToggle.setAttribute('aria-pressed', 'false');
    ui.fitToggle.textContent = 'Remplir';
  }
  const track = ui.video.srcObject?.getVideoTracks()[0];
  const frameRate = Math.round(track?.getSettings().frameRate ?? 0);
  ui.frameResolution.textContent = `${ui.video.videoWidth} × ${ui.video.videoHeight}${frameRate ? ` · ${frameRate} FPS` : ''}`;
}

function updateFullscreenButton() {
  const isFullscreen = document.fullscreenElement === ui.screenColumn;
  ui.fullscreenButton.textContent = isFullscreen ? '×' : '⛶';
  ui.fullscreenButton.title = isFullscreen ? 'Quitter le plein écran' : 'Plein écran';
  ui.fullscreenButton.setAttribute('aria-label', ui.fullscreenButton.title);
}

ui.screenZoom.addEventListener('input', () => applyZoom(ui.screenZoom.value));
document.querySelector('#zoom-out').addEventListener('click', () => applyZoom(Number(ui.screenZoom.value) - 10));
document.querySelector('#zoom-in').addEventListener('click', () => applyZoom(Number(ui.screenZoom.value) + 10));
ui.fitToggle.addEventListener('click', () => {
  const fill = ui.screenFrame.classList.toggle('fit-cover');
  ui.fitToggle.setAttribute('aria-pressed', String(fill));
  ui.fitToggle.textContent = fill ? 'Ajuster' : 'Remplir';
});
ui.fullscreenButton.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await ui.screenColumn.requestFullscreen();
  } catch {
    ui.frameResolution.textContent = 'PLEIN ÉCRAN NON DISPONIBLE';
  }
});
document.addEventListener('fullscreenchange', updateFullscreenButton);
ui.video.addEventListener('loadedmetadata', updateVideoDetails);
ui.video.addEventListener('resize', updateVideoDetails);

function sendSignal(type, payload) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, payload }));
}

function updateSenderReady() {
  const isAndroidChrome = /Android/i.test(navigator.userAgent) && /Chrome\//i.test(navigator.userAgent);
  const captureIssue = !window.isSecureContext
    ? 'Cette adresse n’est pas en HTTPS. Scanne le QR généré par la session HTTPS du PC.'
    : !navigator.mediaDevices?.getDisplayMedia
      ? isAndroidChrome
        ? 'Chrome sur Android ne permet pas de partager l’écran depuis une page web. Il faut une application Android native.'
        : 'Ce navigateur ne permet pas le partage d’écran depuis une page web.'
      : null;
  ui.startButton.disabled = !hasReceiver || Boolean(captureIssue);
  ui.startButton.querySelector('span').textContent = captureIssue
    ? 'Partage indisponible'
    : hasReceiver ? 'Partager mon écran' : 'En attente du PC…';
  ui.senderStatus.textContent = captureIssue ?? (hasReceiver
    ? 'Ordinateur connecté. Vous pouvez partager.'
    : 'Ouvre ce lien sur le téléphone après avoir créé la session sur PC.');
  ui.secureNote.textContent = captureIssue ?? '';
  ui.secureNote.classList.toggle('hidden', !captureIssue);
}

function connectToRoom(id, participantRole) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${protocol}//${window.location.host}`);
  socket.addEventListener('open', () => socket.send(JSON.stringify({ type: 'join', room: id, role: participantRole })));
  socket.addEventListener('message', ({ data }) => handleSignal(JSON.parse(data)));
  socket.addEventListener('close', () => {
    if (participantRole === 'sender' && !localStream) ui.senderStatus.textContent = 'Connexion interrompue. Rechargez cette page pour réessayer.';
    if (participantRole === 'receiver' && roomId) setReceiverStatus('DÉCONNECTÉ');
  });
  socket.addEventListener('error', () => {
    if (participantRole === 'sender') ui.senderStatus.textContent = 'Impossible de joindre le PC. Vérifiez le réseau local.';
    else ui.receiverNotice.textContent = 'Connexion impossible. Vérifiez que le serveur est démarré.';
  });
}

function createPeerConnection() {
  if (peerConnection) return peerConnection;
  peerConnection = new RTCPeerConnection({
    iceServers: connectionMode === 'local' ? [] : [{ urls: 'stun:stun.l.google.com:19302' }],
  });
  peerConnection.addEventListener('icecandidate', ({ candidate }) => {
    if (candidate) sendSignal('candidate', candidate);
  });
  peerConnection.addEventListener('connectionstatechange', () => {
    if (role === 'receiver' && peerConnection.connectionState === 'connected') {
      setReceiverStatus('CONNECTÉ', true);
      ui.screenTitle.textContent = 'Votre téléphone, en direct.';
    } else if (role === 'receiver' && peerConnection.connectionState === 'disconnected') {
      setReceiverStatus('RECONNEXION…');
    } else if (role === 'receiver' && ['failed', 'closed'].includes(peerConnection.connectionState)) {
      setReceiverStatus('FLUX INTERROMPU');
      ui.frameResolution.textContent = 'VÉRIFIER LE RÉSEAU';
    } else if (role === 'sender' && peerConnection.connectionState === 'failed') {
      ui.senderStatus.textContent = 'Connexion interrompue. Vérifiez le réseau local.';
    }
  });
  peerConnection.addEventListener('track', ({ streams }) => {
    ui.video.srcObject = streams[0];
    ui.screenZoom.value = '100';
    applyZoom(100);
    document.body.classList.add('stream-active');
    ui.emptyState.classList.add('hidden');
    ui.video.play().catch(() => {});
    window.miroDesktop?.setFullscreen(true);
  });
  peerConnection.addEventListener('datachannel', ({ channel }) => {
    if (channel.label !== 'miro-control') return;
    remoteControlChannel = channel;
    const showControl = () => ui.remoteControlToggle.classList.remove('hidden');
    const hideControl = () => {
      remoteControlEnabled = false;
      ui.remoteControlToggle.classList.add('hidden');
      ui.remoteControlToggle.setAttribute('aria-pressed', 'false');
      ui.remoteControlToggle.textContent = 'Activer le contrôle';
    };
    channel.addEventListener('open', showControl);
    channel.addEventListener('close', hideControl);
    channel.addEventListener('error', hideControl);
    if (channel.readyState === 'open') showControl();
  });
  return peerConnection;
}

function sendRemoteControl(message) {
  if (!remoteControlEnabled || remoteControlChannel?.readyState !== 'open') return;
  remoteControlChannel.send(JSON.stringify(message));
}

function closeRemoteControl() {
  remoteControlChannel?.close();
  remoteControlChannel = null;
  remoteControlEnabled = false;
  ui.remoteControlToggle.classList.add('hidden');
  ui.remoteControlToggle.setAttribute('aria-pressed', 'false');
  ui.remoteControlToggle.textContent = 'Activer le contrôle';
}

function screenPoint(event) {
  const bounds = ui.video.getBoundingClientRect();
  if (!ui.video.videoWidth || !ui.video.videoHeight || !bounds.width || !bounds.height) return null;
  const style = getComputedStyle(ui.video);
  const fitScale = style.objectFit === 'cover'
    ? Math.max(bounds.width / ui.video.videoWidth, bounds.height / ui.video.videoHeight)
    : Math.min(bounds.width / ui.video.videoWidth, bounds.height / ui.video.videoHeight);
  const contentWidth = ui.video.videoWidth * fitScale;
  const contentHeight = ui.video.videoHeight * fitScale;
  const left = bounds.left + (bounds.width - contentWidth) / 2;
  const top = bounds.top + (bounds.height - contentHeight) / 2;
  return {
    x: Math.max(0, Math.min(1, (event.clientX - left) / contentWidth)),
    y: Math.max(0, Math.min(1, (event.clientY - top) / contentHeight)),
  };
}

ui.remoteControlToggle.addEventListener('click', () => {
  remoteControlEnabled = !remoteControlEnabled;
  ui.remoteControlToggle.setAttribute('aria-pressed', String(remoteControlEnabled));
  ui.remoteControlToggle.textContent = remoteControlEnabled ? 'Contrôle activé' : 'Activer le contrôle';
  ui.video.style.touchAction = remoteControlEnabled ? 'none' : '';
  if (remoteControlEnabled) ui.video.focus();
});

ui.video.tabIndex = 0;
ui.video.addEventListener('pointerdown', (event) => {
  if (!remoteControlEnabled || ![0, 2].includes(event.button)) return;
  const point = screenPoint(event);
  if (!point) return;
  activePointer = { x: point.x, y: point.y, pointerId: event.pointerId, button: event.button };
  ui.video.setPointerCapture(event.pointerId);
  event.preventDefault();
});

ui.video.addEventListener('pointerup', (event) => {
  if (!remoteControlEnabled || !activePointer || activePointer.pointerId !== event.pointerId) return;
  const point = screenPoint(event);
  if (!point) return;
  const distance = Math.hypot(point.x - activePointer.x, point.y - activePointer.y);
  if (activePointer.button === 2) sendRemoteControl({ type: 'longPress', x: activePointer.x, y: activePointer.y });
  else if (distance < 0.025) sendRemoteControl({ type: 'tap', x: point.x, y: point.y });
  else sendRemoteControl({ type: 'swipe', x1: activePointer.x, y1: activePointer.y, x2: point.x, y2: point.y });
  activePointer = null;
  event.preventDefault();
});

ui.video.addEventListener('pointercancel', () => { activePointer = null; });
ui.video.addEventListener('contextmenu', (event) => {
  if (remoteControlEnabled) event.preventDefault();
});
ui.video.addEventListener('wheel', (event) => {
  if (!remoteControlEnabled) return;
  const point = screenPoint(event);
  if (!point) return;
  event.preventDefault();
  sendRemoteControl({ type: 'scroll', x: point.x, y: point.y, deltaY: event.deltaY });
}, { passive: false });

document.addEventListener('keydown', (event) => {
  if (!remoteControlEnabled || event.target === ui.remoteControlToggle || event.key === 'Escape') return;
  const directions = {
    ArrowDown: [0.5, 0.35, 0.5, 0.65],
    ArrowLeft: [0.65, 0.5, 0.35, 0.5],
    ArrowRight: [0.35, 0.5, 0.65, 0.5],
    ArrowUp: [0.5, 0.65, 0.5, 0.35],
  };
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
    sendRemoteControl({ type: 'key', key: 'SelectAll' });
    event.preventDefault();
  } else if (directions[event.key]) {
    sendRemoteControl({ type: 'swipe', x1: directions[event.key][0], y1: directions[event.key][1], x2: directions[event.key][2], y2: directions[event.key][3] });
    event.preventDefault();
  } else if (['PageDown', 'PageUp'].includes(event.key)) {
    sendRemoteControl({ type: 'scroll', x: 0.5, y: 0.5, deltaY: event.key === 'PageDown' ? 600 : -600 });
    event.preventDefault();
  } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
    sendRemoteControl({ type: 'text', text: event.key });
    event.preventDefault();
  } else if (['Backspace', 'Enter', 'Back', 'Home'].includes(event.key)) {
    sendRemoteControl({ type: 'key', key: event.key === 'Escape' ? 'Back' : event.key });
    event.preventDefault();
  }
});

async function flushCandidates() {
  while (pendingCandidates.length && remoteDescriptionSet) {
    const candidate = pendingCandidates.shift();
    await peerConnection.addIceCandidate(candidate).catch(() => {});
  }
}

async function handleSignal(message) {
  if (message.type === 'joined') {
    if (role === 'sender') {
      hasReceiver = message.peers.includes('receiver');
      updateSenderReady();
    }
    return;
  }

  if (message.type === 'peer-joined') {
    if (role === 'sender' && message.role === 'receiver') {
      hasReceiver = true;
      updateSenderReady();
    } else if (role === 'receiver' && message.role === 'sender') {
      setReceiverStatus('TÉLÉPHONE CONNECTÉ', true);
    }
    return;
  }

  if (message.type === 'offer' && role === 'receiver') {
    const connection = createPeerConnection();
    await connection.setRemoteDescription(message.payload);
    remoteDescriptionSet = true;
    await flushCandidates();
    await connection.setLocalDescription(await connection.createAnswer());
    sendSignal('answer', connection.localDescription);
    return;
  }

  if (message.type === 'answer' && role === 'sender' && peerConnection) {
    await peerConnection.setRemoteDescription(message.payload);
    remoteDescriptionSet = true;
    await flushCandidates();
    ui.senderTitle.textContent = 'Vous êtes en direct.';
    ui.senderStatus.textContent = 'L’écran est visible sur votre ordinateur.';
    return;
  }

  if (message.type === 'candidate' && peerConnection) {
    if (!remoteDescriptionSet) pendingCandidates.push(message.payload);
    else await peerConnection.addIceCandidate(message.payload).catch(() => {});
    return;
  }

  if (message.type === 'stop' || message.type === 'peer-left') {
    if (role === 'receiver') {
      ui.video.srcObject = null;
      ui.emptyState.classList.remove('hidden');
      ui.emptyTitle.textContent = 'Partage terminé';
      ui.emptyCopy.textContent = 'Vous pouvez relancer le partage depuis le téléphone.';
      ui.frameResolution.textContent = 'AUCUN SIGNAL';
      setReceiverStatus('EN ATTENTE');
      document.body.classList.remove('stream-active');
      window.miroDesktop?.setFullscreen(false);
      closeRemoteControl();
      peerConnection?.close();
      peerConnection = null;
      remoteDescriptionSet = false;
    } else {
      hasReceiver = false;
      ui.senderTitle.textContent = 'Partage arrêté';
      stopLocalStream(false);
      updateSenderReady();
    }
  }
}

async function createOffer() {
  if (!peerConnection || !hasReceiver) return;
  await peerConnection.setLocalDescription(await peerConnection.createOffer());
  sendSignal('offer', peerConnection.localDescription);
}

function stopLocalStream(notify = true) {
  if (notify) sendSignal('stop');
  localStream?.getTracks().forEach((track) => track.stop());
  localStream = null;
  peerConnection?.close();
  peerConnection = null;
  remoteDescriptionSet = false;
  ui.startButton.classList.remove('hidden');
  ui.stopButton.classList.add('hidden');
  updateSenderReady();
}

async function makeRoom() {
  const bytes = crypto.getRandomValues(new Uint8Array(7));
  roomId = Array.from(bytes, (byte) => (byte % 36).toString(36)).join('').toUpperCase();
  if (!desktopMode) await renderQr(roomId, connectionMode);
  ui.roomCode.textContent = roomId;
  ui.roomLabel.textContent = `#${roomId}`;
  ui.receiverControls.classList.add('hidden');
  ui.createButton.classList.add('hidden');
  ui.receiverNotice.classList.add('hidden');
  ui.sessionDetails.classList.remove('hidden');
  ui.emptyCopy.textContent = desktopMode
    ? 'MIRO détecte les téléphones connectés au même réseau local.'
    : 'Scannez le QR code affiché à droite avec votre téléphone.';
  history.replaceState(null, '', `/?room=${roomId}&role=receiver&mode=${connectionMode}${desktopMode ? '&desktop=1' : ''}`);
  connectToRoom(roomId, 'receiver');
}

async function renderQr(id, mode = connectionMode) {
  const connectionResponse = await fetch(`/api/connection-info?mode=${mode}`);
  const phoneOrigin = await connectionResponse.json();
  if (!connectionResponse.ok) throw new Error(phoneOrigin.error ?? 'Adresse de connexion indisponible.');
  const phoneUrl = new URL('/', phoneOrigin.phoneOrigin);
  phoneUrl.searchParams.set('room', id);
  phoneUrl.searchParams.set('role', 'sender');
  const qrResponseResult = await fetch(`/api/qr?text=${encodeURIComponent(phoneUrl.href)}`);
  const qrResponse = await qrResponseResult.json();
  if (!qrResponseResult.ok) throw new Error(qrResponse.error ?? 'Impossible de générer le QR code.');
  let image = ui.qrArea.querySelector('img');
  if (!image) {
    image = document.createElement('img');
    image.alt = 'QR code pour connecter le téléphone';
    ui.qrArea.prepend(image);
  }
  image.src = qrResponse.dataUrl;
  ui.qrArea.classList.add('qr-ready');
}

ui.createButton?.addEventListener('click', async () => {
  ui.createButton.disabled = true;
  ui.createButton.querySelector('span').textContent = 'Création…';
  try {
    await makeRoom();
  } catch (error) {
    ui.createButton.disabled = false;
    ui.createButton.querySelector('span').textContent = 'Créer une session';
    ui.receiverNotice.textContent = error.message || 'Impossible de créer le QR code. Rechargez la page et réessayez.';
    ui.receiverNotice.classList.remove('hidden');
  }
});

function setConnectionMode(mode) {
  connectionMode = mode;
  ui.remoteMode.setAttribute('aria-pressed', String(mode === 'remote'));
  ui.localMode.setAttribute('aria-pressed', String(mode === 'local'));
  ui.receiverNotice.textContent = mode === 'local'
    ? 'Point d’accès local : relie le PC et le téléphone au même hotspot. Internet inutile.'
    : 'Internet/4G : le tunnel HTTPS doit rester actif.';
}

ui.remoteMode?.addEventListener('click', () => setConnectionMode('remote'));
ui.localMode?.addEventListener('click', () => {
  setConnectionMode('local');
  if (roomId) {
    renderQr(roomId, 'local').catch((error) => {
      ui.qrArea.querySelector('img')?.remove();
      ui.qrArea.classList.remove('qr-ready');
      ui.receiverNotice.textContent = error.message;
      ui.receiverNotice.classList.remove('hidden');
    });
  }
});
setConnectionMode(connectionMode);

if (desktopMode) {
  ui.receiverControls.classList.add('hidden');
  ui.qrArea.classList.add('hidden');
  ui.receiverNotice.textContent = 'En attente du téléphone sur le même réseau Wi-Fi ou point d’accès.';
  ui.receiverNotice.classList.remove('hidden');
}

ui.endButton?.addEventListener('click', () => {
  socket?.close();
  peerConnection?.close();
  history.replaceState(null, '', '/');
  window.location.reload();
});

ui.startButton?.addEventListener('click', async () => {
  if (!window.isSecureContext) {
    ui.secureNote.textContent = 'Cette adresse n’est pas en HTTPS. Scanne le QR généré par la session HTTPS du PC.';
    ui.secureNote.classList.remove('hidden');
    ui.senderStatus.textContent = 'Le partage nécessite une page HTTPS.';
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    const isAndroidChrome = /Android/i.test(navigator.userAgent) && /Chrome\//i.test(navigator.userAgent);
    ui.secureNote.textContent = isAndroidChrome
      ? 'Chrome sur Android ne permet pas de partager l’écran depuis une page web. Il faut une application Android native.'
      : 'Ce navigateur ne permet pas de partager l’écran depuis une page web.';
    ui.secureNote.classList.remove('hidden');
    ui.senderStatus.textContent = 'Capture d’écran indisponible dans ce navigateur.';
    return;
  }

  ui.startButton.disabled = true;
  try {
    localStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    ui.startButton.classList.add('hidden');
    ui.stopButton.classList.remove('hidden');
    ui.senderStatus.textContent = hasReceiver ? 'Connexion du flux…' : 'Écran capturé. Connexion à l’ordinateur…';
    localStream.getVideoTracks()[0].addEventListener('ended', () => stopLocalStream());
    const connection = createPeerConnection();
    localStream.getTracks().forEach((track) => connection.addTrack(track, localStream));
    await createOffer();
  } catch (error) {
    ui.senderStatus.textContent = error.name === 'NotAllowedError' ? 'Partage annulé.' : 'Impossible de démarrer le partage.';
    ui.startButton.disabled = false;
  }
});

ui.stopButton?.addEventListener('click', () => stopLocalStream());

if (isSender) {
  updateSenderReady();
  connectToRoom(roomId, 'sender');
} else if (roomFromUrl && roleFromUrl === 'receiver') {
  roomId = roomFromUrl;
  ui.roomLabel.textContent = `#${roomId}`;
  ui.receiverControls.classList.add('hidden');
  ui.createButton.classList.add('hidden');
  ui.receiverNotice.classList.add('hidden');
  ui.sessionDetails.classList.remove('hidden');
  ui.roomCode.textContent = roomId;
  ui.emptyCopy.textContent = desktopMode
    ? 'MIRO détecte les téléphones connectés au même réseau local.'
    : 'Scannez le QR code affiché à droite avec votre téléphone.';
  if (!desktopMode) {
    renderQr(roomId, connectionMode).catch(() => {
      ui.receiverNotice.classList.remove('hidden');
      ui.receiverNotice.textContent = 'Impossible de restaurer le QR code. Rechargez la page pour réessayer.';
    });
  }
  connectToRoom(roomId, 'receiver');
} else if (desktopMode) {
  ui.createButton?.click();
}