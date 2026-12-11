package net.flyingtomato.handset;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;
import android.telephony.TelephonyManager;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Locale;
import org.json.JSONObject;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.KeyPairGenerator;

/**
 * SHA-512 of this phone's firmware id, the hardware public key, and the IMEI
 * when the OS actually returns it. The key is created again after a reinstall,
 * so a restored hash will not match until the words and wallet file open.
 */
public final class DeviceAnchor {
    private static final String ALIAS = "flying-tomato-anchor";
    private static String cached;

    private DeviceAnchor() {}

    public static String json(Context context) {
        if (cached != null) return cached;
        cached = build(context);
        return cached;
    }

    private static String build(Context context) {
        String imeiState = "refused";
        String imei = "";
        try {
            if (context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                imeiState = "permission";
            } else {
                TelephonyManager phone = (TelephonyManager) context.getSystemService(Context.TELEPHONY_SERVICE);
                if (phone != null) imei = phone.getImei();
                imeiState = imei == null || imei.isEmpty() ? "empty" : "read";
                if (imei == null) imei = "";
            }
        } catch (SecurityException refused) {
            imeiState = "refused";
            imei = "";
        }
        boolean keystore = false;
        String publicKey = "";
        try {
            publicKey = publicKey();
            keystore = true;
        } catch (Exception err) {
            publicKey = "keystore-unavailable";
        }
        String androidId = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID);
        if (androidId == null) androidId = "";
        String material =
                "firmware:"
                        + Build.FINGERPRINT
                        + "\nandroid:"
                        + androidId
                        + "\nimei:"
                        + imeiState
                        + ":"
                        + imei
                        + "\nkey:"
                        + publicKey;
        JSONObject json = new JSONObject();
        try {
            json.put("hash", sha512(material));
            json.put("imei", imeiState);
            json.put("keystore", keystore);
        } catch (Exception ignored) {
            // the caller treats a bad object as no anchor
        }
        return json.toString();
    }

    /** The hardware public key is stable. A fresh signature is not, so it is not part of the hash. */
    private static String publicKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(ALIAS)) {
            KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
            generator.initialize(
                    new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                            .setDigests(KeyProperties.DIGEST_SHA512)
                            .setUserAuthenticationRequired(false)
                            .build());
            generator.generateKeyPair();
            store.load(null);
        }
        java.security.cert.Certificate cert = store.getCertificate(ALIAS);
        if (cert == null) throw new IllegalStateException("anchor key has no certificate");
        PublicKey key = cert.getPublicKey();
        if (key == null) throw new IllegalStateException("anchor key is missing");
        return hex(key.getEncoded());
    }

    private static String hex(byte[] raw) {
        StringBuilder out = new StringBuilder(raw.length * 2);
        for (byte item : raw) out.append(String.format(Locale.US, "%02x", item));
        return out.toString();
    }

    private static String sha512(String material) throws Exception {
        return hex(MessageDigest.getInstance("SHA-512").digest(material.getBytes(StandardCharsets.UTF_8)));
    }
}
