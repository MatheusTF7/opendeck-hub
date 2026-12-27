package io.github.matheustf7.opendeckhub;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LanHostPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // "Voltar" sem querer não pode fechar o app e derrubar a sala de todo mundo.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('opendeck:back', { cancelable: true }))",
                    result -> {
                        if (!"false".equals(result)) {
                            moveTaskToBack(true);
                        }
                    }
                );
            }
        });
    }
}
