package io.github.matheustf7.opendeckhub;

import android.content.Context;
import android.content.Intent;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/** Liga o servidor local à sala, que roda em JavaScript (src/net/appHost.ts). */
@CapacitorPlugin(name = "LanHost")
public class LanHostPlugin extends Plugin implements LocalServer.Listener {

    private static final int PORT = 5180;
    /** Wi-Fi, roteador do próprio celular e cabo; exclui dados móveis e VPN. */
    private static final Pattern LOCAL_NETWORK = Pattern.compile("(wlan|swlan|ap|softap|eth|rndis).*");

    private volatile LocalServer server;

    @PluginMethod
    public void start(PluginCall call) {
        try {
            stopServer();
            Context context = getContext().getApplicationContext();
            server = new LocalServer(PORT, (path) -> context.getAssets().open("public/" + path), this);
        } catch (IOException error) {
            call.reject("Não foi possível abrir a sala neste celular", error);
            return;
        }
        // Mantém o app vivo e o Wi-Fi ativo se o anfitrião trocar de app ou apagar a tela.
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), HostService.class));
        keepScreenOn(true);
        JSObject result = new JSObject();
        result.put("port", server.port());
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopServer();
        call.resolve();
    }

    @PluginMethod
    public void addresses(PluginCall call) {
        JSObject result = new JSObject();
        result.put("addresses", new JSArray(localAddresses()));
        call.resolve(result);
    }

    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public void send(PluginCall call) {
        LocalServer current = server;
        if (current != null) current.send(call.getInt("id", 0), call.getString("data", ""));
    }

    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public void disconnect(PluginCall call) {
        LocalServer current = server;
        if (current != null) current.disconnect(call.getInt("id", 0));
    }

    @Override
    protected void handleOnDestroy() {
        stopServer();
    }

    private void stopServer() {
        if (server == null) return;
        server.close();
        server = null;
        getContext().stopService(new Intent(getContext(), HostService.class));
        keepScreenOn(false);
    }

    private void keepScreenOn(boolean on) {
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private static List<String> localAddresses() {
        List<String> found = new ArrayList<>();
        try {
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!network.isUp() || !LOCAL_NETWORK.matcher(network.getName()).matches()) continue;
                for (InetAddress address : Collections.list(network.getInetAddresses())) {
                    if (address instanceof Inet4Address && !address.isLinkLocalAddress()) {
                        found.add(address.getHostAddress());
                    }
                }
            }
        } catch (SocketException ignored) {
            // Sem rede: a sala mostra como se conectar.
        }
        return found;
    }

    // ---- LocalServer.Listener ----

    @Override
    public void onOpen(int id) {
        emit("open", id, null);
    }

    @Override
    public void onMessage(int id, String text) {
        emit("message", id, text);
    }

    @Override
    public void onClose(int id) {
        emit("close", id, null);
    }

    private void emit(String event, int id, String data) {
        JSObject payload = new JSObject();
        payload.put("id", id);
        if (data != null) payload.put("data", data);
        notifyListeners(event, payload);
    }
}
