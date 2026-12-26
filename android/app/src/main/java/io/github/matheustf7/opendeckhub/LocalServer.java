package io.github.matheustf7.opendeckhub;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.BindException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;

/**
 * Servidor mínimo para a rede local: entrega os arquivos do jogo e abre o WebSocket da sala
 * na mesma porta. Não conhece Android nem o jogo; só repassa mensagens de texto.
 * Qualquer aparelho da rede pode se conectar, então tudo o que chega tem limite de tamanho.
 */
final class LocalServer implements Closeable {

    interface Files {
        /** Lança IOException se o arquivo não existe. */
        InputStream open(String path) throws IOException;
    }

    /** Chamado em threads do servidor; para cada conexão, sempre em ordem. */
    interface Listener {
        void onOpen(int id);
        void onMessage(int id, String text);
        void onClose(int id);
    }

    static final String SOCKET_PATH = "/play";
    private static final int MAX_CONNECTIONS = 48;
    private static final int MAX_HEADER = 8192;
    private static final int MAX_MESSAGE = 4096;
    private static final int MAX_QUEUED = 128;
    private static final int HTTP_TIMEOUT_MS = 15_000;
    private static final int SOCKET_TIMEOUT_MS = 30_000;
    private static final Pattern SAFE_PATH = Pattern.compile("(/[A-Za-z0-9_-][A-Za-z0-9._-]*)+");
    private static final Pattern DIRECT_HOST = Pattern.compile("(localhost|[\\d.]+)(:\\d+)?");
    /** Marca o fim da fila de envio. */
    private static final byte[] END = new byte[0];

    private final ServerSocket server;
    private final Files files;
    private final Listener listener;
    private final Semaphore slots = new Semaphore(MAX_CONNECTIONS);
    private final AtomicInteger nextId = new AtomicInteger(1);
    private final Map<Socket, Boolean> open = new ConcurrentHashMap<>();
    private final Map<Integer, Peer> peers = new ConcurrentHashMap<>();
    private final Map<String, Body> cache = new ConcurrentHashMap<>();

    /** Usa `port` ou, se estiver ocupada, uma das dez seguintes. */
    LocalServer(int port, Files files, Listener listener) throws IOException {
        this.files = files;
        this.listener = listener;
        this.server = bind(port);
        thread("accept", this::acceptLoop);
    }

    private static ServerSocket bind(int port) throws IOException {
        for (int candidate = port; ; candidate++) {
            ServerSocket socket = new ServerSocket();
            try {
                socket.setReuseAddress(true);
                socket.bind(new InetSocketAddress(candidate));
                return socket;
            } catch (BindException error) {
                socket.close();
                if (port == 0 || candidate >= port + 10) throw error;
            }
        }
    }

    int port() {
        return server.getLocalPort();
    }

    void send(int id, String text) {
        Peer peer = peers.get(id);
        if (peer != null) peer.enqueue(frame(0x1, text.getBytes(StandardCharsets.UTF_8)));
    }

    /** Fecha depois de enviar o que já estava na fila. */
    void disconnect(int id) {
        Peer peer = peers.get(id);
        if (peer == null) return;
        peer.enqueue(frame(0x8, new byte[] { 0x03, (byte) 0xE8 }));
        peer.enqueue(END);
    }

    @Override
    public void close() {
        closeQuietly(server);
        for (Socket socket : open.keySet()) closeQuietly(socket);
    }

    private void acceptLoop() {
        while (!server.isClosed()) {
            Socket socket;
            try {
                socket = server.accept();
            } catch (IOException error) {
                continue;
            }
            if (!slots.tryAcquire()) {
                closeQuietly(socket);
                continue;
            }
            open.put(socket, true);
            if (server.isClosed()) closeQuietly(socket);
            thread("conn", () -> {
                try {
                    socket.setTcpNoDelay(true);
                    serve(socket);
                } catch (IOException | RuntimeException ignored) {
                    // Conexão perdida ou pedido inválido: só esta conexão termina.
                } finally {
                    closeQuietly(socket);
                    open.remove(socket);
                    slots.release();
                }
            });
        }
    }

    // ---- HTTP ----

    private void serve(Socket socket) throws IOException {
        socket.setSoTimeout(HTTP_TIMEOUT_MS);
        DataInputStream in = new DataInputStream(new BufferedInputStream(socket.getInputStream()));
        OutputStream out = socket.getOutputStream();
        while (true) {
            Request request = readRequest(in);
            if (request == null) return;
            if (request.path.equals(SOCKET_PATH)) {
                if (accept(request, out)) talk(socket, in, out);
                return;
            }
            // Nenhum pedido legítimo tem corpo; sem ler o corpo, a conexão não pode continuar.
            boolean hasBody = request.headers.containsKey("content-length") ||
                request.headers.containsKey("transfer-encoding");
            if (hasBody || !(request.method.equals("GET") || request.method.equals("HEAD"))) {
                status(out, "405 Method Not Allowed");
                return;
            }
            respond(request, out);
            if ("close".equalsIgnoreCase(request.headers.get("connection"))) return;
        }
    }

    private static final class Request {
        String method;
        String path;
        final Map<String, String> headers = new HashMap<>();
    }

    private static Request readRequest(InputStream in) throws IOException {
        ByteArrayOutputStream header = new ByteArrayOutputStream();
        int matched = 0;
        while (matched < 4) {
            int next = in.read();
            if (next < 0) return null;
            if (header.size() >= MAX_HEADER) throw new IOException("Cabeçalho grande demais");
            header.write(next);
            if (next == (matched % 2 == 0 ? '\r' : '\n')) matched++;
            else matched = next == '\r' ? 1 : 0;
        }
        String[] lines = new String(header.toByteArray(), StandardCharsets.ISO_8859_1).split("\r\n");
        String[] start = lines[0].split(" ");
        if (start.length != 3) throw new IOException("Pedido inválido");
        Request request = new Request();
        request.method = start[0];
        request.path = start[1].split("\\?", 2)[0];
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon <= 0) continue;
            String name = lines[i].substring(0, colon).toLowerCase(Locale.ROOT);
            request.headers.put(name, lines[i].substring(colon + 1).trim());
        }
        return request;
    }

    private static final class Body {
        final byte[] plain;
        final byte[] gzip;

        Body(byte[] plain) throws IOException {
            this.plain = plain;
            ByteArrayOutputStream packed = new ByteArrayOutputStream();
            try (GZIPOutputStream gzip = new GZIPOutputStream(packed)) {
                gzip.write(plain);
            }
            this.gzip = packed.toByteArray();
        }
    }

    private void respond(Request request, OutputStream out) throws IOException {
        String path = request.path.equals("/") ? "/index.html" : request.path;
        Body body = SAFE_PATH.matcher(path).matches() ? load(path.substring(1)) : null;
        if (body == null) {
            status(out, "404 Not Found");
            return;
        }
        String accepted = request.headers.get("accept-encoding");
        boolean packed = accepted != null && accepted.contains("gzip") && body.gzip.length < body.plain.length;
        byte[] data = packed ? body.gzip : body.plain;
        // O Vite põe um hash no nome de tudo em assets/, então esses nunca mudam.
        String caching = path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
        String header = "HTTP/1.1 200 OK\r\nContent-Type: " + contentType(path) +
            "\r\nContent-Length: " + data.length +
            "\r\nCache-Control: " + caching +
            "\r\nVary: Accept-Encoding\r\nX-Content-Type-Options: nosniff\r\n" +
            (packed ? "Content-Encoding: gzip\r\n" : "") + "\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        if (request.method.equals("GET")) out.write(data);
        out.flush();
    }

    private Body load(String path) throws IOException {
        Body cached = cache.get(path);
        if (cached != null) return cached;
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        try (InputStream in = files.open(path)) {
            byte[] buffer = new byte[16_384];
            for (int read; (read = in.read(buffer)) > 0; ) data.write(buffer, 0, read);
        } catch (IOException missing) {
            return null;
        }
        Body body = new Body(data.toByteArray());
        cache.put(path, body);
        return body;
    }

    private static String contentType(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html; charset=utf-8";
            case "js": return "text/javascript; charset=utf-8";
            case "css": return "text/css; charset=utf-8";
            case "svg": return "image/svg+xml";
            case "woff2": return "font/woff2";
            default: return "application/octet-stream";
        }
    }

    private static void status(OutputStream out, String status) throws IOException {
        String response = "HTTP/1.1 " + status + "\r\nContent-Length: 0\r\n\r\n";
        out.write(response.getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
    }

    // ---- WebSocket (RFC 6455) ----

    private static boolean accept(Request request, OutputStream out) throws IOException {
        String host = request.headers.getOrDefault("host", "");
        String key = request.headers.get("sec-websocket-key");
        // Só páginas servidas por este aparelho entram: barra outros sites e DNS rebinding.
        if (!DIRECT_HOST.matcher(host).matches() || !("http://" + host).equals(request.headers.get("origin"))) {
            status(out, "403 Forbidden");
            return false;
        }
        if (key == null || !"websocket".equalsIgnoreCase(request.headers.get("upgrade"))) {
            status(out, "400 Bad Request");
            return false;
        }
        String response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Sec-WebSocket-Accept: " + acceptKey(key) + "\r\n\r\n";
        out.write(response.getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
        return true;
    }

    static String acceptKey(String key) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-1").digest(
                (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.ISO_8859_1)
            );
            return Base64.getEncoder().encodeToString(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }

    /** Fila de envio própria: um celular lento não atrasa os outros. */
    private static final class Peer {
        final Socket socket;
        final BlockingQueue<byte[]> outbox = new LinkedBlockingQueue<>(MAX_QUEUED);

        Peer(Socket socket) {
            this.socket = socket;
        }

        void enqueue(byte[] data) {
            if (!outbox.offer(data)) closeQuietly(socket);
        }

        void writeLoop(OutputStream out) {
            try {
                for (byte[] data; (data = outbox.take()) != END; ) out.write(data);
            } catch (IOException | InterruptedException ignored) {
                // A leitura percebe o fechamento e avisa quem precisa.
            } finally {
                closeQuietly(socket);
            }
        }
    }

    private void talk(Socket socket, DataInputStream in, OutputStream out) throws IOException {
        socket.setSoTimeout(SOCKET_TIMEOUT_MS);
        int id = nextId.getAndIncrement();
        Peer peer = new Peer(socket);
        peers.put(id, peer);
        Thread writer = thread("send", () -> peer.writeLoop(out));
        try {
            listener.onOpen(id);
            readLoop(id, peer, in);
        } finally {
            peers.remove(id);
            listener.onClose(id);
            peer.enqueue(END);
            finish(writer);
        }
    }

    /** Dá um instante para a despedida sair; se o outro lado sumiu, não espera mais. */
    private static void finish(Thread writer) {
        try {
            writer.join(1_000);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    private void readLoop(int id, Peer peer, DataInputStream in) throws IOException {
        ByteArrayOutputStream message = new ByteArrayOutputStream();
        boolean reading = false;
        while (true) {
            int first = in.readUnsignedByte();
            int second = in.readUnsignedByte();
            boolean last = (first & 0x80) != 0;
            int opcode = first & 0x0F;
            // Extensões não foram negociadas, e todo quadro de cliente precisa ser mascarado.
            if ((first & 0x70) != 0 || (second & 0x80) == 0) throw new IOException("Quadro inválido");
            long length = second & 0x7F;
            if (length == 126) length = in.readUnsignedShort();
            else if (length == 127) length = in.readLong();
            if (length < 0 || length + message.size() > MAX_MESSAGE) throw new IOException("Mensagem grande demais");
            if (opcode >= 0x8 && (length > 125 || !last)) throw new IOException("Quadro inválido");
            byte[] mask = new byte[4];
            in.readFully(mask);
            byte[] data = new byte[(int) length];
            in.readFully(data);
            for (int i = 0; i < data.length; i++) data[i] ^= mask[i & 3];

            switch (opcode) {
                case 0x0:
                case 0x1:
                    if (reading == (opcode == 0x1)) throw new IOException("Quadro fora de ordem");
                    message.write(data);
                    reading = !last;
                    if (last) {
                        listener.onMessage(id, new String(message.toByteArray(), StandardCharsets.UTF_8));
                        message.reset();
                    }
                    break;
                case 0x8:
                    peer.enqueue(frame(0x8, data.length >= 2 ? Arrays.copyOf(data, 2) : new byte[0]));
                    peer.enqueue(END);
                    return;
                case 0x9:
                    peer.enqueue(frame(0xA, data));
                    break;
                case 0xA:
                    break;
                default:
                    throw new EOFException("Tipo de quadro não aceito");
            }
        }
    }

    private static byte[] frame(int opcode, byte[] data) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(data.length + 10);
        out.write(0x80 | opcode);
        if (data.length < 126) {
            out.write(data.length);
        } else if (data.length < 65_536) {
            out.write(126);
            out.write(data.length >> 8);
            out.write(data.length);
        } else {
            out.write(127);
            for (int shift = 56; shift >= 0; shift -= 8) out.write((int) ((long) data.length >> shift));
        }
        out.write(data, 0, data.length);
        return out.toByteArray();
    }

    private static Thread thread(String name, Runnable body) {
        Thread thread = new Thread(body, "opendeck-" + name);
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static void closeQuietly(Closeable closeable) {
        try {
            closeable.close();
        } catch (IOException ignored) {
            // Já estava fechado.
        }
    }
}
