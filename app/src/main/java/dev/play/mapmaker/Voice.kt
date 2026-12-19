package dev.play.mapmaker

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/** Text to speech that queues until ready, ducks other audio and suppresses quick repeats. */
class Voice(context: Context, private val enabled: Boolean) {
    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(attrs)
        .build()

    private var ready = false
    private val pending = mutableListOf<String>()
    private val lastSaid = mutableMapOf<String, Long>()
    private var counter = 0
    private var outstanding = 0
    private var onIdle: (() -> Unit)? = null

    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
        main.post {
            if (status == TextToSpeech.SUCCESS) {
                tts.language = Locale.getDefault()
                tts.setAudioAttributes(attrs)
                ready = true
                pending.forEach { utter(it) }
            } else {
                CaptureStatus.addLog("Text to speech unavailable")
            }
            pending.clear()
            if (!ready) fireIdle()
        }
    }

    init {
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) {}
            override fun onDone(id: String?) = main.post { finished() }.let {}
            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) = main.post { finished() }.let {}
        })
    }

    /** Logs and speaks [text]; [key] rate-limits repeats of the same kind of message. */
    fun say(text: String, key: String? = null, minGapMs: Long = 0) {
        CaptureStatus.addLog(text)
        if (key != null) {
            val now = System.currentTimeMillis()
            if (now - (lastSaid[key] ?: 0) < minGapMs) return
            lastSaid[key] = now
        }
        if (!enabled) return
        if (ready) utter(text) else pending += text
    }

    /** Calls [action] once everything queued has been spoken, or after [timeoutMs]. */
    fun whenIdle(timeoutMs: Long, action: () -> Unit) {
        onIdle = action
        if (!enabled || (outstanding == 0 && pending.isEmpty())) fireIdle()
        else main.postDelayed({ fireIdle() }, timeoutMs)
    }

    fun shutdown() {
        tts.stop()
        tts.shutdown()
        audio.abandonAudioFocusRequest(focus)
    }

    private fun utter(text: String) {
        if (outstanding == 0) audio.requestAudioFocus(focus)
        outstanding++
        tts.speak(text, TextToSpeech.QUEUE_ADD, null, "u${counter++}")
    }

    private fun finished() {
        outstanding = (outstanding - 1).coerceAtLeast(0)
        if (outstanding == 0) {
            audio.abandonAudioFocusRequest(focus)
            fireIdle()
        }
    }

    private fun fireIdle() {
        val a = onIdle ?: return
        onIdle = null
        a()
    }
}
