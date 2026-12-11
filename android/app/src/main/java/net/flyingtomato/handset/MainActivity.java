package net.flyingtomato.handset;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.content.ContentValues;
import android.content.Intent;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.database.Cursor;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.provider.ContactsContract;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.InputStream;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.app.AlertDialog;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;

/**
 * On-device Flying Tomato handset. The client is loaded from packaged assets over a
 * secure https origin so WebCrypto is available. Network is used only for the
 * published chain endpoints and for mesh calls the page itself makes.
 */
public class MainActivity extends Activity {
    private static final String START = "https://appassets.androidplatform.net/assets/www/index.html"
            + ("seed".equals(BuildConfig.FLAVOR) ? "#seed" : "");
    private WebView webView;
    private WebView dappView;
    private FrameLayout frame;
    private Ringtone ringtone;
    private MediaPlayer player;
    private String pendingLink;
    private SeedGate seeds;
    private I2pNode i2p;
    /** Container calls wait on I2P, so they run here and never on the page's own thread. */
    private final ExecutorService dinsPool =
            Executors.newFixedThreadPool(
                    3,
                    task -> {
                        Thread thread = new Thread(task, "dins");
                        thread.setDaemon(true);
                        return thread;
                    });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        seeds = new SeedGate();
        seeds.load(this);
        i2p = new I2pNode(this, seeds);
        try {
            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(
                        new String[] {
                            Manifest.permission.CAMERA,
                            Manifest.permission.RECORD_AUDIO,
                            Manifest.permission.READ_PHONE_STATE
                        },
                        1);
            }
        } catch (Exception ignored) {
            // A phone that refuses the request still opens the screen.
        }
        WebViewAssetLoader loader =
                new WebViewAssetLoader.Builder()
                        .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                        .build();
        webView = new WebView(this);
        frame = new FrameLayout(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        webView.clearCache(true);
        webView.setWebViewClient(
                new WebViewClientCompat() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                        return loader.shouldInterceptRequest(request.getUrl());
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        if (pendingLink != null) deliverLink(pendingLink);
                    }

                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        String url = request.getUrl().toString();
                        if (url.startsWith("sms:") || url.startsWith("smsto:") || url.startsWith("whatsapp:")) {
                            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                            return true;
                        }
                        if (url.startsWith("flyingtomato:") || url.regionMatches(true, 0, "dins:", 0, 5)) {
                            deliverLink(url);
                            return true;
                        }
                        if (handOff(url)) return true;
                        return false;
                    }
                });
        webView.addJavascriptInterface(new Saver(), "Tomato");
        i2p.attach(webView);
        i2p.start();
        webView.setWebChromeClient(
                new WebChromeClient() {
                    @Override
                    public void onPermissionRequest(PermissionRequest request) {
                        runOnUiThread(
                                () -> {
                                    java.util.ArrayList<String> grant = new java.util.ArrayList<>();
                                    for (String resource : request.getResources()) {
                                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                                            grant.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
                                        }
                                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                                            grant.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
                                        }
                                    }
                                    if (grant.isEmpty()) request.deny();
                                    else request.grant(grant.toArray(new String[0]));
                                });
                    }
                });
        setContentView(frame);
        frame.addView(webView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (getIntent().getData() != null) pendingLink = getIntent().getData().toString();
        webView.loadUrl(START);
    }

    private void deliverLink(String url) {
        pendingLink = url;
        if (webView == null) return;
        String quoted = JSONObject.quote(url);
        webView.evaluateJavascript("window.__tomatoOpen && window.__tomatoOpen(" + quoted + ")", null);
    }

    /** Phantom and MetaMask links are not pages this screen can show. The phone opens the app, or the store. */
    private boolean handOff(String url) {
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.US);
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.US);
        boolean wallet =
                scheme.equals("market")
                        || scheme.equals("intent")
                        || scheme.equals("phantom")
                        || scheme.equals("solana")
                        || scheme.equals("ethereum")
                        || scheme.equals("metamask")
                        || host.equals("phantom.app")
                        || host.endsWith(".phantom.app")
                        || host.equals("metamask.app.link")
                        || host.equals("link.metamask.io");
        if (!wallet) return false;
        try {
            Intent intent =
                    scheme.equals("intent")
                            ? Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
                            : new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.setComponent(null);
            intent.setSelector(null);
            startActivity(intent);
        } catch (Exception err) {
            if (scheme.equals("market")) {
                String id = uri.getQueryParameter("id");
                if (id != null && id.matches("[a-zA-Z0-9_.]+")) {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + id)));
                    return true;
                }
            }
            Toast.makeText(this, "That wallet app is not installed on this phone.", Toast.LENGTH_LONG).show();
        }
        return true;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent.getData() != null) deliverLink(intent.getData().toString());
    }

    public class Saver {
        @JavascriptInterface
        public void save(String name, String text) {
            if (seeds.blocked(name) || seeds.blocked(text)) {
                runOnUiThread(
                        () ->
                                Toast.makeText(
                                                MainActivity.this,
                                                "The recovery phrase stays on this phone",
                                                Toast.LENGTH_LONG)
                                        .show());
                return;
            }
            runOnUiThread(
                    () -> {
                        try {
                            if (Build.VERSION.SDK_INT < 29) {
                                // MediaStore.Downloads is Android 10+. Before that, the app's own downloads folder needs no permission.
                                java.io.File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                                if (dir == null || (!dir.mkdirs() && !dir.isDirectory())) throw new IllegalStateException("no folder");
                                String safe = name == null ? "flyingtomato.txt" : name.replaceAll("[^A-Za-z0-9._-]", "_");
                                try (OutputStream out = new java.io.FileOutputStream(new java.io.File(dir, safe))) {
                                    out.write(text.getBytes(StandardCharsets.UTF_8));
                                }
                                Toast.makeText(MainActivity.this, "Saved in Flying Tomato's Downloads folder", Toast.LENGTH_LONG).show();
                                return;
                            }
                            ContentValues values = new ContentValues();
                            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                            values.put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream");
                            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                            if (uri == null) throw new IllegalStateException("no file");
                            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                                if (out == null) throw new IllegalStateException("no stream");
                                out.write(text.getBytes(StandardCharsets.UTF_8));
                            }
                            Toast.makeText(MainActivity.this, "Saved to Downloads", Toast.LENGTH_LONG).show();
                        } catch (Exception err) {
                            Toast.makeText(MainActivity.this, "Could not save the file", Toast.LENGTH_LONG).show();
                        }
                    });
        }

        @JavascriptInterface
        public void saveAsset(String asset, String name) {
            runOnUiThread(() -> writeStream(asset, name));
        }

        @JavascriptInterface
        public void pickContact(String body) {
            if (seeds.leaves(body)) {
                runOnUiThread(
                        () ->
                                Toast.makeText(
                                                MainActivity.this,
                                                "The recovery phrase stays on this phone",
                                                Toast.LENGTH_LONG)
                                        .show());
                return;
            }
            runOnUiThread(
                    () -> {
                        getIntent().putExtra("inviteBody", body);
                        startActivityForResult(
                                new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI),
                                7);
                    });
        }

        @JavascriptInterface
        public void shareText(String app, String text) {
            if (seeds.leaves(text)) {
                runOnUiThread(
                        () ->
                                Toast.makeText(
                                                MainActivity.this,
                                                "The recovery phrase stays on this phone",
                                                Toast.LENGTH_LONG)
                                        .show());
                return;
            }
            runOnUiThread(
                    () -> {
                        Intent send = new Intent(Intent.ACTION_SEND);
                        send.setType("text/plain");
                        send.putExtra(Intent.EXTRA_TEXT, text);
                        if ("whatsapp".equals(app)) send.setPackage("com.whatsapp");
                        try {
                            startActivity(Intent.createChooser(send, "Invite"));
                        } catch (Exception err) {
                            Toast.makeText(MainActivity.this, "That app is not installed", Toast.LENGTH_LONG).show();
                        }
                    });
        }

        @JavascriptInterface
        public String deviceAnchor() {
            return DeviceAnchor.json(MainActivity.this);
        }

        @JavascriptInterface
        public void openSite(String url) {
            if (url == null || !url.startsWith("https://") || seeds.leaves(url)) return;
            runOnUiThread(() -> showSite(url));
        }

        @JavascriptInterface
        public void closeSite() {
            runOnUiThread(() -> {
                if (dappView != null) dappView.setVisibility(View.GONE);
            });
        }

        @JavascriptInterface
        public void web3Ask(String body) {
            if (body == null || seeds.leaves(body)) return;
            runOnUiThread(() -> {
                String id = "";
                String method = "request";
                try {
                    JSONObject json = new JSONObject(body);
                    id = json.optString("id");
                    method = json.optString("method", "request");
                } catch (Exception ignored) {
                    return;
                }
                final String requestId = id;
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("This site asks this phone")
                        .setMessage(method + "\n\nNothing is signed until you tap Approve.")
                        .setNegativeButton("Reject", (dialog, which) -> answerSite(requestId, "0", "You rejected it."))
                        .setPositiveButton("Approve", (dialog, which) -> {
                            if (webView != null) {
                                webView.evaluateJavascript("window.__tomatoSign&&window.__tomatoSign(" + JSONObject.quote(body) + ")", null);
                            }
                        })
                        .show();
            });
        }

        @JavascriptInterface
        public void web3Answer(String id, String ok, String payload) {
            final String requestId = id == null ? "" : id;
            final String good = ok == null ? "0" : ok;
            final String text = payload == null ? "" : payload;
            runOnUiThread(() -> answerSite(requestId, good, text));
        }

        @JavascriptInterface
        public void requestNotify() {
            if (Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 2);
            }
            runOnUiThread(() -> ensureChannels());
        }

        @JavascriptInterface
        public void notify(String channel, String title, String body) {
            if (title == null || body == null || !canNotify()) return;
            if (seeds.leaves(title) || seeds.leaves(body)) return;
            final String lane = channel == null ? "pay" : channel;
            runOnUiThread(() -> showNote(lane, title, body));
        }

        @JavascriptInterface
        public void keepAwake(boolean on) {
            runOnUiThread(
                    () -> {
                        Intent intent = new Intent(MainActivity.this, ListenService.class);
                        if (on) {
                            if (Build.VERSION.SDK_INT >= 26) startForegroundService(intent);
                            else startService(intent);
                        } else {
                            stopService(intent);
                        }
                    });
        }

        @JavascriptInterface
        public void ring() {
            runOnUiThread(() -> playRing());
        }

        @JavascriptInterface
        public void silence() {
            runOnUiThread(() -> stopRing());
        }

        @JavascriptInterface
        public void pickRingtone() {
            runOnUiThread(
                    () -> {
                        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                        intent.setType("audio/*");
                        startActivityForResult(intent, 44);
                    });
        }

        @JavascriptInterface
        public void openExternal(String url) {
            if (url == null || seeds.leaves(url)) return;
            runOnUiThread(() -> handOff(url));
        }

        @JavascriptInterface
        public String i2pStatus() {
            return i2p.statusJson();
        }

        /** The router's bandwidth class (L, O or P) from the page's measurements. Restarts the router only on a change. */
        @JavascriptInterface
        public String i2pBandwidth(String cls) {
            return i2p.setBandwidth(cls);
        }

        @JavascriptInterface
        public String dinsAdmin(String dest, String path, String body) {
            if (seeds.leaves(path) || seeds.leaves(body)) return "{\"error\":\"Refused.\"}";
            return i2p.dins(dest, path, body);
        }

        /** Same as dinsAdmin with the verb the route list names (GET, POST or PUT). */
        @JavascriptInterface
        public String dinsCall(String method, String dest, String path, String body) {
            if (seeds.leaves(path) || seeds.leaves(body)) return "{\"error\":\"Refused.\"}";
            return i2p.dins(method, dest, path, body);
        }

        /** Same call without freezing the page. The answer arrives as window.__ftDins(ticket, text). */
        @JavascriptInterface
        public void dinsAsk(String ticket, String method, String dest, String path, String body) {
            final String id = ticket == null ? "" : ticket;
            if (!id.matches("[A-Za-z0-9_.-]{1,64}")) return;
            dinsPool.execute(
                    () -> {
                        String reply =
                                seeds.leaves(path) || seeds.leaves(body)
                                        ? "{\"error\":\"Refused.\"}"
                                        : i2p.dins(method, dest, path, body);
                        runOnUiThread(
                                () -> {
                                    if (webView != null) {
                                        webView.evaluateJavascript(
                                                "window.__ftDins&&window.__ftDins(" + JSONObject.quote(id) + "," + JSONObject.quote(reply) + ")",
                                                null);
                                    }
                                });
                    });
        }

        /**
         * One line to another phone, peer to peer, with no container in between. The answer arrives as
         * window.__ftDins(ticket, text), the same way container answers do.
         */
        @JavascriptInterface
        public void i2pAsk(String ticket, String dest, String line) {
            final String id = ticket == null ? "" : ticket;
            if (!id.matches("[A-Za-z0-9_.-]{1,64}")) return;
            dinsPool.execute(
                    () -> {
                        String reply = seeds.leaves(line) ? "FT1 refused" : i2p.ask(dest, line);
                        runOnUiThread(
                                () -> {
                                    if (webView != null) {
                                        webView.evaluateJavascript(
                                                "window.__ftDins&&window.__ftDins(" + JSONObject.quote(id) + "," + JSONObject.quote(reply) + ")",
                                                null);
                                    }
                                });
                    });
        }

        /**
         * Opens a stream to another phone for a call or a large file. The answer ("FT1 open <id> ..." or a refusal)
         * arrives as window.__ftDins(ticket, text); lines from the other phone arrive as window.__i2pStream(id, line).
         */
        @JavascriptInterface
        public void i2pStreamOpen(String ticket, String dest, String first) {
            final String id = ticket == null ? "" : ticket;
            if (!id.matches("[A-Za-z0-9_.-]{1,64}")) return;
            dinsPool.execute(
                    () -> {
                        String reply = seeds.leaves(first) ? "FT1 refused" : i2p.streamOpen(dest, first);
                        runOnUiThread(
                                () -> {
                                    if (webView != null) {
                                        webView.evaluateJavascript(
                                                "window.__ftDins&&window.__ftDins(" + JSONObject.quote(id) + "," + JSONObject.quote(reply) + ")",
                                                null);
                                    }
                                });
                    });
        }

        @JavascriptInterface
        public boolean i2pStreamWrite(String id, String line) {
            return i2p.streamWrite(id, line);
        }

        @JavascriptInterface
        public void i2pStreamClose(String id) {
            i2p.streamClose(id);
        }

        /** The phrase-anchored I2P key, so restoring the 24 words restores this phone's address. */
        @JavascriptInterface
        public String i2pAnchor(String priv) {
            return i2p.anchor(priv);
        }

        /** Signed in or not. While nobody is signed in, a ping is answered "away". */
        @JavascriptInterface
        public void i2pPresent(boolean on) {
            i2p.setPresent(on);
        }

        @JavascriptInterface
        public String i2pConnect(String name, String line) {
            if (seeds.leaves(name) || seeds.leaves(line)) {
                return "ERROR The recovery phrase stays on this phone.";
            }
            return i2p.connect(name, line);
        }

        @JavascriptInterface
        public void saveLockKey(String hex) {
            if (hex == null || !hex.matches("[0-9a-fA-F]{64}")) return;
            byte[] raw = hexToBytes(hex);
            runOnUiThread(() -> enrollFingerprint(raw));
        }

        @JavascriptInterface
        public void bioUnlock() {
            runOnUiThread(() -> openFingerprint());
        }
    }

    /**
     * What a website opened in the dApp view may call. Only the wallet request, which the person must
     * approve in a dialog. It cannot reach the container, the lock key, the fingerprint, files or the
     * recovery phrase checks, because those belong to the app's own page.
     */
    public class SiteBridge {
        @JavascriptInterface
        public void web3Ask(String body) {
            new Saver().web3Ask(body);
        }
    }

    private SecretKey screenKey() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (!keys.containsAlias("flying-tomato-screen")) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            KeyGenParameterSpec.Builder spec =
                    new KeyGenParameterSpec.Builder("flying-tomato-screen", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                            .setKeySize(256)
                            .setUserAuthenticationRequired(true);
            if (Build.VERSION.SDK_INT >= 30) {
                spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
            }
            generator.init(spec.build());
            generator.generateKey();
            keys.load(null);
        }
        return (SecretKey) keys.getKey("flying-tomato-screen", null);
    }

    private void enrollFingerprint(byte[] raw) {
        if (Build.VERSION.SDK_INT < 28) {
            Arrays.fill(raw, (byte) 0);
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, screenKey());
            Executor executor = getMainExecutor();
            BiometricPrompt prompt =
                    new BiometricPrompt.Builder(this)
                            .setTitle("Save fingerprint unlock")
                            .setSubtitle("The PIN and password still open the phone")
                            .setNegativeButton("Skip", executor, (dialog, which) -> {
                                Arrays.fill(raw, (byte) 0);
                                dialog.dismiss();
                            })
                            .build();
            prompt.authenticate(
                    new BiometricPrompt.CryptoObject(cipher),
                    new CancellationSignal(),
                    executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            try {
                                Cipher open = result.getCryptoObject() != null ? result.getCryptoObject().getCipher() : cipher;
                                byte[] sealed = open.doFinal(raw);
                                getPreferences(MODE_PRIVATE)
                                        .edit()
                                        .putString("lockIv", Base64.encodeToString(open.getIV(), Base64.NO_WRAP))
                                        .putString("lockCt", Base64.encodeToString(sealed, Base64.NO_WRAP))
                                        .apply();
                            } catch (Exception ignored) {
                                Toast.makeText(MainActivity.this, "Fingerprint was not saved. The PIN and password still work.", Toast.LENGTH_LONG).show();
                            } finally {
                                Arrays.fill(raw, (byte) 0);
                            }
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence errString) {
                            Arrays.fill(raw, (byte) 0);
                        }
                    });
        } catch (Exception ignored) {
            Arrays.fill(raw, (byte) 0);
            Toast.makeText(this, "Fingerprint was not saved. The PIN and password still work.", Toast.LENGTH_LONG).show();
        }
    }

    private void openFingerprint() {
        if (Build.VERSION.SDK_INT < 28 || webView == null) return;
        String iv = getPreferences(MODE_PRIVATE).getString("lockIv", "");
        String ct = getPreferences(MODE_PRIVATE).getString("lockCt", "");
        if (iv.isEmpty() || ct.isEmpty()) {
            Toast.makeText(this, "Save the screen lock and confirm a fingerprint first.", Toast.LENGTH_LONG).show();
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, screenKey(), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            Executor executor = getMainExecutor();
            BiometricPrompt prompt =
                    new BiometricPrompt.Builder(this)
                            .setTitle("Unlock Flying Tomato")
                            .setSubtitle("Fingerprint")
                            .setNegativeButton("Cancel", executor, (dialog, which) -> dialog.dismiss())
                            .build();
            prompt.authenticate(
                    new BiometricPrompt.CryptoObject(cipher),
                    new CancellationSignal(),
                    executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            try {
                                Cipher open = result.getCryptoObject() != null ? result.getCryptoObject().getCipher() : cipher;
                                byte[] plain = open.doFinal(Base64.decode(ct, Base64.NO_WRAP));
                                String hex = bytesToHex(plain);
                                Arrays.fill(plain, (byte) 0);
                                if (webView != null) {
                                    webView.evaluateJavascript("window.__tomatoBio&&window.__tomatoBio(" + JSONObject.quote(hex) + ")", null);
                                }
                            } catch (Exception ignored) {
                                Toast.makeText(MainActivity.this, "The fingerprint did not open the lock.", Toast.LENGTH_LONG).show();
                            }
                        }
                    });
        } catch (Exception ignored) {
            Toast.makeText(this, "The fingerprint did not open the lock.", Toast.LENGTH_LONG).show();
        }
    }

    private static byte[] hexToBytes(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        return out;
    }

    private static String bytesToHex(byte[] raw) {
        StringBuilder out = new StringBuilder(raw.length * 2);
        for (byte value : raw) out.append(String.format(Locale.US, "%02x", value));
        return out.toString();
    }

    private void answerSite(String id, String ok, String payload) {
        if (dappView == null) return;
        boolean good = "1".equals(ok);
        dappView.evaluateJavascript(
                "window.__ftResult&&window.__ftResult("
                        + JSONObject.quote(id)
                        + ","
                        + (good ? "true" : "false")
                        + ","
                        + JSONObject.quote(payload == null ? "" : payload)
                        + ")",
                null);
    }

    private void showSite(String url) {
        if (dappView == null) {
            dappView = new WebView(this);
            WebSettings siteSettings = dappView.getSettings();
            siteSettings.setJavaScriptEnabled(true);
            siteSettings.setDomStorageEnabled(true);
            siteSettings.setAllowFileAccess(false);
            siteSettings.setAllowContentAccess(false);
            dappView.addJavascriptInterface(new SiteBridge(), "Tomato");
            dappView.setWebViewClient(
                    new WebViewClient() {
                        @Override
                        public void onPageStarted(WebView view, String page, android.graphics.Bitmap icon) {
                            view.evaluateJavascript(SITE_WALLET, null);
                        }
                    });
            frame.addView(
                    dappView,
                    new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        }
        dappView.setVisibility(View.VISIBLE);
        dappView.bringToFront();
        dappView.loadUrl(url);
    }

    private static final String SITE_WALLET =
            "(function(){if(window.__ftAsk)return;var pending={};"
                    + "window.__ftResult=function(id,ok,payload){var job=pending[id];if(!job)return;delete pending[id];"
                    + "if(ok){try{job.ok(JSON.parse(payload));}catch(e){job.ok(payload);}}else job.no(new Error(payload||'Rejected.'));};"
                    + "window.__ftAsk=function(method,params){var id=Math.random().toString(16).slice(2);"
                    + "return new Promise(function(ok,no){pending[id]={ok:ok,no:no};Tomato.web3Ask(JSON.stringify({id:id,method:method,params:params}));});};"
                    + "window.ethereum={isFlyingTomato:true,isMetaMask:true,request:function(args){return window.__ftAsk(args.method,args.params||[]);},on:function(){},removeListener:function(){}};"
                    + "function b58(s){var A='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';var z=0;while(s[z]==='1')z++;var n=[];var len=0;"
                    + "for(var i=z;i<s.length;i++){var carry=A.indexOf(s[i]);if(carry<0)throw new Error('bad');for(var j=0;j<len;j++){carry+=n[j]*58;n[j]=carry&255;carry>>=8;}while(carry){n[len++]=carry&255;carry>>=8;}}"
                    + "var out=new Uint8Array(z+len);for(var k=0;k<len;k++)out[z+k]=n[len-1-k];return out;}"
                    + "function hex(bytes){var out='';for(var i=0;i<bytes.length;i++){var h=bytes[i].toString(16);out+=h.length<2?'0'+h:h;}return out;}"
                    + "window.solana={isPhantom:true,isFlyingTomato:true,isConnected:false,publicKey:null,"
                    + "connect:function(){return window.__ftAsk('connect',{}).then(function(address){var key={toString:function(){return address;},toBase58:function(){return address;}};window.solana.publicKey=key;window.solana.isConnected=true;return {publicKey:key};});},"
                    + "signMessage:function(message){return window.__ftAsk('signMessage',{message:hex(message)}).then(function(encoded){return {signature:b58(encoded)};});},"
                    + "signAndSendTransaction:function(tx){var raw=tx.serialize({requireAllSignatures:false,verifySignatures:false});return window.__ftAsk('signAndSendTransaction',{tx:hex(raw)}).then(function(signature){return {signature:signature};});},"
                    + "on:function(){},off:function(){}};"
                    + "window.phantom={solana:window.solana};})();";

    private boolean canNotify() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        String[] ids = {"pay", "people", "market", "forum", "calls"};
        String[] names = {"Payments", "People", "Marketplace", "Forum", "Calls"};
        for (int i = 0; i < ids.length; i++) {
            if (manager.getNotificationChannel(ids[i]) != null) continue;
            int importance = "calls".equals(ids[i]) || "pay".equals(ids[i]) ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT;
            manager.createNotificationChannel(new NotificationChannel(ids[i], names[i], importance));
        }
    }

    private void showNote(String channel, String title, String body) {
        ensureChannels();
        NotificationManager manager = getSystemService(NotificationManager.class);
        Notification note =
                new Notification.Builder(this, channel)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setSmallIcon(android.R.drawable.stat_notify_chat)
                        .setAutoCancel(true)
                        .build();
        manager.notify(title.hashCode() ^ body.hashCode(), note);
    }

    private java.io.File ringFile() {
        return new java.io.File(getFilesDir(), "ringtone");
    }

    private void playRing() {
        stopRing();
        try {
            if (ringFile().isFile()) {
                player = new MediaPlayer();
                player.setDataSource(ringFile().getAbsolutePath());
                player.setLooping(true);
                player.prepare();
                player.start();
                return;
            }
            ringtone = RingtoneManager.getRingtone(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            if (ringtone != null) ringtone.play();
        } catch (Exception err) {
            Toast.makeText(this, "The ring did not play", Toast.LENGTH_LONG).show();
        }
    }

    private void stopRing() {
        if (player != null) {
            player.stop();
            player.release();
            player = null;
        }
        if (ringtone != null) {
            ringtone.stop();
            ringtone = null;
        }
    }

    private void writeStream(String asset, String name) {
        if (Build.VERSION.SDK_INT < 29) {
            Toast.makeText(this, "Saving needs a newer Android", Toast.LENGTH_LONG).show();
            return;
        }
        try (InputStream in = getAssets().open(asset)) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, "application/zip");
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new IllegalStateException("no file");
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IllegalStateException("no stream");
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) >= 0) out.write(buffer, 0, read);
            }
            Toast.makeText(this, "Saved to Downloads", Toast.LENGTH_LONG).show();
        } catch (Exception err) {
            Toast.makeText(this, "Could not save the file", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        if (request == 44) {
            Uri picked = data.getData();
            try (InputStream in = getContentResolver().openInputStream(picked);
                    OutputStream out = new java.io.FileOutputStream(ringFile())) {
                if (in == null) return;
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) >= 0) out.write(buf, 0, n);
                Toast.makeText(this, "Ring saved on this phone", Toast.LENGTH_LONG).show();
            } catch (Exception err) {
                Toast.makeText(this, "That sound was not saved", Toast.LENGTH_LONG).show();
            }
            return;
        }
        if (request != 7) return;
        try (Cursor cursor = getContentResolver().query(data.getData(), new String[] {ContactsContract.CommonDataKinds.Phone.NUMBER}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String number = cursor.getString(0);
                String saved = getIntent().getStringExtra("inviteBody");
                String body = saved == null || saved.isEmpty()
                        ? "Join me on Flying Tomato. Search my @name after you install. It is not on Google Play."
                        : saved;
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("sms:" + number + "?body=" + Uri.encode(body))));
            }
        } catch (Exception err) {
            Toast.makeText(this, "That contact could not be opened", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    public void onBackPressed() {
        if (dappView != null && dappView.getVisibility() == View.VISIBLE) {
            dappView.setVisibility(View.GONE);
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
