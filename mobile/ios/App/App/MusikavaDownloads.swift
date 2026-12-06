import Foundation
import WebKit

/// Downloads that go on while Musikava is in the background or closed: iOS's own background transfers. The page
/// (web/src/native/iosDownloads.ts) hands a track over, with where it goes and the link and headers it resolved, and
/// is told its progress and when it's done. What finished while the page wasn't there is told again when it comes
/// back ("hello"), until the page says its index has it ("ack").
///
/// In pieces of 10 MB with Range, as yt-dlp does (a song is usually one piece): YouTube slows down a request for a
/// whole file. Each piece is appended to `<name>.part`, renamed with the right extension once complete. The jobs are
/// kept in Library/musikava-downloads.json, so they survive iOS closing the app meanwhile.
final class MusikavaDownloads: NSObject, WKScriptMessageHandler, URLSessionDownloadDelegate {
    static let shared = MusikavaDownloads()
    static let identifier = "app.musikava.downloads"

    private static let piece: Int64 = 10 * 1024 * 1024
    private static let maxRetries = 5

    /// iOS's call to make once the events of a transfer that woke the app are handled (AppDelegate).
    var backgroundCompletion: (() -> Void)?
    private weak var webView: WKWebView?
    /// Every change to the jobs happens here, the session's delegate included.
    private let work = DispatchQueue(label: "app.musikava.downloads")
    private var jobs: [String: Job] = [:]
    private var lastProgress: [String: TimeInterval] = [:]
    /// Why a piece that arrived can't be used, by task, for when the task completes.
    private var refused: [Int: String] = [:]

    private struct Job: Codable {
        var id: String
        var url: String
        var headers: [String: String]
        var dir: String
        var name: String
        var meta: String
        /// Bumped when the same track is handed again: pieces of the earlier attempt are ignored.
        var generation: Int
        var bytes: Int64 = 0
        var total: Int64?
        var type: String = ""
        var retries: Int = 0
        var path: String?
        var mime: String?
        var failed: String?
    }

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.timeoutIntervalForRequest = 60
        config.timeoutIntervalForResource = 24 * 60 * 60
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        queue.underlyingQueue = work
        return URLSession(configuration: config, delegate: self, delegateQueue: queue)
    }()

    private override init() {
        super.init()
        jobs = Self.load()
    }

    func attach(_ webView: WKWebView?) {
        self.webView = webView
        // Reconnects to the transfers still going from before (iOS kept them while the app was closed).
        work.async { _ = self.session }
    }

    /// iOS woke the app for transfers that ended while it was closed (AppDelegate).
    func handleEvents(_ completion: @escaping () -> Void) {
        backgroundCompletion = completion
        work.async { _ = self.session }
    }

    // MARK: - From the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        work.async { [self] in
            switch cmd {
            case "start":
                if let job = body["job"] as? [String: Any] { start(job) }
            case "cancel":
                if let id = body["id"] as? String { cancel(id) }
            case "ack":
                if let id = body["id"] as? String, jobs[id] != nil, jobs[id]?.path != nil || jobs[id]?.failed != nil {
                    jobs[id] = nil
                    save()
                }
            case "hello":
                replay()
            default:
                break
            }
        }
    }

    private func start(_ raw: [String: Any]) {
        guard let id = raw["id"] as? String, !id.isEmpty,
              let url = raw["url"] as? String,
              let dir = raw["dir"] as? String, Self.safe(dir),
              let name = raw["name"] as? String, !name.isEmpty, !name.contains("/"), !name.hasPrefix(".")
        else { return }
        let generation = (jobs[id]?.generation ?? 0) + 1
        cancelTasks(id)
        let job = Job(
            id: id,
            url: url,
            headers: raw["headers"] as? [String: String] ?? [:],
            dir: dir,
            name: name,
            meta: raw["meta"] as? String ?? "",
            generation: generation
        )
        let folder = Self.file(dir)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let part = partFile(job)
        try? FileManager.default.removeItem(at: part)
        FileManager.default.createFile(atPath: part.path, contents: nil)
        jobs[id] = job
        save()
        next(id)
    }

    private func cancel(_ id: String) {
        cancelTasks(id)
        if let job = jobs[id] { try? FileManager.default.removeItem(at: partFile(job)) }
        jobs[id] = nil
        save()
        emit("failed", ["id": id, "code": "cancelled"])
    }

    private func cancelTasks(_ id: String) {
        session.getAllTasks { tasks in
            for task in tasks where Self.parse(task.taskDescription)?.id == id { task.cancel() }
        }
    }

    /// The page is there (again): what it may have missed.
    private func replay() {
        for job in jobs.values {
            if job.path != nil {
                emitDone(job)
            } else if let code = job.failed {
                emit("failed", ["id": job.id, "code": code])
            } else {
                emit("progress", ["id": job.id, "bytes": job.bytes, "total": job.total ?? 0])
            }
        }
    }

    // MARK: - Pieces

    private func next(_ id: String) {
        guard let job = jobs[id], job.path == nil, job.failed == nil, let url = URL(string: job.url) else { return }
        var request = URLRequest(url: url)
        for (field, value) in job.headers { request.setValue(value, forHTTPHeaderField: field) }
        let end = job.total.map { min($0, job.bytes + Self.piece) - 1 } ?? (job.bytes + Self.piece - 1)
        request.setValue("bytes=\(job.bytes)-\(end)", forHTTPHeaderField: "Range")
        let task = session.downloadTask(with: request)
        task.taskDescription = "\(job.generation)|\(job.bytes)|\(id)"
        task.resume()
    }

    /// The job a task is the current piece of (nil for a piece of an earlier attempt, or one already used).
    private func current(_ task: URLSessionTask) -> (job: Job, start: Int64)? {
        guard let tag = Self.parse(task.taskDescription), let job = jobs[tag.id],
              job.generation == tag.generation, job.bytes == tag.start, job.path == nil, job.failed == nil
        else { return nil }
        return (job, tag.start)
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        guard let job = current(downloadTask)?.job else { return }
        let now = Date().timeIntervalSince1970
        if now - (lastProgress[job.id] ?? 0) < 0.5 { return }
        lastProgress[job.id] = now
        let total = job.total ?? Self.totalOf(downloadTask.response) ?? 0
        emit("progress", ["id": job.id, "bytes": job.bytes + totalBytesWritten, "total": total])
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let piece = current(downloadTask) else { return }
        var job = piece.job
        let start = piece.start
        let response = downloadTask.response as? HTTPURLResponse
        let status = response?.statusCode ?? 0
        let type = (response?.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
        let tag = downloadTask.taskIdentifier
        if type.hasPrefix("text/") || type.hasPrefix("application/json") {
            refused[tag] = "not_audio"
            return
        }
        if status == 416 && start > 0 {
            refused[tag] = "end"
            return
        }
        if status >= 500 || status == 429 {
            refused[tag] = "retry"
            return
        }
        guard status == 206 || (status == 200 && start == 0) else {
            refused[tag] = "http"
            return
        }
        // The file iOS saved goes away when this returns: appended now.
        guard let data = try? Data(contentsOf: location) else {
            refused[tag] = "retry"
            return
        }
        do {
            let handle = try FileHandle(forWritingTo: partFile(job))
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: data)
        } catch {
            refused[tag] = Self.isFull(error) ? "no_space" : "io"
            return
        }
        job.bytes += Int64(data.count)
        if job.type.isEmpty { job.type = type }
        if status == 200 || data.isEmpty {
            job.total = job.bytes
        } else if let total = Self.totalOf(response) {
            job.total = total
        } else if Int64(data.count) < Self.piece {
            // No length told, and a short piece: that was the end.
            job.total = job.bytes
        }
        job.retries = 0
        jobs[job.id] = job
        save()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let why = refused.removeValue(forKey: task.taskIdentifier)
        guard let tag = Self.parse(task.taskDescription), let job = jobs[tag.id], job.generation == tag.generation,
              job.path == nil, job.failed == nil
        else { return }
        if let error = error as NSError? {
            // Cancelled here (a cancel, or the same track handed again): nothing to do.
            if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
            retry(job.id)
            return
        }
        switch why {
        case "retry"?:
            retry(job.id)
        case "end"?:
            finish(job.id)
        case let code?:
            fail(job.id, code)
        case nil:
            // Used (didFinishDownloadingTo moved the job on): the next piece, or the end.
            guard job.bytes > tag.start else { return }
            if let total = job.total, job.bytes >= total { finish(job.id) } else { next(job.id) }
        }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            self.backgroundCompletion?()
            self.backgroundCompletion = nil
        }
    }

    private func retry(_ id: String) {
        guard var job = jobs[id] else { return }
        job.retries += 1
        jobs[id] = job
        save()
        if job.retries > Self.maxRetries {
            fail(id, "http")
            return
        }
        let wait = min(30.0, pow(2.0, Double(job.retries)))
        work.asyncAfter(deadline: .now() + wait) { [weak self] in self?.next(id) }
    }

    private func finish(_ id: String) {
        guard var job = jobs[id] else { return }
        if job.bytes == 0 {
            fail(id, "not_audio")
            return
        }
        let part = partFile(job)
        var head = Data()
        if let handle = try? FileHandle(forReadingFrom: part) {
            head = (try? handle.read(upToCount: 12)) ?? Data()
            try? handle.close()
        }
        let ext = Self.extensionOf([UInt8](head), job.type)
        let path = "\(job.dir)/\(job.name).\(ext)"
        let final = Self.file(path)
        try? FileManager.default.removeItem(at: final)
        do {
            try FileManager.default.moveItem(at: part, to: final)
        } catch {
            fail(id, Self.isFull(error) ? "no_space" : "io")
            return
        }
        job.path = path
        job.mime = Self.mimes[ext] ?? "audio/mp4"
        jobs[id] = job
        save()
        emitDone(job)
    }

    private func fail(_ id: String, _ code: String) {
        guard var job = jobs[id] else { return }
        try? FileManager.default.removeItem(at: partFile(job))
        job.failed = code
        jobs[id] = job
        save()
        emit("failed", ["id": id, "code": code])
    }

    // MARK: - To the page

    private func emitDone(_ job: Job) {
        emit("done", ["id": job.id, "path": job.path ?? "", "bytes": job.bytes, "mime": job.mime ?? "audio/mp4", "meta": job.meta])
    }

    private func emit(_ event: String, _ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8)
        else { return }
        let js = "window.__musikavaDownloadsEvent && window.__musikavaDownloadsEvent('\(event)', \(json))"
        DispatchQueue.main.async { [weak self] in self?.webView?.evaluateJavaScript(js) }
    }

    // MARK: - Files

    private static var documents: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    }

    private static var store: URL {
        FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("musikava-downloads.json")
    }

    /// A path in Documents ("Downloads/Artist/Album"), never leading out of it.
    private static func safe(_ relative: String) -> Bool {
        !relative.isEmpty && !relative.hasPrefix("/") && !relative.split(separator: "/").contains { $0 == ".." || $0 == "." }
    }

    private static func file(_ relative: String) -> URL {
        relative.split(separator: "/").reduce(documents) { $0.appendingPathComponent(String($1)) }
    }

    private func partFile(_ job: Job) -> URL {
        Self.file(job.dir).appendingPathComponent(job.name + ".part")
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(Array(jobs.values)) else { return }
        try? data.write(to: Self.store, options: .atomic)
    }

    private static func load() -> [String: Job] {
        guard let data = try? Data(contentsOf: store), let list = try? JSONDecoder().decode([Job].self, from: data) else { return [:] }
        return Dictionary(list.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    }

    private static func isFull(_ error: Error) -> Bool {
        let e = error as NSError
        return (e.domain == NSCocoaErrorDomain && e.code == NSFileWriteOutOfSpaceError)
            || (e.domain == NSPOSIXErrorDomain && e.code == Int(ENOSPC))
    }

    // MARK: - Helpers

    private static func parse(_ description: String?) -> (generation: Int, start: Int64, id: String)? {
        guard let parts = description?.split(separator: "|", maxSplits: 2), parts.count == 3,
              let generation = Int(parts[0]), let start = Int64(parts[1])
        else { return nil }
        return (generation, start, String(parts[2]))
    }

    /// The whole file's length, from "bytes 0-1023/4567".
    private static func totalOf(_ response: URLResponse?) -> Int64? {
        guard let range = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Range"),
              let slash = range.lastIndex(of: "/")
        else { return nil }
        return Int64(range[range.index(after: slash)...].trimmingCharacters(in: .whitespaces))
    }

    private static let mimes: [String: String] = [
        "m4a": "audio/mp4", "webm": "audio/webm", "ogg": "audio/ogg", "flac": "audio/flac", "mp3": "audio/mpeg", "wav": "audio/wav",
    ]

    /// The file's extension from its first bytes, the type it was served with otherwise (like lib/rangeLoop.ts).
    private static func extensionOf(_ b: [UInt8], _ type: String) -> String {
        if b.count >= 4 && b[0] == 0x1A && b[1] == 0x45 && b[2] == 0xDF && b[3] == 0xA3 { return "webm" }
        if b.count >= 8 && b[4] == 0x66 && b[5] == 0x74 && b[6] == 0x79 && b[7] == 0x70 { return "m4a" }
        if b.count >= 4 && b[0] == 0x4F && b[1] == 0x67 && b[2] == 0x67 && b[3] == 0x53 { return "ogg" }
        if b.count >= 4 && b[0] == 0x66 && b[1] == 0x4C && b[2] == 0x61 && b[3] == 0x43 { return "flac" }
        if b.count >= 12 && b[0] == 0x52 && b[1] == 0x49 && b[2] == 0x46 && b[3] == 0x46 && b[8] == 0x57 && b[9] == 0x41 { return "wav" }
        if b.count >= 3 && b[0] == 0x49 && b[1] == 0x44 && b[2] == 0x33 { return "mp3" }
        if b.count >= 2 && b[0] == 0xFF && (b[1] & 0xE0) == 0xE0 { return "mp3" }
        if type.contains("webm") { return "webm" }
        if type.contains("ogg") || type.contains("opus") { return "ogg" }
        if type.contains("flac") { return "flac" }
        if type.contains("mpeg") || type.contains("mp3") { return "mp3" }
        if type.contains("wav") { return "wav" }
        return "m4a"
    }
}
