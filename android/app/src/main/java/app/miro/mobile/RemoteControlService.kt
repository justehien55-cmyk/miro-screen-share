package app.miro.mobile

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONObject
import kotlin.math.roundToInt

class RemoteControlService : AccessibilityService() {
    override fun onServiceConnected() {
        super.onServiceConnected()
        activeService = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        if (activeService === this) activeService = null
        super.onDestroy()
    }

    private fun handleControl(message: JSONObject) {
        when (message.optString("type")) {
            "tap" -> dispatchSwipe(
                message.optDouble("x", -1.0),
                message.optDouble("y", -1.0),
                message.optDouble("x", -1.0),
                message.optDouble("y", -1.0),
                60
            )
            "longPress" -> dispatchSwipe(
                message.optDouble("x", -1.0),
                message.optDouble("y", -1.0),
                message.optDouble("x", -1.0),
                message.optDouble("y", -1.0),
                750
            )
            "swipe" -> dispatchSwipe(
                message.optDouble("x1", -1.0),
                message.optDouble("y1", -1.0),
                message.optDouble("x2", -1.0),
                message.optDouble("y2", -1.0),
                320
            )
            "scroll" -> {
                val x = message.optDouble("x", 0.5).coerceIn(0.0, 1.0)
                val y = message.optDouble("y", 0.5).coerceIn(0.0, 1.0)
                val delta = message.optDouble("deltaY", 0.0)
                val metrics = resources.displayMetrics
                val startX = (x * metrics.widthPixels).roundToInt().toFloat()
                val startY = (y * metrics.heightPixels).roundToInt().toFloat()
                val endY = (startY - delta * 1.5).coerceIn(0.0, metrics.heightPixels.toDouble()).toFloat()
                dispatchSwipePixels(startX, startY, startX, endY, 280)
            }
            "text" -> replaceFocusedText(message.optString("text"))
            "key" -> performKey(message.optString("key"))
        }
    }

    private fun dispatchSwipe(x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Long) {
        if (listOf(x1, y1, x2, y2).any { it !in 0.0..1.0 }) return
        val metrics = resources.displayMetrics
        dispatchSwipePixels(
            (x1 * metrics.widthPixels).roundToInt().toFloat(),
            (y1 * metrics.heightPixels).roundToInt().toFloat(),
            (x2 * metrics.widthPixels).roundToInt().toFloat(),
            (y2 * metrics.heightPixels).roundToInt().toFloat(),
            durationMs
        )
    }

    private fun dispatchSwipePixels(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long) {
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, durationMs))
            .build()
        dispatchGesture(gesture, null, null)
    }

    private fun replaceFocusedText(inserted: String, deleteBackward: Boolean = false) {
        val node = rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        val oldText = node.text?.toString().orEmpty()
        var start = node.textSelectionStart.takeIf { it >= 0 } ?: oldText.length
        var end = node.textSelectionEnd.takeIf { it >= start } ?: start
        if (deleteBackward && start == end && start > 0) start--
        val updated = oldText.replaceRange(start, end, inserted)
        val arguments = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, updated)
        }
        node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments)
    }

    private fun performKey(key: String) {
        when (key) {
            "Backspace" -> replaceFocusedText("", deleteBackward = true)
            "Enter" -> rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.let { node ->
                node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            }
            "SelectAll" -> rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.let { node ->
                val arguments = Bundle().apply {
                    putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, 0)
                    putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, node.text?.length ?: 0)
                }
                node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, arguments)
            }
            "Back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "Home" -> performGlobalAction(GLOBAL_ACTION_HOME)
        }
    }

    companion object {
        private val mainHandler = Handler(Looper.getMainLooper())
        @Volatile private var activeService: RemoteControlService? = null

        fun dispatch(message: JSONObject) {
            val service = activeService ?: return
            mainHandler.post { service.handleControl(message) }
        }
    }
}
