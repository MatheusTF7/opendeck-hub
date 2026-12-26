package io.github.matheustf7.opendeckhub;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/** Enquanto a sala está aberta, impede o Android de congelar o app ou desligar o Wi-Fi. */
public class HostService extends Service {

    private static final String CHANNEL = "sala";
    /** Limite de segurança, caso algo impeça o encerramento normal. */
    private static final long MAX_HOSTING_MS = 6 * 60 * 60 * 1000L;

    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ServiceCompat.startForeground(
            this,
            1,
            notification(),
            Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE : 0
        );
        if (cpu == null) {
            cpu = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "opendeck:sala");
            cpu.acquire(MAX_HOSTING_MS);
            int mode = Build.VERSION.SDK_INT >= 29
                ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            wifi = getApplicationContext().getSystemService(WifiManager.class).createWifiLock(mode, "opendeck:sala");
            wifi.acquire();
        }
        // Sem o app não há sala: não adianta o sistema recriar só o serviço.
        return START_NOT_STICKY;
    }

    private Notification notification() {
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, getString(R.string.room_channel), NotificationManager.IMPORTANCE_LOW)
        );
        PendingIntent open = PendingIntent.getActivity(
            this,
            0,
            new Intent(this, MainActivity.class),
            PendingIntent.FLAG_IMMUTABLE
        );
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_spade)
            .setContentTitle(getString(R.string.room_open))
            .setContentText(getString(R.string.room_open_hint))
            .setContentIntent(open)
            .setOngoing(true)
            .build();
    }

    @Override
    public void onDestroy() {
        if (cpu != null && cpu.isHeld()) cpu.release();
        if (wifi != null && wifi.isHeld()) wifi.release();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
