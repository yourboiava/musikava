package app.musikava.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.http.SslCertificate;
import android.os.Bundle;
import java.net.URL;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSession;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/**
 * Certificates accepted by their fingerprint: a Musikava desktop app serving the home network has one of its own that
 * nobody vouches for (server/src/selfCert.ts). The person confirms its fingerprint once, when connecting; from then on
 * Android's HTTP stack (the app's requests, the playback service, downloads) and the web view (streams, the devices'
 * connection) accept that certificate, and only that one, wherever the system's trust would refuse it.
 */
final class Pins {

    private static final String PREFS = "musikava-pins";
    private static final String KEY = "fingerprints";
    private static final Set<String> pinned = new HashSet<>();
    private static boolean installed;

    private Pins() {}

    /** Loads the fingerprints and puts the pinned trust under every HTTPS connection of the app. Once per process. */
    static synchronized void install(Context context) {
        if (installed) return;
        installed = true;
        pinned.addAll(prefs(context).getStringSet(KEY, new HashSet<>()));
        try {
            X509TrustManager system = systemTrust();
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null, new TrustManager[] { new PinnedTrust(system) }, null);
            HttpsURLConnection.setDefaultSSLSocketFactory(tls.getSocketFactory());
            HostnameVerifier names = HttpsURLConnection.getDefaultHostnameVerifier();
            // A pinned certificate is for that server whatever its name (an address that changed, a name it doesn't list).
            HttpsURLConnection.setDefaultHostnameVerifier((host, session) -> names.verify(host, session) || pinnedPeer(session));
        } catch (Exception e) {
            PlaybackService.log("pins not installed (" + e.getClass().getSimpleName() + ")");
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static X509TrustManager systemTrust() throws Exception {
        TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        f.init((KeyStore) null);
        for (TrustManager t : f.getTrustManagers()) if (t instanceof X509TrustManager) return (X509TrustManager) t;
        throw new IllegalStateException("no X509TrustManager");
    }

    /** SHA-256 of a certificate, "AB:CD:...", as Node and the desktop app show it. */
    static String fingerprint(byte[] der) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(der);
            StringBuilder s = new StringBuilder();
            for (byte b : d) {
                if (s.length() > 0) s.append(':');
                s.append(String.format(Locale.ROOT, "%02X", b));
            }
            return s.toString();
        } catch (Exception e) {
            return "";
        }
    }

    static synchronized boolean isPinned(byte[] der) {
        return der != null && pinned.contains(fingerprint(der));
    }

    private static boolean pinnedPeer(SSLSession session) {
        try {
            Certificate[] chain = session.getPeerCertificates();
            return chain.length > 0 && isPinned(chain[0].getEncoded());
        } catch (SSLPeerUnverifiedException | java.security.cert.CertificateEncodingException e) {
            return false;
        }
    }

    /** The web view's certificate (onReceivedSslError) in DER. */
    static byte[] derOf(SslCertificate certificate) {
        if (certificate == null) return null;
        Bundle state = SslCertificate.saveState(certificate);
        return state == null ? null : state.getByteArray("x509-certificate");
    }

    static synchronized void add(Context context, String fingerprint) {
        String fp = fingerprint.trim().toUpperCase(Locale.ROOT);
        if (!fp.matches("([0-9A-F]{2}:){31}[0-9A-F]{2}")) throw new IllegalArgumentException("not a SHA-256 fingerprint");
        pinned.add(fp);
        prefs(context).edit().putStringSet(KEY, new HashSet<>(pinned)).apply();
    }

    /**
     * The certificate an https:// server shows, and whether the app accepts it already (the system's trust and its
     * name, or pinned). Reads it with a handshake that trusts anything and sends nothing.
     */
    static String[] inspect(String address) throws Exception {
        URL url = new URL(address);
        int port = url.getPort() > 0 ? url.getPort() : 443;
        SSLContext any = SSLContext.getInstance("TLS");
        any.init(null, new TrustManager[] { new Anything() }, null);
        try (SSLSocket socket = (SSLSocket) any.getSocketFactory().createSocket()) {
            socket.connect(new java.net.InetSocketAddress(url.getHost(), port), 8000);
            socket.setSoTimeout(8000);
            socket.startHandshake();
            SSLSession session = socket.getSession();
            X509Certificate[] chain = (X509Certificate[]) session.getPeerCertificates();
            boolean trusted;
            try {
                systemTrust().checkServerTrusted(chain, "ECDHE_ECDSA");
                trusted = HttpsURLConnection.getDefaultHostnameVerifier().verify(url.getHost(), session);
            } catch (CertificateException e) {
                trusted = false;
            }
            return new String[] { fingerprint(chain[0].getEncoded()), String.valueOf(trusted || isPinned(chain[0].getEncoded())) };
        }
    }

    /** The system's trust, then the pinned fingerprints. */
    private static final class PinnedTrust implements X509TrustManager {
        private final X509TrustManager system;

        PinnedTrust(X509TrustManager system) {
            this.system = system;
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            system.checkClientTrusted(chain, authType);
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            try {
                system.checkServerTrusted(chain, authType);
            } catch (CertificateException e) {
                if (chain == null || chain.length == 0 || !isPinned(chain[0].getEncoded())) throw e;
            }
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return system.getAcceptedIssuers();
        }
    }

    /** Only for reading a certificate in inspect(): nothing is sent over it. */
    private static final class Anything implements X509TrustManager {
        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) {}

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) {}

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }
}
