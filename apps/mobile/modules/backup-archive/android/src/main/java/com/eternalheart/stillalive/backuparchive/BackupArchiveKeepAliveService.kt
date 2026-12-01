package com.eternalheart.stillalive.backuparchive

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/** 导出期间的前台服务：让系统在用户切到后台时保持进程与打包任务存活。 */
class BackupArchiveKeepAliveService : Service() {
  override fun onCreate() {
    super.onCreate()
    createChannel(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    startForeground(NOTIFICATION_ID, buildNotification(this))
    return START_NOT_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    private const val CHANNEL_ID = "backup-export"
    private const val NOTIFICATION_ID = 42001

    fun start(context: Context) {
      val intent = Intent(context, BackupArchiveKeepAliveService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent)
      else context.startService(intent)
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, BackupArchiveKeepAliveService::class.java))
      context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
    }

    private fun createChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val channel = NotificationChannel(CHANNEL_ID, "备份导出", NotificationManager.IMPORTANCE_LOW).apply {
        description = "导出备份期间保持任务不被系统中断"
        setSound(null, null)
        enableVibration(false)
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
        .setContentTitle("正在导出备份")
        .setContentText("完成后会自动关闭")
        .build()

    private fun notificationIcon(context: Context): Int {
      val identifier = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      return if (identifier != 0) identifier else context.applicationInfo.icon
    }
  }
}
