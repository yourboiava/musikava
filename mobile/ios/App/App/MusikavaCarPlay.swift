import CarPlay
import Intents
import UIKit
import WebKit

/// CarPlay, the iPhone's Android Auto: the same tabs (recently played, favorites, playlists and albums, the queue), the
/// same buttons on Now Playing (favorite, a radio from the track, the lyrics under the title, shuffle, repeat), Musikava
/// opened in the car resuming the last track, and Siri playing what is asked for (MusikavaSiri).
///
/// What the lists hold and what a pick does come from the web app, from the code Android Auto uses
/// (web/src/native/car.ts), over the `musikavaCar` message handler; the car's requests go back as
/// `window.__musikavaCar(...)`. CarPlay may start Musikava with the phone locked: MusikavaHost then starts the web app
/// without a screen, and what the car asks waits until it answers.
///
/// iOS shows an app in CarPlay only when it is signed with Apple's CarPlay audio permission
/// (com.apple.developer.carplay-audio, which a developer account has to ask Apple for; see App/CarPlay.entitlements).
/// The unsigned IPA has all of this, and stays out of CarPlay until someone signs it with that permission.
final class MusikavaCarPlay: NSObject, WKScriptMessageHandler {
    static let shared = MusikavaCarPlay()

    private weak var webView: WKWebView?
    private weak var playback: MusikavaPlayback?
    private var interface: CPInterfaceController?
    /// Shown until the web app says which tabs there are.
    private var placeholder: CPListTemplate?
    private var tabBar: CPTabBarTemplate?
    /// The tabs' lists and the folder each shows (car.ts: "history", "favorites", "playlists", "queue").
    private var tabs: [(list: CPListTemplate, folder: String)] = []
    private var queueTitle = ""
    /// Asked the web app for the tabs, and still waiting.
    private var tabsAsked = false
    /// Whether the web app listens (car.ts says so once it starts): until then, what the car asks waits here.
    private var ready = false
    private var waiting: [[String: Any]] = []
    /// What gets the items the web app sends back, by request.
    private var asked: [String: ([[String: Any]]) -> Void] = [:]
    private var requests = 0
    private var buttons = Buttons()
    /// What happened lately, for Settings > CarPlay (sent along when something doesn't work in the car).
    private var events: [String] = []

    var connected: Bool { interface != nil }

    /// How the car's buttons look, as the web app last said (car.ts syncButtons).
    private struct Buttons {
        /// nil: the track can't be a favorite (a file of your own), and has no radio either.
        var favorite: Bool?
        var shuffle = false
        var repeatMode = "off"
        var lyrics = false
    }

    func attach(_ webView: WKWebView?, playback: MusikavaPlayback) {
        self.webView = webView
        self.playback = playback
    }

    // MARK: - The car comes and goes

    func connect(_ interface: CPInterfaceController) {
        self.interface = interface
        note("connected")
        let first = CPListTemplate(title: "Musikava", sections: [])
        first.emptyViewTitleVariants = [Words.loading]
        placeholder = first
        interface.setRootTemplate(first, animated: false, completion: nil)
        CPNowPlayingTemplate.shared.add(self)
        showButtons()
        playback?.showInCar()
        askForTabs()
        // In the car: music only, even in Video mode (see the player's inCar).
        toWeb(["kind": "connection", "connected": true])
        // Musikava opened in the car: the last track goes on, as with Android Auto.
        toWeb(["kind": "action", "action": "open"])
    }

    func disconnect() {
        CPNowPlayingTemplate.shared.remove(self)
        interface = nil
        placeholder = nil
        tabBar = nil
        tabs = []
        tabsAsked = false
        asked.removeAll()
        toWeb(["kind": "connection", "connected": false])
        note("disconnected")
        playback?.showInCar()
    }

    /// Siri's "play ... on Musikava" (nothing said: the music goes on).
    func search(_ words: String) {
        note(words.isEmpty ? "Siri: play" : "Siri: \(words)")
        toWeb(["kind": "action", "action": "search", "value": words])
    }

    // MARK: - The lists

    private func askForTabs() {
        guard let first = placeholder else { return }
        tabsAsked = true
        ask("root", then: { [weak self] items in
            self?.tabsAsked = false
            self?.showTabs(items)
        }, timedOut: { [weak self] in
            self?.tabsAsked = false
            first.emptyViewTitleVariants = [Words.openApp]
            first.updateSections([])
            self?.note("the app doesn't answer")
        })
    }

    private func showTabs(_ items: [[String: Any]]) {
        guard let interface, tabBar == nil, !items.isEmpty else { return }
        tabs = items.prefix(Int(CPTabBarTemplate.maximumTabCount)).map { item -> (list: CPListTemplate, folder: String) in
            let folder = item["id"] as? String ?? ""
            let title = item["title"] as? String ?? ""
            let list = CPListTemplate(title: title, sections: [])
            list.tabTitle = title
            list.tabImage = UIImage(systemName: MusikavaCarPlay.symbol(for: folder))
            list.emptyViewTitleVariants = [Words.loading]
            return (list: list, folder: folder)
        }
        if let queue = items.first(where: { $0["id"] as? String == "queue" }), let title = queue["title"] as? String {
            queueTitle = title
        }
        let now = CPNowPlayingTemplate.shared
        now.upNextTitle = queueTitle
        now.isUpNextButtonEnabled = true
        let bar = CPTabBarTemplate(templates: tabs.map { $0.list })
        bar.delegate = self
        tabBar = bar
        placeholder = nil
        interface.setRootTemplate(bar, animated: false, completion: nil)
        if let tab = tabs.first { load(tab.list, folder: tab.folder) }
    }

    private static func symbol(for folder: String) -> String {
        switch folder {
        case "history": return "clock"
        case "favorites": return "heart"
        case "playlists": return "music.note.list"
        case "queue": return "list.bullet"
        default: return "music.note"
        }
    }

    /// Fills a list with what a folder holds now.
    private func load(_ list: CPListTemplate, folder: String) {
        ask(folder, then: { [weak self] items in
            guard let self else { return }
            let rows: [CPListTemplateItem] = items.prefix(Int(CPListTemplate.maximumItemCount)).map { self.row($0) }
            list.emptyViewTitleVariants = [Words.empty]
            list.updateSections([CPListSection(items: rows)])
        }, timedOut: { [weak self] in
            list.emptyViewTitleVariants = [Words.openApp]
            list.updateSections([])
            self?.note("no answer for \(folder)")
        })
    }

    private func row(_ item: [String: Any]) -> CPListItem {
        let id = item["id"] as? String ?? ""
        let title = item["title"] as? String ?? ""
        let browsable = item["browsable"] as? Bool ?? false
        let cell = CPListItem(text: title, detailText: item["subtitle"] as? String)
        if browsable { cell.accessoryType = .disclosureIndicator }
        if let art = item["art"] as? String, !art.isEmpty { cover(art, into: cell) }
        cell.handler = { [weak self] _, done in
            if browsable {
                self?.open(folder: id, title: title)
            } else {
                self?.play(id)
            }
            done()
        }
        return cell
    }

    /// Covers already fetched for the lists (as Android Auto's), kept while the app runs.
    private static let covers = NSCache<NSString, UIImage>()

    /// A row's cover: shown when it arrives (the list is there at once).
    private func cover(_ link: String, into cell: CPListItem) {
        if let image = Self.covers.object(forKey: link as NSString) {
            cell.setImage(image)
            return
        }
        guard let url = URL(string: link), url.scheme == "https" else { return }
        URLSession.shared.dataTask(with: url) { data, _, _ in
            guard let data, let image = UIImage(data: data) else { return }
            Self.covers.setObject(image, forKey: link as NSString)
            DispatchQueue.main.async { cell.setImage(image) }
        }.resume()
    }

    /// An album, a playlist, an artist: its tracks, on a list of their own.
    private func open(folder: String, title: String) {
        guard let interface else { return }
        let list = CPListTemplate(title: title, sections: [])
        list.emptyViewTitleVariants = [Words.loading]
        interface.pushTemplate(list, animated: true, completion: nil)
        load(list, folder: folder)
    }

    /// A track picked: it plays (with the rest of its list after it), and Now Playing shows.
    private func play(_ id: String) {
        toWeb(["kind": "action", "action": "playItem", "value": id])
        guard let interface else { return }
        let now = CPNowPlayingTemplate.shared
        if interface.topTemplate === now { return }
        if interface.templates.contains(where: { $0 === now }) {
            interface.pop(to: now, animated: true, completion: nil)
        } else {
            interface.pushTemplate(now, animated: true, completion: nil)
        }
    }

    // MARK: - Now Playing's buttons

    private func showButtons() {
        guard connected else { return }
        var list: [CPNowPlayingButton] = []
        if let favorite = buttons.favorite {
            list.append(button(favorite ? "heart.fill" : "heart", selected: favorite, action: "favorite"))
            list.append(button("radio", action: "radio"))
        }
        let lyrics = buttons.lyrics ? "quote.bubble.fill" : "quote.bubble"
        list.append(button(lyrics, selected: buttons.lyrics, action: "lyrics"))
        list.append(button("shuffle", selected: buttons.shuffle, action: "shuffle"))
        let repeatSymbol = buttons.repeatMode == "one" ? "repeat.1" : "repeat"
        list.append(button(repeatSymbol, selected: buttons.repeatMode != "off", action: "repeat"))
        CPNowPlayingTemplate.shared.updateNowPlayingButtons(list)
    }

    private func button(_ symbol: String, selected: Bool = false, action: String) -> CPNowPlayingButton {
        let button = CPNowPlayingImageButton(image: UIImage(systemName: symbol) ?? UIImage()) { [weak self] _ in
            self?.toWeb(["kind": "action", "action": action])
        }
        button.isSelected = selected
        return button
    }

    // MARK: - The web app

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "musikavaCar",
              let body = message.body as? [String: Any],
              let type = body["type"] as? String
        else { return }
        switch type {
        case "ready": becameReady()
        case "items":
            guard let request = body["request"] as? String, let then = asked.removeValue(forKey: request) else { return }
            then(body["items"] as? [[String: Any]] ?? [])
        case "update": update(body)
        case "info": send(["kind": "info", "log": events, "connected": connected])
        default: break
        }
    }

    private func becameReady() {
        ready = true
        let queued = waiting
        waiting.removeAll()
        queued.forEach { toWeb($0) }
        // The car came before the web app could answer, and stopped waiting: its tabs now.
        if connected, tabBar == nil, !tabsAsked { askForTabs() }
    }

    private func update(_ body: [String: Any]) {
        var changed = false
        if body.keys.contains("favorite") {
            buttons.favorite = body["favorite"] as? Bool
            changed = true
        }
        if let shuffle = body["shuffle"] as? Bool {
            buttons.shuffle = shuffle
            changed = true
        }
        if let mode = body["repeat"] as? String {
            buttons.repeatMode = mode
            changed = true
        }
        if let lyrics = body["lyrics"] as? Bool {
            buttons.lyrics = lyrics
            changed = true
        }
        if let line = body["line"] as? String { playback?.showInCar(line: line) }
        if changed { showButtons() }
    }

    /// Asks the web app what a folder holds; without an answer in a while, the app isn't running (or is stuck).
    private func ask(_ folder: String, then: @escaping ([[String: Any]]) -> Void, timedOut: @escaping () -> Void) {
        requests += 1
        let request = String(requests)
        asked[request] = then
        toWeb(["kind": "browse", "request": request, "parent": folder])
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
            guard let self, self.asked.removeValue(forKey: request) != nil else { return }
            timedOut()
        }
    }

    /// To the web app once it listens; until then it waits (the last few requests, the older ones are stale).
    private func toWeb(_ event: [String: Any]) {
        guard ready, webView != nil else {
            if waiting.count >= 20 { waiting.removeFirst() }
            waiting.append(event)
            return
        }
        send(event)
    }

    private func send(_ event: [String: Any]) {
        guard let webView,
              let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8)
        else { return }
        webView.evaluateJavaScript("window.__musikavaCar && window.__musikavaCar(\(json))", completionHandler: nil)
    }

    private func note(_ text: String) {
        let time = DateFormatter.localizedString(from: Date(), dateStyle: .none, timeStyle: .medium)
        events.append("\(time) \(text)")
        if events.count > 50 { events.removeFirst(events.count - 50) }
    }

    /// The few words the car shows on its own (the web app has the rest, in the app's language).
    private enum Words {
        private static var lang: String { String(Locale.preferredLanguages.first?.prefix(2) ?? "en") }

        private static func pick(_ en: String, it: String, pt: String) -> String {
            switch lang {
            case "it": return it
            case "pt": return pt
            default: return en
            }
        }

        static var loading: String { pick("Loading...", it: "Caricamento...", pt: "Carregando...") }
        static var empty: String { pick("Nothing here", it: "Qui non c'è niente", pt: "Nada aqui") }
        static var openApp: String {
            pick("Open Musikava on the iPhone", it: "Apri Musikava sull'iPhone", pt: "Abra o Musikava no iPhone")
        }
    }
}

extension MusikavaCarPlay: CPTabBarTemplateDelegate {
    /// Each time a tab shows: what you played lately, the queue and the rest change while driving.
    func tabBarTemplate(_ tabBarTemplate: CPTabBarTemplate, didSelect selectedTemplate: CPTemplate) {
        if let tab = tabs.first(where: { $0.list === selectedTemplate }) { load(tab.list, folder: tab.folder) }
    }
}

extension MusikavaCarPlay: CPNowPlayingTemplateObserver {
    /// Now Playing's "Up Next": the queue, from the track playing on.
    func nowPlayingTemplateUpNextButtonTapped(_ nowPlayingTemplate: CPNowPlayingTemplate) {
        open(folder: "queue", title: queueTitle)
    }
}

/// The car's screen, a scene of its own next to the iPhone's (AppDelegate picks it, Info.plist declares it).
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene,
                                  didConnect interfaceController: CPInterfaceController) {
        MusikavaHost.start()
        MusikavaCarPlay.shared.connect(interfaceController)
    }

    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene,
                                  didDisconnectInterfaceController interfaceController: CPInterfaceController) {
        MusikavaCarPlay.shared.disconnect()
    }

    // The same, in case Swift names it this way: only one of the two is CarPlay's, the other is never called.
    func templateApplicationScene(_ templateApplicationScene: CPTemplateApplicationScene,
                                  didDisconnect interfaceController: CPInterfaceController) {
        MusikavaCarPlay.shared.disconnect()
    }
}

/// Siri's "play ... on Musikava", in the car or not: the first results play, as with Android Auto's voice search.
/// The app handles it itself (AppDelegate), so it needs the Siri permission in the signature (App/CarPlay.entitlements).
final class MusikavaSiri: NSObject, INPlayMediaIntentHandling {
    static let shared = MusikavaSiri()

    func handle(intent: INPlayMediaIntent, completion: @escaping (INPlayMediaIntentResponse) -> Void) {
        let search = intent.mediaSearch
        let words = [search?.mediaName, search?.artistName]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        DispatchQueue.main.async {
            MusikavaHost.start()
            MusikavaCarPlay.shared.search(words)
            completion(INPlayMediaIntentResponse(code: .success, userActivity: nil))
        }
    }
}
