package net.flyingtomato.handset;

import android.app.Activity;
import android.webkit.WebView;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import org.json.JSONObject;

/** Starts the packaged i2pd binary and speaks SAM to that process only. */
public final class I2pNode {
    private final Activity activity;
    private final SeedGate seeds;
    private volatile WebView webView;
    private volatile String hello = "";
    private volatile String destination = "";
    private volatile String b32 = "";
    private volatile String error = "";
    private volatile String lastLog = "";
    private volatile boolean started;
    private volatile Socket sessionSocket;

    public I2pNode(Activity activity, SeedGate seeds) {
        this.activity = activity;
        this.seeds = seeds;
    }

    public void attach(WebView webView) {
        this.webView = webView;
    }

    public void start() {
        if (started) return;
        started = true;
        Thread thread = new Thread(this::run, "i2pd");
        thread.setDaemon(true);
        thread.start();
    }

    public String statusJson() {
        JSONObject json = new JSONObject();
        try {
            json.put("hello", hello);
            json.put("b32", b32);
            json.put("error", error);
        } catch (Exception ignored) {
            // status is best-effort
        }
        return json.toString();
    }

    /** Version 0.01 entry point. It always meant POST, so it still does. */
    public String dins(String destination, String path, String body) {
        return dins("POST", destination, path, body);
    }

    /** One request to a container over I2P. GET, POST and PUT are the only verbs the route list uses. */
    public String dins(String method, String destination, String path, String body) {
        try {
            String verb = DinsWire.verb(method);
            if (verb == null) return DinsWire.refused("That method is not part of the protocol.");
            if (!DinsWire.pathOk(path)) return DinsWire.refused("That route is not part of the protocol.");
            seeds.assertClear(path);
            seeds.assertClear(body == null ? "" : body);
            if (destination == null || destination.trim().length() < 100) return DinsWire.refused("That destination is not a container.");
            // Building an I2P tunnel can take a while. The read timeout is per read, not per request.
            Socket socket = openSam(60000);
            try {
                String greeted = exchange(socket, "HELLO VERSION MIN=3.0 MAX=3.1\n");
                if (!greeted.contains("RESULT=OK")) return DinsWire.refused("The router did not answer.");
                String ready = exchange(socket, "STREAM CONNECT ID=ft DESTINATION=" + destination.trim() + " SILENT=false\n");
                if (!ready.contains("RESULT=OK")) return DinsWire.refused("The container did not accept the stream.");
                byte[] payload = verb.equals("GET") ? new byte[0] : (body == null ? "{}" : body).getBytes(StandardCharsets.UTF_8);
                OutputStream out = socket.getOutputStream();
                out.write(DinsWire.head(verb, path, payload.length));
                out.write(payload);
                out.flush();
                String reply = DinsWire.body(socket.getInputStream());
                return reply == null ? DinsWire.refused("The container's reply was larger than this phone reads.") : reply;
            } finally {
                socket.close();
            }
        } catch (Exception err) {
            return DinsWire.refused("The container did not answer.");
        }
    }

    public String connect(String name, String line) {
        try {
            seeds.assertClear(name);
            seeds.assertClear(line);
            if (b32.isEmpty()) return "Waiting for others to join the network.";
            String lookup = sam("NAMING LOOKUP NAME=" + name.trim() + "\n", 20000);
            if (!lookup.contains("RESULT=OK")) throw new IllegalStateException(lookup);
            String value = field(lookup, "VALUE");
            if (value.isEmpty()) throw new IllegalStateException("SAM did not return a destination.");
            Socket socket = openSam(25000);
            try {
                String greeted = exchange(socket, "HELLO VERSION MIN=3.0 MAX=3.1\n");
                if (!greeted.contains("RESULT=OK")) throw new IllegalStateException(greeted);
                String ready = exchange(socket, "STREAM CONNECT ID=ft DESTINATION=" + value + " SILENT=false\n");
                if (!ready.contains("RESULT=OK")) throw new IllegalStateException(ready);
                OutputStream out = socket.getOutputStream();
                out.write((line.replace("\n", " ") + "\n").getBytes(StandardCharsets.UTF_8));
                out.flush();
                return readLine(socket);
            } finally {
                socket.close();
            }
        } catch (Exception err) {
            return "Waiting for others to join the network.";
        }
    }

    private void run() {
        try {
            File dir = new File(activity.getFilesDir(), "i2pd");
            if (!dir.mkdirs() && !dir.isDirectory()) throw new IllegalStateException("No data directory.");
            copyAssets("i2pd/certificates", new File(dir, "certificates"));
            File conf = new File(dir, "i2pd.conf");
            File logFile = new File(dir, "i2pd.log");
            write(
                    conf,
                    "ipv4=true\nipv6=false\nnotransit=true\nbandwidth=L\nnat=false\nupnp.enabled=false\n"
                            + "sam.enabled=true\nsam.address=127.0.0.1\nsam.port=7656\n"
                            + "log=file\nloglevel=warn\nlogfile="
                            + logFile.getAbsolutePath()
                            + "\ndaemon=false\n");
            File packed = new File(activity.getApplicationInfo().nativeLibraryDir, "libi2pd.so");
            if (!packed.isFile()) throw new IllegalStateException("The I2P router binary is not in this build.");
            if (portOpen()) {
                error = "Port 7656 is already in use, so this phone did not start its own router.";
                return;
            }
            File exec = new File(dir, "i2pd.bin");
            if (!exec.isFile() || exec.length() != packed.length()) copyFile(packed, exec);
            exec.setExecutable(true, false);
            ProcessBuilder builder =
                    new ProcessBuilder(
                            exec.getAbsolutePath(),
                            "--datadir",
                            dir.getAbsolutePath(),
                            "--conf",
                            conf.getAbsolutePath());
            builder.directory(dir);
            builder.redirectErrorStream(true);
            Process process = builder.start();
            Thread logger =
                    new Thread(
                            () -> {
                                try (BufferedReader reader =
                                        new BufferedReader(new InputStreamReader(process.getInputStream()))) {
                                    String line;
                                    while ((line = reader.readLine()) != null) remember(line);
                                } catch (Exception ignored) {
                                    // the router process ended
                                }
                            },
                            "i2pd-log");
            logger.setDaemon(true);
            logger.start();
            long deadline = System.currentTimeMillis() + 90000L;
            while (System.currentTimeMillis() < deadline && !portOpen()) {
                if (!process.isAlive()) return;
                Thread.sleep(400);
            }
            if (!portOpen()) {
                return;
            }
            hello = sam("HELLO VERSION MIN=3.0 MAX=3.1\n", 20000);
            if (!hello.contains("RESULT=OK")) throw new IllegalStateException(hello);
            sessionSocket = openSam(120000);
            String greeted = exchange(sessionSocket, "HELLO VERSION MIN=3.0 MAX=3.1\n");
            if (!greeted.contains("RESULT=OK")) throw new IllegalStateException(greeted);
            String session = exchange(sessionSocket, "SESSION CREATE STYLE=STREAM ID=ft DESTINATION=TRANSIENT\n");
            if (!session.contains("RESULT=OK")) throw new IllegalStateException(session);
            destination = field(session, "DESTINATION");
            b32 = base32(sha256(i2p64(destination))) + ".b32.i2p";
            acceptLoop();
        } catch (Exception err) {
            if (err.getMessage() != null && err.getMessage().contains("not in this build")) error = err.getMessage();
        }
    }

    private void acceptLoop() {
        while (!activity.isFinishing()) {
            Socket socket = null;
            try {
                socket = openSam(0);
                String helloLine = exchange(socket, "HELLO VERSION MIN=3.0 MAX=3.1\n");
                if (!helloLine.contains("RESULT=OK")) throw new IllegalStateException(helloLine);
                String accepted = exchange(socket, "STREAM ACCEPT ID=ft SILENT=false\n");
                if (!accepted.contains("RESULT=OK")) throw new IllegalStateException(accepted);
                socket.setSoTimeout(0);
                String identity = readLine(socket);
                if (identity.isEmpty()) throw new IllegalStateException("The inbound stream had no peer.");
                String payload = readLine(socket);
                deliver(payload);
                OutputStream out = socket.getOutputStream();
                out.write("FT1 accepted\n".getBytes(StandardCharsets.UTF_8));
                out.flush();
            } catch (Exception err) {
                try {
                    Thread.sleep(2000);
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return;
                }
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                        // already closed
                    }
                }
            }
        }
    }

    private void deliver(String payload) {
        if (seeds.leaves(payload)) return;
        WebView view = webView;
        if (view == null) return;
        String quoted = JSONObject.quote(payload);
        activity.runOnUiThread(
                () -> view.evaluateJavascript("window.__i2pInbound && window.__i2pInbound(" + quoted + ")", null));
    }

    private String sam(String command, int timeoutMs) throws Exception {
        Socket socket = openSam(timeoutMs);
        try {
            String greeted = exchange(socket, "HELLO VERSION MIN=3.0 MAX=3.1\n");
            if (!greeted.contains("RESULT=OK")) return greeted;
            return exchange(socket, command);
        } finally {
            socket.close();
        }
    }

    private Socket openSam(int timeoutMs) throws Exception {
        Socket socket = new Socket();
        socket.connect(new InetSocketAddress("127.0.0.1", 7656), Math.max(timeoutMs, 5000));
        socket.setSoTimeout(timeoutMs == 0 ? 0 : timeoutMs);
        return socket;
    }

    private static String exchange(Socket socket, String command) throws Exception {
        OutputStream out = socket.getOutputStream();
        out.write(command.getBytes(StandardCharsets.UTF_8));
        out.flush();
        return readLine(socket);
    }

    private static String readLine(Socket socket) throws Exception {
        ByteArrayOutputStream raw = new ByteArrayOutputStream();
        InputStream in = socket.getInputStream();
        while (true) {
            int next = in.read();
            if (next < 0) break;
            if (next == '\n') break;
            if (next != '\r') raw.write(next);
            if (raw.size() > 20000) break;
        }
        return raw.toString(StandardCharsets.UTF_8);
    }

    private static String field(String line, String key) {
        String needle = key + "=";
        int at = line.indexOf(needle);
        if (at < 0) return "";
        int start = at + needle.length();
        int end = line.indexOf(' ', start);
        return end < 0 ? line.substring(start) : line.substring(start, end);
    }

    private void remember(String line) {
        String next = (lastLog + " " + line).trim();
        if (next.length() > 280) next = next.substring(next.length() - 280);
        lastLog = next;
    }

    /** A refused connect means the router has not opened the port yet. It is not a seed-phrase refusal. */
    private static boolean portOpen() {
        Socket socket = new Socket();
        try {
            socket.connect(new InetSocketAddress("127.0.0.1", 7656), 400);
            return true;
        } catch (Exception refused) {
            return false;
        } finally {
            try {
                socket.close();
            } catch (Exception ignored) {
                // already closed
            }
        }
    }

    private static void copyFile(File from, File to) throws Exception {
        try (InputStream in = new FileInputStream(from);
                OutputStream out = new FileOutputStream(to)) {
            in.transferTo(out);
        }
    }

    private void copyAssets(String assetPath, File dest) throws Exception {
        String[] names = activity.getAssets().list(assetPath);
        if (names != null && names.length > 0) {
            if (!dest.mkdirs() && !dest.isDirectory()) return;
            for (String name : names) copyAssets(assetPath + "/" + name, new File(dest, name));
            return;
        }
        File parent = dest.getParentFile();
        if (parent != null) parent.mkdirs();
        try (InputStream in = activity.getAssets().open(assetPath);
                OutputStream out = new FileOutputStream(dest)) {
            in.transferTo(out);
        }
    }

    private static void write(File file, String text) throws Exception {
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static final String I2P64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-~";

    private static byte[] i2p64(String text) {
        String clean = text.replace("=", "");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int buffer = 0;
        int bits = 0;
        for (int i = 0; i < clean.length(); i++) {
            int value = I2P64.indexOf(clean.charAt(i));
            if (value < 0) continue;
            buffer = (buffer << 6) | value;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out.write((buffer >> bits) & 0xff);
            }
        }
        return out.toByteArray();
    }

    private static byte[] sha256(byte[] data) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(data);
    }

    private static String base32(byte[] data) {
        String alphabet = "abcdefghijklmnopqrstuvwxyz234567";
        StringBuilder out = new StringBuilder();
        int buffer = 0;
        int bits = 0;
        for (byte item : data) {
            buffer = (buffer << 8) | (item & 0xff);
            bits += 8;
            while (bits >= 5) {
                bits -= 5;
                out.append(alphabet.charAt((buffer >> bits) & 31));
            }
        }
        if (bits > 0) out.append(alphabet.charAt((buffer << (5 - bits)) & 31));
        return out.toString().toLowerCase(Locale.US);
    }
}
