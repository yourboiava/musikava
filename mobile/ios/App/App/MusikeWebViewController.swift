import Capacitor
import UIKit
import WebKit

/// The app's one web view, whichever screen asks for it first: the iPhone's, or the car's. CarPlay can start Musike
/// with no iPhone screen at all (the phone locked in a pocket): the web app runs anyway, as it plays the music and
/// answers the car, and the iPhone's screen shows that same web view once it opens.
enum MusikeHost {
    static let controller = MusikeWebViewController()

    /// Starts the web app without a screen, if no screen started it yet.
    static func start() {
        controller.loadViewIfNeeded()
    }
}

/// The app's web view: Capacitor's own, plus the bridges iOS needs that Android has in its Java code: the lock screen
/// (MusikePlayback), resolving a stream URL (MusikeYouTube), the player (MusikeAudio), the downloads that go on in
/// the background (MusikeDownloads) and CarPlay (MusikeCarPlay).
final class MusikeWebViewController: CAPBridgeViewController {
    private let playback = MusikePlayback()
    private let youtube = MusikeYouTube()
    private let audio = MusikeAudio()
    private let icon = MusikeIcon()

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        // Capacitor replaces the web view's userContentController after the configuration is built, so the handlers
        // are added here, once the web view exists.
        webView?.configuration.userContentController.add(playback, name: "musikeMedia")
        webView?.configuration.userContentController.add(youtube, name: "musikeResolve")
        webView?.configuration.userContentController.add(audio, name: "musikeAudio")
        webView?.configuration.userContentController.add(MusikeDownloads.shared, name: "musikeDownloads")
        webView?.configuration.userContentController.add(MusikeCarPlay.shared, name: "musikeCar")
        webView?.configuration.userContentController.add(icon, name: "musikeIcon")
        playback.attach(webView)
        youtube.attach(webView)
        audio.attach(webView)
        MusikeDownloads.shared.attach(webView)
        MusikeCarPlay.shared.attach(webView, playback: playback)
        // Swipe from the left edge goes back, like the Android back button: dialogs close, then pages.
        webView?.allowsBackForwardNavigationGestures = true
    }
}

/// The home screen icon in the accent colour (web/src/lib/appIcon.ts): the id of a ready-made colour, whose icon the
/// asset catalog carries as AppIcon-<id> (ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES). The rainbow is the app's own icon.
/// iOS says each change in an alert of its own, so the page sends it only once the colour stays put.
final class MusikeIcon: NSObject, WKScriptMessageHandler {
    private static let ids: Set<String> = ["rainbow", "red", "volt", "mint", "aqua", "sky", "violet", "pink", "coral", "amber"]

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let id = message.body as? String, Self.ids.contains(id) else { return }
        let name: String? = id == "rainbow" ? nil : "AppIcon-\(id)"
        DispatchQueue.main.async {
            let app = UIApplication.shared
            guard app.supportsAlternateIcons, app.alternateIconName != name, app.applicationState == .active else { return }
            app.setAlternateIconName(name) { error in
                if let error { NSLog("[musikava] icon: \(error.localizedDescription)") }
            }
        }
    }
}
