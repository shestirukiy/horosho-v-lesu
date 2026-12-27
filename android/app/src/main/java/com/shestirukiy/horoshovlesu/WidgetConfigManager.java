package com.shestirukiy.horoshovlesu;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Offline-first OTA configuration & cached avatar loader for PartnerWidgetProvider.
 * All UI reads come strictly from SharedPreferences and local cache files.
 */
public final class WidgetConfigManager {

    public static final String CONFIG_URL = "https://shestirukiy.github.io/horosho-v-lesu/widget-config.json";
    private static final String KEY_CONFIG_JSON = "ota_widget_config_json";
    private static final String KEY_AVATAR_URL_PREFIX = "ota_avatar_url_";
    private static final int MAX_AVATAR_DIM = 720;

    private WidgetConfigManager() {}

    public static JSONObject getCachedConfig(Context context) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PartnerWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
            String raw = prefs.getString(KEY_CONFIG_JSON, null);
            if (raw != null && !raw.isEmpty()) {
                return new JSONObject(raw);
            }
        } catch (Exception ignored) {}
        return new JSONObject();
    }

    public static String getAttentionMessage(JSONObject cfg) {
        String msg = cfg.optString("attentionMessage", "");
        return msg.isEmpty() ? PartnerWidgetProvider.ATTENTION_MESSAGE : msg;
    }

    public static long getAttentionThresholdMs(JSONObject cfg) {
        double days = cfg.optDouble("attentionDays", 2.0);
        if (days <= 0) days = 2.0;
        return (long) (days * 24L * 60L * 60L * 1000L);
    }

    public static String getPartnerDisplayName(JSONObject cfg, String partner) {
        JSONObject labels = cfg.optJSONObject("partnerLabels");
        if (labels != null) {
            String custom = labels.optString(partner, "");
            if (!custom.isEmpty()) return custom;
        }
        return partner.toUpperCase();
    }

    public static int parseColorSafe(String hex, String fallbackHex) {
        try {
            if (hex != null && !hex.isEmpty()) {
                return Color.parseColor(hex.trim());
            }
        } catch (Exception ignored) {}
        return Color.parseColor(fallbackHex);
    }

    public static int getBarColor(JSONObject cfg, String key, int score, String fallbackHex) {
        JSONObject barStyle = cfg.optJSONObject("barStyle");
        if (barStyle != null && barStyle.optBoolean("colorByScore", false)) {
            if (score >= 9) return Color.parseColor("#2ECC71");
            if (score >= 7) return Color.parseColor("#A3E635");
            if (score >= 5) return Color.parseColor("#F1C40F");
            if (score >= 3) return Color.parseColor("#E67E22");
            return Color.parseColor("#E74C3C");
        }
        JSONObject colors = cfg.optJSONObject("colors");
        String hex = colors != null ? colors.optString(key, fallbackHex) : fallbackHex;
        return parseColorSafe(hex, fallbackHex);
    }

    public static int getTrackColor(JSONObject cfg) {
        JSONObject colors = cfg.optJSONObject("colors");
        String hex = colors != null ? colors.optString("track", "#4DFFFFFF") : "#4DFFFFFF";
        return parseColorSafe(hex, "#4DFFFFFF");
    }

    public static int getTextColor(JSONObject cfg, String key, String fallbackHex) {
        JSONObject colors = cfg.optJSONObject("colors");
        String hex = colors != null ? colors.optString(key, fallbackHex) : fallbackHex;
        return parseColorSafe(hex, fallbackHex);
    }

    public static int getBarWidth(JSONObject cfg) {
        JSONObject barStyle = cfg.optJSONObject("barStyle");
        int w = barStyle != null ? barStyle.optInt("width", 200) : 200;
        return Math.max(80, Math.min(400, w));
    }

    public static int getBarHeight(JSONObject cfg) {
        JSONObject barStyle = cfg.optJSONObject("barStyle");
        int h = barStyle != null ? barStyle.optInt("height", 14) : 14;
        return Math.max(6, Math.min(32, h));
    }

    public static String formatScoreValue(JSONObject cfg, int value) {
        if (!cfg.optBoolean("showScoreWord", false)) {
            return String.valueOf(value);
        }
        JSONObject words = cfg.optJSONObject("scoreWords");
        String word = words != null ? words.optString(String.valueOf(value), "") : "";
        return word.isEmpty() ? String.valueOf(value) : (value + " " + word);
    }

    public static Bitmap loadCachedAvatarBitmap(Context context, String partner) {
        try {
            String key = "Артем".equals(partner) ? "artem" : "irina";
            File file = getAvatarCacheFile(context, key);
            if (!file.exists() || file.length() == 0) return null;
            return BitmapFactory.decodeFile(file.getAbsolutePath());
        } catch (Exception ignored) {
            return null;
        }
    }

    /**
     * Background network sync: fetches widget-config.json and caches any updated avatars.
     * Safe to call offline — silently returns false on any network error.
     */
    public static boolean syncRemoteConfig(Context context) {
        try {
            String raw = fetchText(CONFIG_URL + "?t=" + System.currentTimeMillis());
            if (raw == null || raw.trim().isEmpty()) return false;

            // Validate JSON before saving
            JSONObject remote = new JSONObject(raw);
            SharedPreferences prefs = context.getSharedPreferences(PartnerWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
            String prevRaw = prefs.getString(KEY_CONFIG_JSON, "");
            boolean changed = !raw.equals(prevRaw);

            prefs.edit().putString(KEY_CONFIG_JSON, raw).apply();

            JSONObject avatars = remote.optJSONObject("avatars");
            if (avatars != null) {
                boolean irinaUpdated = syncAvatarIfNeeded(context, prefs, "irina", avatars.optString("irinaUrl", ""));
                boolean artemUpdated = syncAvatarIfNeeded(context, prefs, "artem", avatars.optString("artemUrl", ""));
                changed = changed || irinaUpdated || artemUpdated;
            }
            return changed;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static boolean syncAvatarIfNeeded(Context context, SharedPreferences prefs, String key, String urlStr) {
        File cacheFile = getAvatarCacheFile(context, key);
        String savedUrl = prefs.getString(KEY_AVATAR_URL_PREFIX + key, "");

        if (urlStr == null || urlStr.trim().isEmpty()) {
            // Reverted to built-in drawable
            if (cacheFile.exists()) {
                cacheFile.delete();
                prefs.edit().remove(KEY_AVATAR_URL_PREFIX + key).apply();
                return true;
            }
            return false;
        }

        if (urlStr.equals(savedUrl) && cacheFile.exists() && cacheFile.length() > 0) {
            return false;
        }

        try {
            Bitmap bmp = downloadDownsampledBitmap(urlStr);
            if (bmp == null) return false;

            File dir = cacheFile.getParentFile();
            if (dir != null && !dir.exists()) dir.mkdirs();

            File tmp = new File(dir, cacheFile.getName() + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                bmp.compress(Bitmap.CompressFormat.PNG, 92, fos);
            }
            bmp.recycle();

            if (cacheFile.exists()) cacheFile.delete();
            if (tmp.renameTo(cacheFile)) {
                prefs.edit().putString(KEY_AVATAR_URL_PREFIX + key, urlStr).apply();
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private static File getAvatarCacheFile(Context context, String key) {
        File dir = new File(context.getFilesDir(), "widget_cache");
        return new File(dir, "avatar_" + key + ".png");
    }

    private static Bitmap downloadDownsampledBitmap(String urlString) throws Exception {
        HttpURLConnection conn = openConn(urlString);
        if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
        try (InputStream is = conn.getInputStream()) {
            Bitmap raw = BitmapFactory.decodeStream(is);
            if (raw == null) return null;
            int w = raw.getWidth();
            int h = raw.getHeight();
            int max = Math.max(w, h);
            if (max <= MAX_AVATAR_DIM) return raw;
            float scale = (float) MAX_AVATAR_DIM / (float) max;
            Bitmap scaled = Bitmap.createScaledBitmap(raw, Math.round(w * scale), Math.round(h * scale), true);
            if (scaled != raw) raw.recycle();
            return scaled;
        }
    }

    private static String fetchText(String urlString) throws Exception {
        HttpURLConnection conn = openConn(urlString);
        if (conn.getResponseCode() != HttpURLConnection.HTTP_OK) return null;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
            return sb.toString();
        }
    }

    private static HttpURLConnection openConn(String urlString) throws Exception {
        URL url = new URL(urlString);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(7000);
        conn.setReadTimeout(7000);
        conn.setUseCaches(false);
        return conn;
    }
}
