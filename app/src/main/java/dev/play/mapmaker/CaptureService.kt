package dev.play.mapmaker

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.GeomagneticField
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Size
import android.view.OrientationEventListener
import android.view.Surface
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.CameraState
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.exifinterface.media.ExifInterface
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.Observer
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.io.File
import java.io.IOException
import java.io.Writer
import java.text.SimpleDateFormat
import java.time.Instant
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.roundToInt
import kotlin.math.roundToLong

class CaptureService : LifecycleService() {

    companion object {
        const val ACTION_START = "dev.play.mapmaker.START"
        const val ACTION_STOP = "dev.play.mapmaker.STOP"
        private const val CHANNEL = "capture"
        private const val NOTIF_ID = 1
        private const val FIX_STALE_MS = 10_000L
        private const val GPS_REMIND_MS = 120_000L
        private const val STILL_ANNOUNCE_MS = 15_000L
        private const val STORAGE_STOP_BYTES = 100L shl 20
        private const val STORAGE_WARN_BYTES = 500L shl 20
    }

    private enum class Gps { WAITING, OK, WEAK, LOST }

    private lateinit var settings: Settings
    private lateinit var voice: Voice
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val io = ioExecutor.asCoroutineDispatcher()

    private var cameraProvider: ProcessCameraProvider? = null
    private var camera: Camera? = null
    private var imageCapture: ImageCapture? = null
    private var cameraError = false
    private var needsRebind = false
    private val cameraStateObserver = Observer<CameraState> { onCameraState(it) }

    private var loopJob: Job? = null
    private var stopping = false
    private var wakeLock: PowerManager.WakeLock? = null
    private var session = ""
    private var photoCsv: Writer? = null
    private var trackCsv: Writer? = null

    private var gps = Gps.WAITING
    private var gpsSince = 0L
    private var lastGpsReminder = 0L
    private var lastPhotoLoc: Location? = null
    private var stillSince = 0L
    private var stillAnnounced = false
    private var consecutiveFailures = 0
    private var storageWarned = false
    private var batteryWarned = false
    private var startedAt = 0L
    private var lastProgress = 0L
    private var deviceRotation = Surface.ROTATION_0
    private val rot = FloatArray(9)

    // region lifecycle

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        when (intent?.action) {
            ACTION_STOP -> if (::voice.isInitialized) stopCapture("Mapping stopped.") else stopSelf()
            else -> if (!CaptureStatus.running && !stopping) begin()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (CaptureStatus.running) {
            CaptureStatus.addLog("Mapping was interrupted by the system")
            teardown()
        }
        if (::voice.isInitialized) voice.shutdown()
        wakeLock?.takeIf { it.isHeld }?.release()
        ioExecutor.shutdown()
        super.onDestroy()
    }

    private fun begin() {
        settings = Settings(this)
        voice = Voice(this, settings.voiceEnabled)
        createChannel()
        try {
            ServiceCompat.startForeground(
                this, NOTIF_ID, notification("Starting"),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            )
        } catch (e: Exception) {
            CaptureStatus.addLog("Could not start in the foreground: ${e.message}")
            stopSelf()
            return
        }

        CaptureStatus.reset()
        session = SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.US).format(Date())
        try {
            photoCsv = openCsv("photos.csv",
                "file,time_utc,latitude,longitude,altitude_m,accuracy_m,heading_true_deg,pitch_deg,speed_mps,gps_bearing_deg")
            trackCsv = openCsv("track.csv",
                "time_utc,latitude,longitude,altitude_m,accuracy_m,speed_mps,bearing_deg")
        } catch (e: Exception) {
            voice.say("Cannot create files on the phone. ${e.message}")
            voice.whenIdle(6000) { shutdownService() }
            return
        }
        CaptureStatus.folder = "Pictures/MapMaker/$session"
        CaptureStatus.running = true

        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MapMaker:capture")
            .apply { acquire(12 * 60 * 60 * 1000L) }

        val every = settings.intervalSec
        val moveNote = if (settings.minDistanceM > 0) ", after moving at least ${settings.minDistanceM} metres" else ""
        voice.say("Mapping started. One photo every ${plural(every, "second")}$moveNote.")

        startLocation()
        startSensors()
        orientation.enable()
        getSystemService(PowerManager::class.java).addThermalStatusListener(mainExecutor, thermalListener)
        gps = Gps.WAITING
        gpsSince = SystemClock.elapsedRealtime()
        startedAt = gpsSince
        lastProgress = gpsSince
        if (settings.maxAccuracyM > 0) voice.say("Waiting for GPS.")

        loopJob = lifecycleScope.launch {
            if (!bindCamera()) {
                stopCapture("Could not open the camera.")
                return@launch
            }
            while (isActive && !stopping) {
                val t0 = SystemClock.elapsedRealtime()
                tick()
                delay((settings.intervalSec * 1000L - (SystemClock.elapsedRealtime() - t0)).coerceAtLeast(250))
            }
        }
    }

    private fun stopCapture(message: String) {
        if (stopping) return
        stopping = true
        teardown()
        val summary = "$message ${plural(CaptureStatus.photos, "photo")} saved."
        voice.say(summary)
        updateNotification(summary)
        voice.whenIdle(10_000) { shutdownService() }
    }

    private fun teardown() {
        CaptureStatus.running = false
        loopJob?.cancel()
        runCatching { getSystemService(LocationManager::class.java).removeUpdates(locationListener) }
        runCatching { getSystemService(SensorManager::class.java).unregisterListener(sensorListener) }
        runCatching { getSystemService(PowerManager::class.java).removeThermalStatusListener(thermalListener) }
        orientation.disable()
        camera?.cameraInfo?.cameraState?.removeObserver(cameraStateObserver)
        runCatching { cameraProvider?.unbindAll() }
        val p = photoCsv; val t = trackCsv
        photoCsv = null; trackCsv = null
        ioExecutor.execute { runCatching { p?.close() }; runCatching { t?.close() } }
    }

    private fun shutdownService() {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    // endregion
    // region main loop

    private suspend fun tick() {
        if (!checkBattery() || !checkStorage()) return
        if (needsRebind) {
            needsRebind = false
            CaptureStatus.addLog("Reconnecting to the camera")
            if (!bindCamera()) needsRebind = true
        }

        val requireGps = settings.maxAccuracyM > 0
        val fix = updateGpsState()
        val usable = fix.takeIf { gps == Gps.OK }
        updateNotification(statusLine())
        announceProgress()

        if (requireGps && usable == null) { CaptureStatus.skipped++; return }
        if (!movedEnough(usable)) { CaptureStatus.skipped++; return }
        if (cameraError || stopping) { CaptureStatus.skipped++; return }

        val ic = imageCapture ?: return
        val heading = CaptureStatus.headingDeg
        val pitch = CaptureStatus.pitchDeg
        val takenAt = System.currentTimeMillis()
        try {
            val file = withTimeout(15_000) { takePhoto(ic) }
            withContext(io) {
                val trueHeading = heading?.let { h -> usable?.let { normalise(h + declination(it)) } }
                writeExif(file, usable, trueHeading ?: heading, trueHeading != null, pitch)
                val name = "MM_${SimpleDateFormat("yyyyMMdd_HHmmss_SSS", Locale.US).format(Date(takenAt))}.jpg"
                savePhoto(file, name, takenAt)
                logPhoto(name, takenAt, usable, trueHeading ?: heading, pitch)
            }
            onPhotoSaved(usable)
        } catch (e: ImageCaptureException) {
            onCaptureFailure(captureErrorText(e))
        } catch (e: TimeoutCancellationException) {
            onCaptureFailure("The camera is not responding.")
        } catch (e: IOException) {
            onCaptureFailure("Could not save the photo. ${e.message ?: ""}")
        } catch (e: SecurityException) {
            onCaptureFailure("Permission problem. ${e.message ?: ""}")
        }
    }

    private fun onPhotoSaved(fix: Location?) {
        consecutiveFailures = 0
        val prev = lastPhotoLoc
        if (fix != null) {
            if (prev != null) CaptureStatus.distanceM += prev.distanceTo(fix)
            lastPhotoLoc = fix
        }
        val n = ++CaptureStatus.photos
        if (n == 1) voice.say("First photo saved.")
        updateNotification(statusLine())
    }

    private fun announceProgress() {
        val everyMs = settings.announceMinutes * 60_000L
        val now = SystemClock.elapsedRealtime()
        if (everyMs <= 0 || now - lastProgress < everyMs) return
        lastProgress = now
        val mins = ((now - startedAt + 30_000) / 60_000).toInt()
        voice.say("${plural(mins, "minute")}. ${plural(CaptureStatus.photos, "photo")}, " +
            "${distanceText(CaptureStatus.distanceM)}, battery ${batteryPct()} percent.")
    }

    private fun onCaptureFailure(reason: String) {
        CaptureStatus.failures++
        consecutiveFailures++
        voice.say("Photo failed. $reason", key = "fail", minGapMs = 20_000)
        if (consecutiveFailures == 5) needsRebind = true
        if (consecutiveFailures >= 15) stopCapture("The camera keeps failing, so mapping has stopped.")
    }

    private fun movedEnough(fix: Location?): Boolean {
        val min = settings.minDistanceM
        val prev = lastPhotoLoc
        if (min <= 0 || fix == null || prev == null || fix.distanceTo(prev) >= min) {
            if (stillAnnounced) voice.say("Moving again. Photos resumed.")
            stillAnnounced = false
            stillSince = 0
            return true
        }
        val now = SystemClock.elapsedRealtime()
        if (stillSince == 0L) stillSince = now
        if (!stillAnnounced && now - stillSince >= STILL_ANNOUNCE_MS) {
            voice.say("Not moving. Photos paused until you move.")
            stillAnnounced = true
        }
        return false
    }

    // endregion
    // region gps

    @SuppressLint("MissingPermission")
    private fun startLocation() {
        val lm = getSystemService(LocationManager::class.java)
        if (!lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            voice.say("Location is turned off. Please turn it on in quick settings.")
        }
        try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, locationListener, mainLooper)
        } catch (e: SecurityException) {
            voice.say("Location permission is missing. Photos will not be geotagged.")
        }
    }

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(loc: Location) {
            CaptureStatus.lastFix = loc
            val line = "${iso(loc.time)},${f(loc.latitude, 7)},${f(loc.longitude, 7)}," +
                "${opt(loc.hasAltitude(), loc.altitude)},${opt(loc.hasAccuracy(), loc.accuracy.toDouble())}," +
                "${opt(loc.hasSpeed(), loc.speed.toDouble())},${opt(loc.hasBearing(), loc.bearing.toDouble())}"
            ioExecutor.execute { appendLine(trackCsv, line) }
        }

        override fun onProviderDisabled(provider: String) {
            voice.say("Location has been turned off. Please turn it back on.")
        }

        override fun onProviderEnabled(provider: String) {
            voice.say("Location is back on.")
        }
    }

    /** Re-evaluates GPS quality with hysteresis, announcing changes. Returns the latest fix. */
    private fun updateGpsState(): Location? {
        val fix = CaptureStatus.lastFix
        val max = settings.maxAccuracyM.takeIf { it > 0 } ?: Int.MAX_VALUE
        val ageMs = fix?.let { (SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos) / 1_000_000 }
        val acc = fix?.takeIf { it.hasAccuracy() }?.accuracy ?: Float.MAX_VALUE
        val limit = if (gps == Gps.OK) max * 1.5f else max.toFloat()
        val next = when {
            fix == null -> if (gps == Gps.WAITING) Gps.WAITING else Gps.LOST
            ageMs!! > FIX_STALE_MS -> Gps.LOST
            settings.maxAccuracyM > 0 && acc > limit -> Gps.WEAK
            else -> Gps.OK
        }
        val now = SystemClock.elapsedRealtime()
        val requireGps = settings.maxAccuracyM > 0
        val paused = if (requireGps) " Photos paused." else " Photos will not be geotagged."
        if (next != gps) {
            val accText = if (acc < Float.MAX_VALUE) "accuracy ${acc.roundToInt()} metres" else ""
            when (next) {
                Gps.OK -> voice.say(if (gps == Gps.WAITING) "GPS locked, $accText." else "GPS is good again, $accText.", "gps", 15_000)
                Gps.WEAK -> voice.say("GPS is weak, $accText.$paused", "gps", 15_000)
                Gps.LOST -> voice.say("GPS signal lost.$paused", "gps", 15_000)
                Gps.WAITING -> {}
            }
            gps = next
            gpsSince = now
            lastGpsReminder = now
        } else if (next != Gps.OK && now - gpsSince > GPS_REMIND_MS && now - lastGpsReminder > GPS_REMIND_MS) {
            lastGpsReminder = now
            val mins = ((now - gpsSince) / 60_000).toInt()
            voice.say("Still no good GPS after ${plural(mins, "minute")}. Try moving to open sky.$paused")
        }
        return fix
    }

    private fun declination(loc: Location): Float =
        GeomagneticField(loc.latitude.toFloat(), loc.longitude.toFloat(), loc.altitude.toFloat(), loc.time).declination

    // endregion
    // region sensors

    private fun startSensors() {
        val sm = getSystemService(SensorManager::class.java)
        val rv = sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
        if (rv == null) {
            voice.say("This phone has no compass sensor, so photos will have no heading.")
        } else {
            sm.registerListener(sensorListener, rv, SensorManager.SENSOR_DELAY_UI)
        }
        sm.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD)?.let {
            sm.registerListener(sensorListener, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
    }

    private val sensorListener = object : SensorEventListener {
        override fun onSensorChanged(e: SensorEvent) {
            if (e.sensor.type != Sensor.TYPE_ROTATION_VECTOR) return
            SensorManager.getRotationMatrixFromVector(rot, e.values)
            // The back camera looks along the device's -Z axis; world axes are east, north, up.
            val east = -rot[2].toDouble()
            val north = -rot[5].toDouble()
            val up = -rot[8].toDouble()
            CaptureStatus.headingDeg = normalise(Math.toDegrees(atan2(east, north)))
            CaptureStatus.pitchDeg = Math.toDegrees(asin(up.coerceIn(-1.0, 1.0)))
        }

        override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {
            if (sensor.type == Sensor.TYPE_MAGNETIC_FIELD && accuracy == SensorManager.SENSOR_STATUS_UNRELIABLE) {
                voice.say("The compass needs calibrating. Wave the phone in a figure of eight.", "compass", 600_000)
            }
        }
    }

    private val orientation by lazy {
        object : OrientationEventListener(this) {
            override fun onOrientationChanged(deg: Int) {
                if (deg == ORIENTATION_UNKNOWN) return
                val r = when (deg) {
                    in 45 until 135 -> Surface.ROTATION_270
                    in 135 until 225 -> Surface.ROTATION_180
                    in 225 until 315 -> Surface.ROTATION_90
                    else -> Surface.ROTATION_0
                }
                if (r != deviceRotation) {
                    deviceRotation = r
                    imageCapture?.targetRotation = r
                }
            }
        }
    }

    private val thermalListener = PowerManager.OnThermalStatusChangedListener { status ->
        when {
            status >= PowerManager.THERMAL_STATUS_CRITICAL -> stopCapture("The phone is too hot, so mapping has stopped.")
            status >= PowerManager.THERMAL_STATUS_SEVERE -> voice.say("Warning, the phone is overheating. Consider stopping.", "heat", 60_000)
            status >= PowerManager.THERMAL_STATUS_MODERATE -> voice.say("The phone is getting warm.", "warm", 300_000)
        }
    }

    // endregion
    // region camera

    private suspend fun bindCamera(): Boolean = try {
        val provider = cameraProvider ?: ProcessCameraProvider.awaitInstance(this).also { cameraProvider = it }
        camera?.cameraInfo?.cameraState?.removeObserver(cameraStateObserver)
        provider.unbindAll()

        val longEdge = Settings.RESOLUTIONS[settings.resolution].second
        val selector = ResolutionSelector.Builder()
            .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
        if (longEdge == 0) {
            selector.setAllowedResolutionMode(ResolutionSelector.PREFER_HIGHER_RESOLUTION_OVER_CAPTURE_RATE)
                .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY)
        } else {
            selector.setResolutionStrategy(
                ResolutionStrategy(Size(longEdge, longEdge * 3 / 4), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)
            )
        }
        val ic = ImageCapture.Builder()
            .setCaptureMode(ImageCapture.CAPTURE_MODE_MAXIMIZE_QUALITY)
            .setJpegQuality(settings.jpegQuality)
            .setTargetRotation(deviceRotation)
            .setResolutionSelector(selector.build())
            .build()
        val cam = provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, ic)
        cam.cameraInfo.cameraState.observe(this, cameraStateObserver)
        camera = cam
        imageCapture = ic
        cameraError = false
        true
    } catch (e: Exception) {
        voice.say("Camera error. ${e.message ?: "Unknown problem."}", "camera", 30_000)
        false
    }

    private fun onCameraState(state: CameraState) {
        val err = state.error
        if (err != null) {
            if (!cameraError) {
                cameraError = true
                voice.say(cameraStateErrorText(err.code))
            }
            if (err.type == CameraState.ErrorType.CRITICAL && state.type == CameraState.Type.CLOSED) needsRebind = true
        } else if (cameraError && state.type == CameraState.Type.OPEN) {
            cameraError = false
            voice.say("Camera is working again. Photos resumed.")
        }
    }

    private suspend fun takePhoto(ic: ImageCapture): File = suspendCancellableCoroutine { cont ->
        val file = File(cacheDir, "shot_${System.nanoTime()}.jpg")
        val opts = ImageCapture.OutputFileOptions.Builder(file).build()
        ic.takePicture(opts, ioExecutor, object : ImageCapture.OnImageSavedCallback {
            override fun onImageSaved(output: ImageCapture.OutputFileResults) {
                if (cont.isActive) cont.resume(file) else file.delete()
            }

            override fun onError(exception: ImageCaptureException) {
                file.delete()
                if (cont.isActive) cont.resumeWithException(exception)
            }
        })
    }

    private fun captureErrorText(e: ImageCaptureException) = when (e.imageCaptureError) {
        ImageCapture.ERROR_CAMERA_CLOSED -> "The camera was closed."
        ImageCapture.ERROR_FILE_IO -> "Could not write the photo."
        ImageCapture.ERROR_INVALID_CAMERA -> "The camera is unavailable."
        ImageCapture.ERROR_CAPTURE_FAILED -> "The capture did not complete."
        else -> e.message ?: "Unknown camera problem."
    }

    private fun cameraStateErrorText(code: Int) = when (code) {
        CameraState.ERROR_CAMERA_IN_USE, CameraState.ERROR_MAX_CAMERAS_IN_USE ->
            "Another app is using the camera. Photos paused until it is free."
        CameraState.ERROR_CAMERA_DISABLED -> "The camera has been disabled on this phone. Photos paused."
        CameraState.ERROR_DO_NOT_DISTURB_MODE_ENABLED -> "Do not disturb is blocking the camera. Photos paused."
        CameraState.ERROR_CAMERA_FATAL_ERROR -> "The camera crashed. Trying to reconnect."
        else -> "The camera was interrupted. Photos paused."
    }

    // endregion
    // region files

    private fun openCsv(name: String, header: String): Writer {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, "text/csv")
            put(MediaStore.MediaColumns.RELATIVE_PATH, "Documents/MapMaker/$session")
        }
        val uri = contentResolver.insert(MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
            ?: throw IOException("Storage refused $name")
        val w = contentResolver.openOutputStream(uri, "w")?.bufferedWriter() ?: throw IOException("Cannot open $name")
        w.write(header)
        w.write("\n")
        w.flush()
        return w
    }

    private fun appendLine(w: Writer?, line: String) {
        if (w == null) return
        try {
            w.write(line)
            w.write("\n")
            w.flush()
        } catch (e: IOException) {
            CaptureStatus.addLog("Could not write log: ${e.message}")
        }
    }

    private fun writeExif(file: File, fix: Location?, heading: Double?, headingTrue: Boolean, pitch: Double?) {
        val exif = ExifInterface(file)
        if (fix != null) {
            exif.setGpsInfo(fix)
            exif.setAttribute(ExifInterface.TAG_GPS_MAP_DATUM, "WGS-84")
            if (fix.hasAccuracy()) exif.setAttribute(ExifInterface.TAG_GPS_H_POSITIONING_ERROR, rational(fix.accuracy.toDouble()))
        }
        if (heading != null) {
            exif.setAttribute(ExifInterface.TAG_GPS_IMG_DIRECTION, rational(heading))
            exif.setAttribute(ExifInterface.TAG_GPS_IMG_DIRECTION_REF, if (headingTrue) "T" else "M")
        }
        val json = buildString {
            append("{\"session\":\"").append(session).append('"')
            heading?.let { append(",\"heading_deg\":").append(f(it, 1)).append(",\"heading_ref\":\"").append(if (headingTrue) "true" else "magnetic").append('"') }
            pitch?.let { append(",\"pitch_deg\":").append(f(it, 1)) }
            fix?.takeIf { it.hasAccuracy() }?.let { append(",\"accuracy_m\":").append(f(it.accuracy.toDouble(), 1)) }
            append('}')
        }
        exif.setAttribute(ExifInterface.TAG_USER_COMMENT, json)
        exif.setAttribute(ExifInterface.TAG_IMAGE_DESCRIPTION, "MapMaker $session")
        exif.saveAttributes()
    }

    private fun savePhoto(file: File, name: String, takenAt: Long) {
        try {
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, name)
                put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/MapMaker/$session")
                put(MediaStore.Images.Media.DATE_TAKEN, takenAt)
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = contentResolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
                ?: throw IOException("Storage refused the photo")
            try {
                val out = contentResolver.openOutputStream(uri) ?: throw IOException("Cannot open photo for writing")
                out.use { o -> file.inputStream().use { it.copyTo(o) } }
                contentResolver.update(uri, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
            } catch (e: Exception) {
                contentResolver.delete(uri, null, null)
                throw e
            }
        } finally {
            file.delete()
        }
    }

    private fun logPhoto(name: String, takenAt: Long, fix: Location?, heading: Double?, pitch: Double?) {
        val line = listOf(
            name, iso(takenAt),
            fix?.let { f(it.latitude, 7) } ?: "",
            fix?.let { f(it.longitude, 7) } ?: "",
            fix?.let { opt(it.hasAltitude(), it.altitude) } ?: "",
            fix?.let { opt(it.hasAccuracy(), it.accuracy.toDouble()) } ?: "",
            heading?.let { f(it, 1) } ?: "",
            pitch?.let { f(it, 1) } ?: "",
            fix?.let { opt(it.hasSpeed(), it.speed.toDouble()) } ?: "",
            fix?.let { opt(it.hasBearing(), it.bearing.toDouble()) } ?: "",
        ).joinToString(",")
        appendLine(photoCsv, line)
    }

    // endregion
    // region health checks

    private fun batteryPct(): Int =
        getSystemService(BatteryManager::class.java).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)

    private fun checkBattery(): Boolean {
        val bm = getSystemService(BatteryManager::class.java)
        if (bm.isCharging) return true
        val pct = batteryPct()
        val stopAt = settings.stopBatteryPct
        if (stopAt > 0 && pct <= stopAt) {
            stopCapture("Battery is at $pct percent, so mapping has stopped.")
            return false
        }
        if (!batteryWarned && pct <= stopAt + 10) {
            batteryWarned = true
            voice.say("Battery low, $pct percent. Mapping will stop at $stopAt percent.")
        }
        return true
    }

    @Suppress("DEPRECATION")
    private fun checkStorage(): Boolean {
        val free = StatFs(Environment.getExternalStorageDirectory().path).availableBytes
        if (free < STORAGE_STOP_BYTES) {
            stopCapture("The phone is out of storage, so mapping has stopped.")
            return false
        }
        if (!storageWarned && free < STORAGE_WARN_BYTES) {
            storageWarned = true
            voice.say("Storage is nearly full, ${free shr 20} megabytes left.")
        }
        return true
    }

    // endregion
    // region notification and formatting

    private fun createChannel() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Mapping", NotificationManager.IMPORTANCE_LOW))
    }

    private fun notification(text: String) = NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.ic_notify)
        .setContentTitle("Map Maker")
        .setContentText(text)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(
            PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        )
        .addAction(
            0, "Stop",
            PendingIntent.getService(
                this, 1, Intent(this, CaptureService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE
            )
        )
        .build()

    private fun updateNotification(text: String) {
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIF_ID, notification(text)) }
    }

    private fun statusLine(): String {
        val acc = CaptureStatus.lastFix?.takeIf { it.hasAccuracy() }?.accuracy?.roundToInt()
        val gpsText = when (gps) {
            Gps.OK -> "GPS ±${acc} m"
            Gps.WEAK -> "GPS weak ±${acc} m"
            Gps.LOST -> "GPS lost"
            Gps.WAITING -> "waiting for GPS"
        }
        return "${CaptureStatus.photos} photos, ${distanceText(CaptureStatus.distanceM)}, $gpsText"
    }

    private fun plural(n: Int, word: String) = if (n == 1) "1 $word" else "$n ${word}s"

    private fun distanceText(m: Double) =
        if (m < 1000) plural(m.roundToInt(), "metre") else String.format(Locale.US, "%.1f kilometres", m / 1000)

    private fun normalise(deg: Double) = ((deg % 360) + 360) % 360

    private fun rational(x: Double) = "${(x * 100).roundToLong()}/100"

    private fun iso(ms: Long) = Instant.ofEpochMilli(ms).toString()

    private fun f(x: Double, places: Int) = String.format(Locale.US, "%.${places}f", x)

    private fun opt(has: Boolean, x: Double) = if (has) f(x, 2) else ""

    // endregion
}
