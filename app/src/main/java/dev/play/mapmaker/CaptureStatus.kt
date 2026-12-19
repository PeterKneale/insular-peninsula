package dev.play.mapmaker

import android.location.Location
import android.util.Log
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Shared between the service and the activity, which polls it. */
object CaptureStatus {
    @Volatile var running = false
    @Volatile var photos = 0
    @Volatile var skipped = 0
    @Volatile var failures = 0
    @Volatile var distanceM = 0.0
    @Volatile var lastFix: Location? = null
    @Volatile var headingDeg: Double? = null
    @Volatile var pitchDeg: Double? = null
    @Volatile var folder = ""

    private val log = ArrayDeque<String>()
    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    fun reset() {
        photos = 0; skipped = 0; failures = 0; distanceM = 0.0
        lastFix = null; headingDeg = null; pitchDeg = null; folder = ""
    }

    @Synchronized fun addLog(msg: String) {
        Log.i("MapMaker", msg)
        log.addFirst("${timeFmt.format(Date())}  $msg")
        while (log.size > 50) log.removeLast()
    }

    @Synchronized fun logText(): String = log.joinToString("\n")
}
