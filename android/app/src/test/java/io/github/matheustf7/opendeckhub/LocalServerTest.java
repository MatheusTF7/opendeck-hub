package io.github.matheustf7.opendeckhub;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class LocalServerTest {

    private final BlockingQueue<String> events = new LinkedBlockingQueue<>();
    private LocalServer server;

    @Before
    public void start() throws IOException {
        server = new LocalServer(0, (path) -> {
            if (!path.equals("index.html") && !path.equals("assets/a.js")) throw new FileNotFoundException(path);
            return new ByteArrayInputStream(path.getBytes(StandardCharsets.UTF_8));
        }, new LocalServer.Listener() {
            @Override
            public void onOpen(int id) {
                events.add("open " + id);
            }

            @Override
            public void onMessage(int id, String text) {
                events.add(id + ": " + text);
                server.send(id, "eco " + text);
            }

            @Override
            public void onClose(int id) {
                events.add("close " + id);
            }
        });
    }

    @After
    public void stop() {
        server.close();
    }

    private final class Client implements AutoCloseable {
        final Socket socket = new Socket("127.0.0.1", server.port());
        final DataInputStream in = new DataInputStream(socket.getInputStream());

        Client() throws IOException {
            socket.setSoTimeout(5_000);
        }

        String request(String text) throws IOException {
            socket.getOutputStream().write((text + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            StringBuilder header = new StringBuilder();
            while (header.indexOf("\r\n\r\n") < 0) header.append((char) in.readUnsignedByte());
            return header.toString();
        }

        String upgrade(String host, String origin) throws IOException {
            return request("GET /play HTTP/1.1\r\nHost: " + host + "\r\nOrigin: " + origin +
                "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==");
        }

        void join() throws IOException {
            String host = "127.0.0.1:" + server.port();
            assertTrue(upgrade(host, "http://" + host).startsWith("HTTP/1.1 101"));
        }

        void frame(int first, byte[] data) throws IOException {
            byte[] out = new byte[8 + data.length];
            out[0] = (byte) first;
            out[1] = (byte) (0x80 | 126);
            out[2] = (byte) (data.length >> 8);
            out[3] = (byte) data.length;
            for (int i = 0; i < 4; i++) out[4 + i] = (byte) (i + 1);
            for (int i = 0; i < data.length; i++) out[8 + i] = (byte) (data[i] ^ ((i & 3) + 1));
            socket.getOutputStream().write(out);
        }

        String text() throws IOException {
            assertEquals(0x81, in.readUnsignedByte());
            int length = in.readUnsignedByte();
            byte[] data = new byte[length == 126 ? in.readUnsignedShort() : length];
            in.readFully(data);
            return new String(data, StandardCharsets.UTF_8);
        }

        @Override
        public void close() throws IOException {
            socket.close();
        }
    }

    private String event() throws InterruptedException {
        return events.poll(5, TimeUnit.SECONDS);
    }

    private static byte[] utf8(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    @Test
    public void serveArquivosNaMesmaConexao() throws Exception {
        try (Client client = new Client()) {
            String page = client.request("GET / HTTP/1.1\r\nHost: x");
            assertTrue(page, page.startsWith("HTTP/1.1 200") && page.contains("text/html") && page.contains("no-cache"));
            client.in.readFully(new byte["index.html".length()]);
            assertTrue(client.request("HEAD /assets/a.js?v=1 HTTP/1.1\r\nHost: x").contains("immutable"));
            for (String path : new String[] { "/nada.js", "/../index.html", "/%2e%2e/index.html", "//index.html", "/.env" }) {
                assertTrue(path, client.request("GET " + path + " HTTP/1.1\r\nHost: x").startsWith("HTTP/1.1 404"));
            }
            assertTrue(client.request("POST / HTTP/1.1\r\nContent-Length: 3").startsWith("HTTP/1.1 405"));
        }
    }

    @Test
    public void chaveDoExemploDaEspecificacao() {
        assertEquals("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", LocalServer.acceptKey("dGhlIHNhbXBsZSBub25jZQ=="));
    }

    @Test
    public void trocaMensagensInclusiveFragmentadasELongas() throws Exception {
        try (Client client = new Client()) {
            client.join();
            assertEquals("open 1", event());
            client.frame(0x81, utf8("olá"));
            assertEquals("eco olá", client.text());
            client.frame(0x01, utf8("par"));
            client.frame(0x80, utf8("tida"));
            assertEquals("eco partida", client.text());
            char[] many = new char[4000];
            Arrays.fill(many, 'a');
            client.frame(0x81, utf8(new String(many)));
            assertEquals("eco " + new String(many), client.text());
            client.frame(0x88, new byte[] { 3, (byte) 0xE8 });
            assertEquals(0x88, client.in.readUnsignedByte());
        }
        for (int i = 0; i < 3; i++) event();
        assertEquals("close 1", event());
    }

    @Test
    public void recusaOutrosSites() throws Exception {
        String host = "127.0.0.1:" + server.port();
        String[][] refused = { { host, "http://evil.com" }, { "evil.com", "http://evil.com" }, { host, "null" } };
        for (String[] pair : refused) {
            try (Client client = new Client()) {
                assertTrue(client.upgrade(pair[0], pair[1]).startsWith("HTTP/1.1 403"));
            }
        }
        assertTrue(events.isEmpty());
    }

    @Test
    public void derrubaMensagemGrandeDemaisSemAfetarOsOutros() throws Exception {
        try (Client good = new Client(); Client bad = new Client()) {
            good.join();
            assertEquals("open 1", event());
            bad.join();
            assertEquals("open 2", event());
            bad.frame(0x81, new byte[5000]);
            assertEquals("close 2", event());
            good.frame(0x81, utf8("oi"));
            assertEquals("eco oi", good.text());
        }
    }

    @Test
    public void anfitriaoPodeDesconectarDepoisDeAvisar() throws Exception {
        try (Client client = new Client()) {
            client.join();
            assertEquals("open 1", event());
            server.send(1, "tchau");
            server.disconnect(1);
            assertEquals("tchau", client.text());
            assertEquals(0x88, client.in.readUnsignedByte());
            assertEquals("close 1", event());
        }
    }
}
