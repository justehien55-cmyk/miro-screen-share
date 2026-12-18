package app.miro.mobile

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.res.Configuration
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.net.wifi.WifiManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.DisplayMetrics
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.CaptureActivity
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.DataChannel
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress

class MainActivity : AppCompatActivity() {
    private lateinit var statusLabel: TextView
    private lateinit var roomLabel: TextView
    private lateinit var scanButton: Button
    private lateinit var shareButton: Button
    private lateinit var localShareButton: Button
    private lateinit var roomCodeInput: EditText
    private lateinit var joinCodeButton: Button
    private lateinit var accessibilityButton: Button
    private lateinit var stopButton: Button
    private lateinit var okHttpClient: OkHttpClient
    private var socket: WebSocket? = null
    private var roomId: String? = null
    private var hasReceiver = false
    private var shareRequested = false
    private var captureResult: Intent? = null
    private var captureService: CaptureService? = null
    private var serviceBound = false
    private var eglBase: EglBase? = null
    private var peerFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var controlChannel: DataChannel? = null
    private var screenCapturer: VideoCapturer? = null
    private var textureHelper: SurfaceTextureHelper? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null
    private var remoteDescriptionSet = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private var iceRestartAttempted = false
    private val pendingCandidates = mutableListOf<IceCandidate>()
    private var localSharePending = false
    private var isLocalSession = false
    @Volatile private var discoverySocket: DatagramSocket? = null
    @Volatile private var discoveredLocalSession: String? = null
    @Volatile private var lastLocalDiscoveryAt = 0L
    private var multicastLock: WifiManager.MulticastLock? = null

    private val qrLauncher = registerForActivityResult(ScanContract()) { result ->
        val content = result.contents ?: return@registerForActivityResult
        connectToSession(content)
    }

    private val screenCaptureLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            shareRequested = false
            updateControls()
            setStatus("Partage annulé.")
            return@registerForActivityResult
        }

        captureResult = result.data
        val serviceIntent = Intent(this, CaptureService::class.java)
        ContextCompat.startForegroundService(this, serviceIntent)
        serviceBound = bindService(serviceIntent, serviceConnection, Context.BIND_AUTO_CREATE)
    }

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            captureService = (binder as? CaptureService.LocalBinder)?.service
            captureService?.ensureForeground()
            startNativeCapture()
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            captureService = null
            serviceBound = false
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        okHttpClient = OkHttpClient.Builder().build()
        buildInterface()
        initializeWebRtc()
        startLocalDiscovery()
        updateControls()
    }

    private fun buildInterface() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(28), dp(36), dp(28), dp(28))
            setBackgroundColor(0xFFF3F2EC.toInt())
        }

        val brand = TextView(this).apply {
            text = "MIRO"
            setTextColor(0xFF172522.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setCompoundDrawablesWithIntrinsicBounds(R.drawable.miro_mark, 0, 0, 0)
            compoundDrawablePadding = dp(10)
            gravity = Gravity.CENTER
        }
        root.addView(brand, matchWrap())

        roomLabel = TextView(this).apply {
            text = "ÉCRAN DU TÉLÉPHONE → PC"
            gravity = Gravity.CENTER
            setTextColor(0xFF727A70.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(0, dp(12), 0, dp(34))
        }
        root.addView(roomLabel, matchWrap())

        scanButton = Button(this).apply {
            text = "Scanner le QR du PC"
            isAllCaps = false
            setTextColor(0xFF172522.toInt())
            setBackgroundColor(0xFFD7F45A.toInt())
            setOnClickListener { scanQr() }
        }
        root.addView(scanButton, buttonLayout())

        roomCodeInput = EditText(this).apply {
            hint = "Code de session"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or
                android.text.InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            filters = arrayOf(android.text.InputFilter.LengthFilter(32))
            setSingleLine(true)
        }
        root.addView(roomCodeInput, matchWrap())

        joinCodeButton = Button(this).apply {
            text = "Rejoindre avec le code"
            isAllCaps = false
            setOnClickListener { connectToRoomCode(roomCodeInput.text.toString()) }
        }
        root.addView(joinCodeButton, buttonLayout())

        localShareButton = Button(this).apply {
            text = "Partager via le point d’accès"
            isAllCaps = false
            visibility = View.GONE
            setOnClickListener { connectToDiscoveredReceiver() }
        }
        root.addView(localShareButton, buttonLayout())

        accessibilityButton = Button(this).apply {
            text = "Activer le contrôle depuis le PC"
            isAllCaps = false
            setOnClickListener {
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
        }
        root.addView(accessibilityButton, buttonLayout())

        val accessibilityNote = TextView(this).apply {
            text = "Cette autorisation Android permet les toucher, défilements et saisies depuis le PC pendant une session MIRO."
            setTextColor(0xFF727A70.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            setPadding(0, 0, 0, dp(12))
        }
        root.addView(accessibilityNote, matchWrap())

        shareButton = Button(this).apply {
            text = "Démarrer le partage"
            isAllCaps = false
            setOnClickListener { requestScreenCapture() }
        }
        root.addView(shareButton, buttonLayout())

        stopButton = Button(this).apply {
            text = "Arrêter le partage"
            isAllCaps = false
            setOnClickListener { stopSharing() }
        }
        root.addView(stopButton, buttonLayout())

        statusLabel = TextView(this).apply {
            gravity = Gravity.CENTER
            setTextColor(0xFF727A70.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setPadding(0, dp(18), 0, 0)
            text = "Recherche d’un PC MIRO sur le Wi-Fi ou le point d’accès…"
        }
        root.addView(statusLabel, matchWrap())
        setContentView(root)
    }

    override fun onResume() {
        super.onResume()
        if (::accessibilityButton.isInitialized) {
            accessibilityButton.text = if (isRemoteControlEnabled()) {
                "Contrôle depuis le PC activé"
            } else {
                "Activer le contrôle depuis le PC"
            }
        }
    }

    private fun isRemoteControlEnabled(): Boolean {
        val enabledServices = Settings.Secure.getString(
            contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        ).orEmpty()
        val serviceComponent = ComponentName(this, RemoteControlService::class.java)
        return enabledServices.split(':').any { ComponentName.unflattenFromString(it) == serviceComponent }
    }

    private fun initializeWebRtc() {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(applicationContext).createInitializationOptions()
        )
        eglBase = EglBase.create()
        val eglContext = eglBase!!.eglBaseContext
        peerFactory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglContext))
            .createPeerConnectionFactory()
    }

    private fun scanQr() {
        val options = ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setPrompt("Scanne le QR affiché sur le PC")
            .setBeepEnabled(false)
            .setOrientationLocked(true)
            .setCaptureActivity(CaptureActivity::class.java)
        qrLauncher.launch(options)
    }

    private fun connectToRoomCode(input: String) {
        val code = input.trim().uppercase()
        if (!code.matches(Regex("^[A-Z0-9_-]{6,32}$"))) {
            setStatus("Entre un code de session valide (6 à 32 lettres ou chiffres).")
            return
        }

        val localUrl = discoveredLocalSession?.let { Uri.parse(it) }
        if (localUrl?.getQueryParameter("room")?.equals(code, ignoreCase = true) == true) {
            connectToDiscoveredReceiver()
            return
        }

        localSharePending = false
        connectToSession("https://miro-screen-share-hien.onrender.com/?room=$code&role=sender")
    }

    private fun connectToSession(contents: String) {
        val uri = runCatching { Uri.parse(contents) }.getOrNull()
        val scannedRoom = uri?.getQueryParameter("room")
        val scheme = uri?.scheme
        val host = uri?.host
        if (uri == null || scheme !in listOf("http", "https") || host.isNullOrBlank() ||
            scannedRoom.isNullOrBlank() || uri.getQueryParameter("role") != "sender"
        ) {
            setStatus("Ce QR code n’est pas une session MIRO valide.")
            return
        }

        socket?.close(1000, "New session")
        roomId = scannedRoom
        hasReceiver = false
        shareRequested = false
        isLocalSession = uri.getQueryParameter("mode") == "local"
        remoteDescriptionSet = false
        pendingCandidates.clear()
        roomLabel.text = "SESSION ${scannedRoom.uppercase()}"
        setStatus("Connexion au PC…")
        updateControls()

        val wsScheme = if (scheme == "https") "wss" else "ws"
        val port = if (uri.port != -1) ":${uri.port}" else ""
        val socketUrl = "$wsScheme://$host$port"
        val request = runCatching { Request.Builder().url(socketUrl).build() }.getOrNull()
        if (request == null) {
            setStatus("Adresse de session invalide.")
            return
        }

        socket = okHttpClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(JSONObject()
                    .put("type", "join")
                    .put("room", scannedRoom)
                    .put("role", "sender")
                    .toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                runCatching { JSONObject(text) }.onSuccess { handleSignal(it) }
            }

            override fun onFailure(webSocket: WebSocket, error: Throwable, response: Response?) {
                runOnUiThread {
                    hasReceiver = false
                    localSharePending = false
                    updateControls()
                    val reason = response?.let { "HTTP ${it.code}" }
                        ?: "${error.javaClass.simpleName}: ${error.localizedMessage ?: "erreur inconnue"}"
                    setStatus(
                        if (isLocalSession) {
                            "Échec vers MIRO PC ($reason). Vérifie le même point d’accès et l’autorisation du pare-feu."
                        } else {
                            "Échec vers $socketUrl ($reason). Vérifie le Wi-Fi et le port 3000 du PC."
                        }
                    )
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                runOnUiThread {
                    if (shareRequested) stopSharing()
                    setStatus("Session déconnectée.")
                }
            }
        })
    }

    private fun handleSignal(message: JSONObject) {
        when (message.optString("type")) {
            "joined" -> runOnUiThread {
                hasReceiver = message.optJSONArray("peers")?.let { peers ->
                    (0 until peers.length()).any { peers.optString(it) == "receiver" }
                } ?: false
                updateControls()
                setStatus(if (hasReceiver) "PC connecté. Prêt à partager." else "En attente du PC…")
                if (hasReceiver && localSharePending) requestScreenCapture()
            }

            "peer-joined" -> if (message.optString("role") == "receiver") runOnUiThread {
                hasReceiver = true
                updateControls()
                setStatus("PC connecté. Prêt à partager.")
                if (localSharePending) requestScreenCapture()
            }

            "answer" -> handleAnswer(message.optJSONObject("payload"))
            "candidate" -> handleCandidate(message.optJSONObject("payload"))
            "stop", "peer-left" -> runOnUiThread {
                hasReceiver = false
                if (shareRequested) stopSharing()
                updateControls()
                setStatus(if (isLocalSession) {
                    "PC déconnecté. Appuie à nouveau sur le partage hotspot."
                } else {
                    "PC déconnecté. Scanne à nouveau le QR pour reprendre."
                })
            }
        }
    }

    private fun requestScreenCapture() {
        if (!hasReceiver) return
        localSharePending = false
        shareRequested = true
        updateControls()
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        screenCaptureLauncher.launch(manager.createScreenCaptureIntent())
    }

    private fun startNativeCapture() {
        val permissionData = captureResult ?: return
        captureResult = null
        try {
            val capturer = ScreenCapturerAndroid(permissionData, object : MediaProjection.Callback() {
                override fun onStop() {
                    runOnUiThread { stopSharing() }
                }
            })
            screenCapturer = capturer
            val source = peerFactory?.createVideoSource(capturer.isScreencast)
                ?: error("WebRTC video source unavailable")
            videoSource = source
            val texture = SurfaceTextureHelper.create("MiroCapture", eglBase!!.eglBaseContext)
            textureHelper = texture
            capturer.initialize(texture, this, source.capturerObserver)

            val peer = createPeerConnection() ?: error("WebRTC connection unavailable")
            val track = peerFactory!!.createVideoTrack("miro-screen", source)
            videoTrack = track
            val sender = peer.addTrack(track, listOf("miro-screen-stream"))
            val encodingParameters = sender.parameters
            encodingParameters.encodings.forEach { encoding ->
                encoding.maxBitrateBps = 6_000_000
                encoding.maxFramerate = 30
            }
            sender.setParameters(encodingParameters)
            if (isRemoteControlEnabled()) createControlChannel(peer)

            val (captureWidth, captureHeight) = captureDimensions()
            capturer.startCapture(captureWidth, captureHeight, 30)
            createOffer(peer)
            runOnUiThread { setStatus("Écran complet ${captureWidth}×${captureHeight}. Connexion du flux…") }
        } catch (error: Exception) {
            shareRequested = false
            stopCaptureResources()
            updateControls()
            setStatus("Impossible de démarrer la capture d’écran.")
        }
    }

    private fun createPeerConnection(): PeerConnection? {
        val iceServers = if (isLocalSession) emptyList() else listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer()
        )
        val configuration = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }
        val connection = peerFactory?.createPeerConnection(configuration, object : PeerConnection.Observer {
            override fun onSignalingChange(state: PeerConnection.SignalingState?) = Unit
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                when (state) {
                    PeerConnection.IceConnectionState.CONNECTED, PeerConnection.IceConnectionState.COMPLETED -> {
                        iceRestartAttempted = false
                        runOnUiThread { setStatus("Partage en direct sur le PC.") }
                    }
                    PeerConnection.IceConnectionState.DISCONNECTED -> {
                        runOnUiThread { setStatus("Flux interrompu, tentative de reconnexion…") }
                        if (!iceRestartAttempted) {
                            iceRestartAttempted = true
                            mainHandler.postDelayed({
                                val currentPeer = peerConnection
                                if (shareRequested && currentPeer?.iceConnectionState() == PeerConnection.IceConnectionState.DISCONNECTED) {
                                    remoteDescriptionSet = false
                                    createOffer(currentPeer, iceRestart = true)
                                }
                            }, 1500)
                        }
                    }
                    PeerConnection.IceConnectionState.FAILED ->
                        runOnUiThread { setStatus("Réseau incompatible avec le flux direct. Une connexion TURN est nécessaire.") }
                    else -> Unit
                }
            }
            override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) = Unit
            override fun onIceCandidate(candidate: IceCandidate?) {
                candidate ?: return
                sendSignal("candidate", JSONObject()
                    .put("sdpMid", candidate.sdpMid)
                    .put("sdpMLineIndex", candidate.sdpMLineIndex)
                    .put("candidate", candidate.sdp))
            }
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) = Unit
            override fun onAddStream(stream: org.webrtc.MediaStream?) = Unit
            override fun onRemoveStream(stream: org.webrtc.MediaStream?) = Unit
            override fun onDataChannel(channel: org.webrtc.DataChannel?) = Unit
            override fun onRenegotiationNeeded() = Unit
            override fun onAddTrack(receiver: org.webrtc.RtpReceiver?, streams: Array<out org.webrtc.MediaStream>?) = Unit
            override fun onTrack(transceiver: RtpTransceiver?) = Unit
            override fun onConnectionChange(state: PeerConnection.PeerConnectionState?) = Unit
        })
        peerConnection = connection
        return connection
    }

    private fun createControlChannel(peer: PeerConnection) {
        controlChannel = peer.createDataChannel("miro-control", DataChannel.Init())?.apply {
            registerObserver(object : DataChannel.Observer {
                override fun onBufferedAmountChange(previousAmount: Long) = Unit
                override fun onStateChange() = Unit
                override fun onMessage(buffer: DataChannel.Buffer) {
                    if (buffer.binary) return
                    val bytes = ByteArray(buffer.data.remaining())
                    buffer.data.get(bytes)
                    runCatching { JSONObject(String(bytes, Charsets.UTF_8)) }
                        .onSuccess(RemoteControlService::dispatch)
                }
            })
        }
    }

    private fun createOffer(peer: PeerConnection, iceRestart: Boolean = false) {
        val constraints = MediaConstraints()
        if (iceRestart) constraints.mandatory.add(MediaConstraints.KeyValuePair("IceRestart", "true"))
        peer.createOffer(object : SdpObserver {
            override fun onCreateSuccess(description: SessionDescription?) {
                description ?: return
                peer.setLocalDescription(object : SdpObserver {
                    override fun onSetSuccess() {
                        sendSignal("offer", JSONObject()
                            .put("type", description.type.canonicalForm())
                            .put("sdp", description.description))
                    }
                    override fun onSetFailure(error: String?) = setStatus("Impossible de préparer le flux WebRTC.")
                    override fun onCreateSuccess(description: SessionDescription?) = Unit
                    override fun onCreateFailure(error: String?) = Unit
                }, description)
            }
            override fun onSetSuccess() = Unit
            override fun onCreateFailure(error: String?) = setStatus("Impossible de créer le flux WebRTC.")
            override fun onSetFailure(error: String?) = Unit
        }, constraints)
    }

    private fun handleAnswer(payload: JSONObject?) {
        if (payload == null) return
        val peer = peerConnection ?: return
        val type = runCatching { SessionDescription.Type.fromCanonicalForm(payload.optString("type")) }.getOrNull() ?: return
        val description = SessionDescription(type, payload.optString("sdp"))
        peer.setRemoteDescription(object : SdpObserver {
            override fun onSetSuccess() {
                remoteDescriptionSet = true
                flushCandidates()
            }
            override fun onSetFailure(error: String?) = setStatus("La réponse du PC est invalide.")
            override fun onCreateSuccess(description: SessionDescription?) = Unit
            override fun onCreateFailure(error: String?) = Unit
        }, description)
    }

    private fun handleCandidate(payload: JSONObject?) {
        if (payload == null) return
        val candidate = IceCandidate(
            payload.optString("sdpMid"),
            payload.optInt("sdpMLineIndex"),
            payload.optString("candidate")
        )
        if (!remoteDescriptionSet) pendingCandidates.add(candidate)
        else peerConnection?.addIceCandidate(candidate)
    }

    private fun flushCandidates() {
        if (!remoteDescriptionSet) return
        pendingCandidates.forEach { peerConnection?.addIceCandidate(it) }
        pendingCandidates.clear()
    }

    private fun sendSignal(type: String, payload: JSONObject? = null) {
        val message = JSONObject().put("type", type)
        if (payload != null) message.put("payload", payload)
        socket?.send(message.toString())
    }

    private fun stopSharing() {
        sendSignal("stop")
        shareRequested = false
        stopCaptureResources()
        updateControls()
        setStatus(if (roomId == null) "Scanne le QR code affiché sur le PC." else "Partage arrêté.")
    }

    private fun stopCaptureResources() {
        runCatching { screenCapturer?.stopCapture() }
        screenCapturer?.dispose()
        screenCapturer = null
        videoTrack?.dispose()
        videoTrack = null
        videoSource?.dispose()
        videoSource = null
        textureHelper?.dispose()
        textureHelper = null
        peerConnection?.close()
        peerConnection?.dispose()
        peerConnection = null
        controlChannel = null
        remoteDescriptionSet = false
        pendingCandidates.clear()
        if (serviceBound) {
            unbindService(serviceConnection)
            serviceBound = false
        }
        captureService?.stopSelf()
        captureService = null
    }

    private fun updateControls() {
        scanButton.isEnabled = !shareRequested
        roomCodeInput.isEnabled = !shareRequested && !localSharePending
        joinCodeButton.isEnabled = !shareRequested && !localSharePending
        shareButton.isEnabled = hasReceiver && !shareRequested
        localShareButton.isEnabled = !shareRequested && !localSharePending && discoveredLocalSession != null
        shareButton.visibility = if (shareRequested) View.GONE else View.VISIBLE
        stopButton.visibility = if (shareRequested) View.VISIBLE else View.GONE
    }

    private fun captureDimensions(): Pair<Int, Int> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = windowManager.maximumWindowMetrics.bounds
            return bounds.width() to bounds.height()
        }

        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        windowManager.defaultDisplay.getRealMetrics(metrics)
        return metrics.widthPixels to metrics.heightPixels
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!shareRequested) return
        val (width, height) = captureDimensions()
        screenCapturer?.changeCaptureFormat(width, height, 30)
        setStatus("Écran complet ${width}×${height}. Partage en direct…")
    }

    private fun startLocalDiscovery() {
        multicastLock = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
            .createMulticastLock("miro-local-discovery").apply { setReferenceCounted(false); acquire() }
        Thread({
            try {
                val socket = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    soTimeout = 2_000
                    bind(InetSocketAddress(37_021))
                }
                discoverySocket = socket
                val data = ByteArray(2_048)
                while (!socket.isClosed) {
                    val packet = DatagramPacket(data, data.size)
                    try {
                        socket.receive(packet)
                        val announcement = JSONObject(String(packet.data, packet.offset, packet.length, Charsets.UTF_8))
                        if (announcement.optString("type") != "miro-discovery") continue
                        val room = announcement.optString("room")
                        if (room.isBlank() || room == "null") continue
                        val host = announcement.optString("host", packet.address.hostAddress)
                        val port = announcement.optInt("port", 0)
                        if (port !in 1..65_535 || host.isBlank()) continue
                        discoveredLocalSession = "http://$host:$port/?room=$room&role=sender&mode=local"
                        lastLocalDiscoveryAt = System.currentTimeMillis()
                        runOnUiThread {
                            localShareButton.visibility = View.VISIBLE
                            localShareButton.isEnabled = !shareRequested
                            setStatus("MIRO PC détecté sur le point d’accès.")
                        }
                    } catch (_: java.net.SocketTimeoutException) {
                        if (discoveredLocalSession != null &&
                            System.currentTimeMillis() - lastLocalDiscoveryAt > 7_000
                        ) {
                            discoveredLocalSession = null
                            runOnUiThread {
                                localShareButton.visibility = View.GONE
                                if (!shareRequested) setStatus("MIRO recherche un PC sur le point d’accès…")
                            }
                        }
                    }
                }
            } catch (error: Exception) {
                if (!isFinishing && !isDestroyed) {
                    setStatus("Détection du PC indisponible : ${error.localizedMessage ?: "erreur réseau"}")
                }
            }
        }, "MiroLocalDiscovery").apply {
            isDaemon = true
            start()
        }
    }

    private fun connectToDiscoveredReceiver() {
        val sessionUrl = discoveredLocalSession ?: run {
            setStatus("Aucun PC MIRO détecté. Vérifie le même point d’accès.")
            return
        }
        localSharePending = true
        updateControls()
        connectToSession(sessionUrl)
    }

    private fun setStatus(message: String) {
        runOnUiThread { statusLabel.text = message }
    }

    private fun buttonLayout() = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        dp(54)
    ).apply { bottomMargin = dp(12) }

    private fun matchWrap() = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
    )

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        discoverySocket?.close()
        multicastLock?.let { if (it.isHeld) it.release() }
        multicastLock = null
        stopCaptureResources()
        socket?.close(1000, "App closed")
        peerFactory?.dispose()
        eglBase?.release()
        okHttpClient.dispatcher.executorService.shutdown()
        super.onDestroy()
    }
}