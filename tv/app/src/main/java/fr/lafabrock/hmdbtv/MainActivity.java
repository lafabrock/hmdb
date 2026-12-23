package fr.lafabrock.hmdbtv;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.res.Configuration;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import java.util.ArrayList;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Properties;
import jcifs.CIFSContext;
import jcifs.config.PropertyConfiguration;
import jcifs.context.BaseContext;
import jcifs.smb.SmbFile;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import android.view.KeyEvent;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/** HMDB pour Android TV : affiche le site en plein écran et confie la lecture à VLC. */
public class MainActivity extends Activity {
    private static final String SITE = "https://lafabrock.github.io/hmdb/";
    private WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.startsWith("https://lafabrock.github.io/hmdb")) return false;
                if (url.startsWith("smb://")) { play(url, ""); return true; }
                // liens externes (IMDb, TMDB…) : navigateur de la box s'il y en a un
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                catch (Exception e) { toast("Pas de navigateur sur la box pour ouvrir ce lien"); }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "HMDBTV");
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        setContentView(web);
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(SITE + (isTv() ? "?tv=1" : "?app=1") + "&v=" + System.currentTimeMillis());  // toujours la dernière version du site
        web.requestFocus();
    }

    /** Box Android TV (télécommande) ou téléphone / tablette (tactile) ? */
    private boolean isTv() {
        UiModeManager m = (UiModeManager) getSystemService(UI_MODE_SERVICE);
        return m != null && m.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    }

    private void toast(final String t) {
        runOnUiThread(new Runnable() { public void run() { Toast.makeText(MainActivity.this, t, Toast.LENGTH_LONG).show(); } });
    }

    private static final int VOICE = 42;

    private void play(String url, String title) { play(url, title, "org.videolan.vlc", ""); }

    private void play(String url, String title, String pkg) { play(url, title, pkg, ""); }

    private void play(String url, String title, String pkg, String sub) {
        Uri uri = Uri.parse(url);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "video/*");
        i.setPackage(pkg);
        if (title != null && title.length() > 0) i.putExtra("title", title);
        if (sub != null && sub.length() > 0) {
            i.putExtra("subtitles_location", sub);                       // VLC
            i.putExtra("subs", new Uri[] { Uri.parse(sub) });              // lecteurs compatibles MX (Nova…)
            i.putExtra("subs.enable", new Uri[] { Uri.parse(sub) });
        }
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            i.setPackage(null);
            try { startActivity(Intent.createChooser(i, "Lire avec…")); }
            catch (Exception e2) { toast("Aucun lecteur vidéo ne peut ouvrir ce fichier"); }
        }
    }

    class Bridge {
        @JavascriptInterface
        public void play(final String url, final String title) {
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.play(url, title); } });
        }

        @JavascriptInterface
        public void playWithSubs(final String url, final String title, final String pkg, final String sub) {
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.play(url, title, pkg, sub); } });
        }

        /** Requête vers le serveur de la famille faite par l'appli elle-même (évite les blocages du navigateur intégré). */
        @JavascriptInterface
        public void http(final String id, final String method, final String url, final String body) {
            new Thread(new Runnable() { public void run() {
                String out; boolean ok = false;
                try { out = fetch(method, url, body); ok = true; }
                catch (Exception e) { out = e.getClass().getSimpleName() + ": " + e.getMessage(); }
                final String js = "window.hmdbHttpDone&&hmdbHttpDone(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(out) + ")";
                runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript(js, null); } });
            } }).start();
        }

        /** Scan du WD (partage Public, accès invité) : renvoie la liste des vidéos et sous-titres au site. */
        @JavascriptInterface
        public void scanWd(final String id) {
            new Thread(new Runnable() { public void run() {
                String out; boolean ok = false;
                try { out = scanShare(); ok = true; }
                catch (Throwable e) { out = e.getClass().getSimpleName() + ": " + e.getMessage(); }
                final String js = "window.hmdbScanDone&&hmdbScanDone(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(out) + ")";
                runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript(js, null); } });
            } }).start();
        }

        /** Numéro de version de l'appli installée (pour que le site signale une mise à jour). */
        @JavascriptInterface
        public int version() {
            try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionCode; }
            catch (Exception e) { return 0; }
        }

        @JavascriptInterface
        public void voice() {
            runOnUiThread(new Runnable() { public void run() { startVoice(); } });
        }

        @JavascriptInterface
        public void playWith(final String url, final String title, final String pkg) {
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.play(url, title, pkg); } });
        }
    }

    private static String fetch(String method, String url, String body) throws Exception {
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(120000);
            c.setRequestMethod(method);
            if ("POST".equals(method) && body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "text/plain; charset=utf-8");
                OutputStream o = c.getOutputStream();
                o.write(body.getBytes("UTF-8"));
                o.close();
            }
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new Exception("redirection sans adresse");
                url = new URL(new URL(url), loc).toString();
                method = "GET"; body = null;   // Apps Script : la réponse est servie en GET après redirection
                continue;
            }
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while (in != null && (n = in.read(buf)) > 0) b.write(buf, 0, n);
            c.disconnect();
            if (code >= 400) throw new Exception("HTTP " + code);
            return b.toString("UTF-8");
        }
        throw new Exception("trop de redirections");
    }

    private static final String NAS = "smb://192.168.1.125/Public/";
    private static final java.util.regex.Pattern EXT = java.util.regex.Pattern.compile("(?i).*\\.(mkv|mp4|avi|m4v|srt|ass|ssa|sub|vtt)$");

    private static String scanShare() throws Exception {
        Properties p = new Properties();
        p.setProperty("jcifs.smb.client.minVersion", "SMB1");
        p.setProperty("jcifs.smb.client.maxVersion", "SMB311");
        p.setProperty("jcifs.smb.client.responseTimeout", "30000");
        p.setProperty("jcifs.smb.client.soTimeout", "35000");
        CIFSContext base = new BaseContext(new PropertyConfiguration(p));
        Exception last = null;
        CIFSContext[] tries = { base.withGuestCrendentials(), base.withAnonymousCredentials() };
        for (CIFSContext ctx : tries) {
            try {
                JSONArray files = new JSONArray();
                int n1 = walk(new SmbFile(NAS + "Shared Videos/", ctx), "", "Z", files);
                int n2 = walk(new SmbFile(NAS + "Shared S\u00e9ries/", ctx), "", "S", files);
                JSONObject o = new JSONObject();
                o.put("files", files); o.put("z", n1); o.put("s", n2);
                return o.toString();
            } catch (Exception e) { last = e; }
        }
        throw last;
    }

    private static int walk(SmbFile dir, String rel, String root, JSONArray out) throws Exception {
        int n = 0;
        SmbFile[] list = dir.listFiles();
        for (SmbFile f : list) {
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (f.isDirectory()) { n += walk(f, rel + name, root, out); continue; }
            if (!EXT.matcher(name).matches()) continue;
            long m = Math.max(f.lastModified(), f.createTime());
            JSONObject o = new JSONObject();
            o.put("r", root); o.put("p", rel + name); o.put("s", f.length()); o.put("m", m);
            out.put(o); n++;
        }
        return n;
    }

    private void startVoice() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR");
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, "Quel film cherches-tu ?");
        try { startActivityForResult(i, VOICE); }
        catch (Exception e) { toast("Recherche vocale indisponible sur cette box"); }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != VOICE || resultCode != RESULT_OK || data == null) return;
        ArrayList<String> r = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (r == null || r.isEmpty()) return;
        web.evaluateJavascript("window.hmdbVoice&&hmdbVoice(" + JSONObject.quote(r.get(0)) + ")", null);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_SEARCH) { startVoice(); return true; }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            web.evaluateJavascript("(window.hmdbBack&&window.hmdbBack())?'1':'0'", new ValueCallback<String>() {
                public void onReceiveValue(String v) {
                    if (v == null || !v.contains("1")) finish();
                }
            });
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            web.evaluateJavascript("window.hmdbResume&&hmdbResume()", null);
        }
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }
}
