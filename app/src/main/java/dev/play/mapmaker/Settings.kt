package dev.play.mapmaker

import android.content.Context

class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    var intervalSec: Int
        get() = prefs.getInt("intervalSec", 2)
        set(v) = prefs.edit().putInt("intervalSec", v.coerceIn(1, 3600)).apply()

    /** Skip a photo unless we've moved at least this far since the last one; 0 disables. */
    var minDistanceM: Int
        get() = prefs.getInt("minDistanceM", 2)
        set(v) = prefs.edit().putInt("minDistanceM", v.coerceIn(0, 1000)).apply()

    /** Skip photos when GPS accuracy is worse than this; 0 means take photos even without GPS. */
    var maxAccuracyM: Int
        get() = prefs.getInt("maxAccuracyM", 20)
        set(v) = prefs.edit().putInt("maxAccuracyM", v.coerceIn(0, 500)).apply()

    var announceMinutes: Int
        get() = prefs.getInt("announceMinutes", 1)
        set(v) = prefs.edit().putInt("announceMinutes", v.coerceIn(0, 600)).apply()

    var voiceEnabled: Boolean
        get() = prefs.getBoolean("voiceEnabled", true)
        set(v) = prefs.edit().putBoolean("voiceEnabled", v).apply()

    var jpegQuality: Int
        get() = prefs.getInt("jpegQuality", 90)
        set(v) = prefs.edit().putInt("jpegQuality", v.coerceIn(30, 100)).apply()

    /** Index into [RESOLUTIONS]. */
    var resolution: Int
        get() = prefs.getInt("resolution", 0)
        set(v) = prefs.edit().putInt("resolution", v.coerceIn(0, RESOLUTIONS.lastIndex)).apply()

    var stopBatteryPct: Int
        get() = prefs.getInt("stopBatteryPct", 10)
        set(v) = prefs.edit().putInt("stopBatteryPct", v.coerceIn(0, 90)).apply()

    companion object {
        /** Label to long edge in pixels; 0 = camera maximum. */
        val RESOLUTIONS = listOf("Maximum" to 0, "About 3 MP (2048 px)" to 2048, "About 1 MP (1280 px)" to 1280)
    }
}
