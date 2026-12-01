import Capacitor
import UIKit
import WebKit

/// The app's web view: Capacitor's own, plus the bridges iOS needs that Android has in its Java code: the lock screen
/// (MusikePlayback), resolving a stream URL (MusikeYouTube), the player (MusikeAudio) and the downloads that go on in
/// the background (MusikeDownloads).
final class MusikeWebViewController: CAPBridgeViewController {
    private let playback = MusikePlayback()
    private let youtube = MusikeYouTube()
    private let audio = MusikeAudio()

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        // Capacitor replaces the web view's userContentController after the configuration is built, so the handlers
        // are added here, once the web view exists.
        webView?.configuration.userContentController.add(playback, name: "musikeMedia")
        webView?.configuration.userContentController.add(youtube, name: "musikeResolve")
        webView?.configuration.userContentController.add(audio, name: "musikeAudio")
        webView?.configuration.userContentController.add(MusikeDownloads.shared, name: "musikeDownloads")
        playback.attach(webView)
        youtube.attach(webView)
        audio.attach(webView)
        MusikeDownloads.shared.attach(webView)
        // Swipe from the left edge goes back, like the Android back button: dialogs close, then pages.
        webView?.allowsBackForwardNavigationGestures = true
    }
}
