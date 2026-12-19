package dev.play.mapmaker

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings as AndroidSettings
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import java.util.Locale
import kotlin.math.roundToInt

class MainActivity : Activity() {

    private lateinit var settings: Settings
    private lateinit var status: TextView
    private lateinit var details: TextView
    private lateinit var log: TextView
    private lateinit var start: Button
    private lateinit var stop: Button
    private lateinit var interval: EditText
    private lateinit var minDistance: EditText
    private lateinit var maxAccuracy: EditText
    private lateinit var announceMinutes: EditText
    private lateinit var jpegQuality: EditText
    private lateinit var stopBattery: EditText
    private lateinit var resolution: Spinner
    private lateinit var voice: Switch

    private val handler = Handler(Looper.getMainLooper())
    private val refresher = object : Runnable {
        override fun run() {
            refresh()
            handler.postDelayed(this, 1000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        settings = Settings(this)

        status = findViewById(R.id.status)
        details = findViewById(R.id.details)
        log = findViewById(R.id.log)
        start = findViewById(R.id.start)
        stop = findViewById(R.id.stop)
        interval = findViewById(R.id.interval)
        minDistance = findViewById(R.id.minDistance)
        maxAccuracy = findViewById(R.id.maxAccuracy)
        announceMinutes = findViewById(R.id.announceMinutes)
        jpegQuality = findViewById(R.id.jpegQuality)
        stopBattery = findViewById(R.id.stopBattery)
        resolution = findViewById(R.id.resolution)
        voice = findViewById(R.id.voice)

        resolution.adapter = ArrayAdapter(
            this, android.R.layout.simple_spinner_dropdown_item, Settings.RESOLUTIONS.map { it.first }
        )
        loadSettings()

        start.setOnClickListener { onStartPressed() }
        stop.setOnClickListener {
            stop.isEnabled = false
            startService(Intent(this, CaptureService::class.java).setAction(CaptureService.ACTION_STOP))
            handler.postDelayed({ refresh() }, 300)
        }
    }

    override fun onResume() {
        super.onResume()
        handler.post(refresher)
    }

    override fun onPause() {
        handler.removeCallbacks(refresher)
        if (!CaptureStatus.running) saveSettings()
        super.onPause()
    }

    private fun loadSettings() {
        interval.setText(settings.intervalSec.toString())
        minDistance.setText(settings.minDistanceM.toString())
        maxAccuracy.setText(settings.maxAccuracyM.toString())
        announceMinutes.setText(settings.announceMinutes.toString())
        jpegQuality.setText(settings.jpegQuality.toString())
        stopBattery.setText(settings.stopBatteryPct.toString())
        resolution.setSelection(settings.resolution)
        voice.isChecked = settings.voiceEnabled
    }

    private fun saveSettings() {
        fun EditText.int(fallback: Int) = text.toString().toIntOrNull() ?: fallback
        settings.intervalSec = interval.int(settings.intervalSec)
        settings.minDistanceM = minDistance.int(settings.minDistanceM)
        settings.maxAccuracyM = maxAccuracy.int(settings.maxAccuracyM)
        settings.announceMinutes = announceMinutes.int(settings.announceMinutes)
        settings.jpegQuality = jpegQuality.int(settings.jpegQuality)
        settings.stopBatteryPct = stopBattery.int(settings.stopBatteryPct)
        settings.resolution = resolution.selectedItemPosition
        settings.voiceEnabled = voice.isChecked
        loadSettings()
    }

    private fun neededPermissions(): List<String> {
        val all = mutableListOf(
            Manifest.permission.CAMERA,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        )
        if (Build.VERSION.SDK_INT >= 33) all += Manifest.permission.POST_NOTIFICATIONS
        return all.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
    }

    private fun onStartPressed() {
        if (CaptureStatus.running) return
        saveSettings()
        val missing = neededPermissions()
        if (missing.isNotEmpty()) {
            requestPermissions(missing.toTypedArray(), 1)
            return
        }
        launch()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val essential = listOf(Manifest.permission.CAMERA, Manifest.permission.ACCESS_FINE_LOCATION)
        if (essential.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) {
            launch()
        } else {
            Toast.makeText(this, "Camera and precise location permissions are needed", Toast.LENGTH_LONG).show()
        }
    }

    private fun launch() {
        val lm = getSystemService(LocationManager::class.java)
        if (!lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            Toast.makeText(this, "Please turn on location", Toast.LENGTH_LONG).show()
            startActivity(Intent(AndroidSettings.ACTION_LOCATION_SOURCE_SETTINGS))
        }
        start.isEnabled = false
        startForegroundService(Intent(this, CaptureService::class.java).setAction(CaptureService.ACTION_START))
        handler.postDelayed({ refresh() }, 300)
    }

    private fun refresh() {
        val running = CaptureStatus.running
        status.text = if (running) "Mapping: ${CaptureStatus.photos} photos" else "Stopped"
        start.isEnabled = !running
        stop.isEnabled = running
        start.text = if (running) "Mapping…" else "Start"
        listOf(interval, minDistance, maxAccuracy, announceMinutes, jpegQuality, stopBattery, resolution, voice)
            .forEach { it.isEnabled = !running }

        val fix = CaptureStatus.lastFix
        details.text = buildString {
            if (fix != null) {
                append(String.format(Locale.US, "GPS   %.6f, %.6f", fix.latitude, fix.longitude))
                if (fix.hasAccuracy()) append("  ±${fix.accuracy.roundToInt()} m")
                append('\n')
            } else {
                append("GPS   no fix yet\n")
            }
            CaptureStatus.headingDeg?.let { h ->
                append("View  heading ${h.roundToInt()}° (magnetic), pitch ${CaptureStatus.pitchDeg?.roundToInt() ?: 0}°\n")
            }
            append(String.format(Locale.US, "Dist  %.0f m   skipped %d   failed %d\n",
                CaptureStatus.distanceM, CaptureStatus.skipped, CaptureStatus.failures))
            if (CaptureStatus.folder.isNotEmpty()) {
                append("Saved ${CaptureStatus.folder}\n")
                append("Logs  ${CaptureStatus.folder.replace("Pictures/", "Documents/")}")
            }
        }
        log.text = CaptureStatus.logText()
    }
}
