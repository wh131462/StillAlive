package com.eternalheart.stillalive.apkinstaller

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

/** 更新下载期间的前台服务：应用切到后台或任务被移除时仍保持下载进程与 CPU 运行。 */
class UpdateDownloadKeepAliveService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onCreate() {
    super.onCreate()
    createChannel(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    startForeground(NOTIFICATION_ID, buildNotification(this))
    ensureWakeLock()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun ensureWakeLock() {
    if (wakeLock?.isHeld == true) return
    val powerManager = getSystemService(PowerManager::class.java)
    wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StillAlive:update-download").apply {
      setReferenceCounted(false)
      acquire(WAKE_LOCK_TIMEOUT_MS)
    }
  }

  companion object {
    private const val CHANNEL_ID = "app-update"
    private const val NOTIFICATION_ID = 42002
    private const val READY_CHANNEL_ID = "app-update-ready"
    private const val READY_NOTIFICATION_ID = 42003
    private const val WAKE_LOCK_TIMEOUT_MS = 60 * 60 * 1000L

    fun start(context: Context) {
      val intent = Intent(context, UpdateDownloadKeepAliveService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
      else context.startService(intent)
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, UpdateDownloadKeepAliveService::class.java))
      context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
    }

    fun notifyDownloaded(context: Context, versionName: String) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
      ) return
      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      createReadyChannel(context)
      val contentIntent = PendingIntent.getActivity(
        context,
        READY_NOTIFICATION_ID,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val notification = NotificationCompat.Builder(context, READY_CHANNEL_ID)
        .setSmallIcon(notificationIcon(context))
        .setColor(Color.rgb(29, 107, 73))
        .setContentTitle("更新 v$versionName 已下载")
        .setContentText("点击返回应用安装")
        .setContentIntent(contentIntent)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setShowWhen(false)
        .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .build()
      context.getSystemService(NotificationManager::class.java).notify(READY_NOTIFICATION_ID, notification)
    }

    fun clearDownloaded(context: Context) {
      context.getSystemService(NotificationManager::class.java).cancel(READY_NOTIFICATION_ID)
    }

    private fun createChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val channel = NotificationChannel(CHANNEL_ID, "应用更新", NotificationManager.IMPORTANCE_LOW).apply {
        description = "下载更新期间保持任务不被系统中断"
        setSound(null, null)
        enableVibration(false)
        setShowBadge(false)
      }
      context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun createReadyChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val channel = NotificationChannel(READY_CHANNEL_ID, "更新安装", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "更新下载完成后提示安装"
        setShowBadge(false)
      }
      context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun buildNotification(context: Context): android.app.Notification =
      NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(notificationIcon(context))
        .setColor(Color.rgb(29, 107, 73))
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setShowWhen(false)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setContentTitle("正在下载更新")
        .setContentText("完成后自动关闭")
        .build()

    private fun notificationIcon(context: Context): Int {
      val identifier = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      return if (identifier != 0) identifier else context.applicationInfo.icon
    }
  }
}
