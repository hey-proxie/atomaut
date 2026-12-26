// VoiceHelper: the one native piece of atomaut's voice plugin (HEY-72).
//
// WHY IT EXISTS. On speakers the plugin hears its own replies, and only AVAudioEngine voice processing removes that echo. It removes only what the SAME engine plays, so this app records the
// microphone AND plays every sound the plugin makes. It is started through LaunchServices (`open -g -j -a VoiceHelper.app --args --socket <path>`), so macOS charges the microphone to this app's
// one grant and not to node.
//
// THE PROTOCOL. Unix domain socket, mode 0600, one request per connection. A request is one line of JSON.
//   {"op":"status"}                                  -> {"version":3,"microphone":"granted"|"denied"|"undetermined","playing":bool,"input":"<device name>"|null}
//   {"op":"capture"}                                 -> raw frames of 480 samples (30 ms), 16 kHz mono s16le, until the client closes. Voice processing records from the system's default input
//                                                       (System Settings › Sound › Input), and `input` in `status` names the one it last recorded from.
//   {"op":"play","rate":24000}  + raw s16le mono PCM -> {"end":"done"|"stopped"} once the client half-closes and the sound has played
//   {"op":"play-file","path":"/System/Library/Sounds/Pop.aiff"} -> {"end":"done"|"stopped"}
//   {"op":"stop"}                                    -> {"ok":true} once all playback has stopped
// `protocolVersion` is the same number as HELPER_PROTOCOL_VERSION in plugins/voice/helper-link/helper-client.ts: a mismatch is refused there, with a message that says to rebuild.
//
// THE MICROPHONE IS OPEN ONLY WHILE A CAPTURE CLIENT IS CONNECTED, so `atomaut stop listener` is the hard mute. The app quits after 60 s with no connection at all.
// A MICROPHONE THAT IS NOT GRANTED IS NOT AN ERROR: the capture stream then carries zeros, which the plugin's silence check names (HEY-71).

import AppKit
import AVFoundation
import CoreAudio
import Darwin
import Foundation

let protocolVersion = 3
let captureRate = 16_000.0
/// 30 ms of 16 kHz mono s16le: the frame the plugin reads.
let captureFrameBytes = 960
let idleQuitSeconds = 60.0
/// How long a first capture waits for the person to answer macOS's microphone prompt.
let promptWaitSeconds = 60.0

// MARK: - One client's connection

/// A connected client: blocking reads and writes on one file descriptor.
final class Connection {
    private let fd: Int32
    private let lock = NSLock()
    private var isClosed = false
    private var buffered = Data()

    init(fd: Int32) {
        self.fd = fd
    }

    /// The next line the client sends, without its newline; nil when it closes first.
    func receiveLine() -> String? {
        while true {
            if let newline = buffered.firstIndex(of: 0x0A) {
                let line = buffered[buffered.startIndex..<newline]
                buffered = Data(buffered[buffered.index(after: newline)...])
                return String(data: line, encoding: .utf8)
            }
            guard let chunk = receiveRaw(max: 4096) else { return nil }
            buffered.append(chunk)
        }
    }

    /// Up to `max` bytes; what followed the request line comes first. Nil at the end of the stream, which is a half-close or a disconnect.
    func receive(max: Int) -> Data? {
        if !buffered.isEmpty {
            let held = buffered
            buffered = Data()
            return held
        }
        return receiveRaw(max: max)
    }

    private func receiveRaw(max: Int) -> Data? {
        var bytes = [UInt8](repeating: 0, count: max)
        while true {
            let count = bytes.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress, max) }
            if count > 0 { return Data(bytes[0..<count]) }
            if count < 0 && errno == EINTR { continue }
            return nil
        }
    }

    /// Sends all of `data`; false when the client is gone.
    @discardableResult
    func send(_ data: Data) -> Bool {
        var sent = 0
        while sent < data.count {
            let count = data.withUnsafeBytes { Darwin.write(fd, $0.baseAddress! + sent, data.count - sent) }
            if count < 0 && errno == EINTR { continue }
            if count <= 0 { return false }
            sent += count
        }
        return true
    }

    @discardableResult
    func sendLine(_ object: [String: Any]) -> Bool {
        guard let json = try? JSONSerialization.data(withJSONObject: object) else { return false }
        return send(json + Data([0x0A]))
    }

    func close() {
        lock.lock()
        defer { lock.unlock() }
        if isClosed { return }
        isClosed = true
        Darwin.close(fd)
    }
}

// MARK: - The microphone's grant

func microphoneState() -> String {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return "granted"
    case .notDetermined: return "undetermined"
    default: return "denied"
    }
}

/// Asks macOS for the microphone when it has not been asked, and waits for the answer. True when it is granted.
func microphoneIsGranted() -> Bool {
    if microphoneState() == "undetermined" {
        let answered = DispatchSemaphore(value: 0)
        AVCaptureDevice.requestAccess(for: .audio) { _ in answered.signal() }
        _ = answered.wait(timeout: .now() + promptWaitSeconds)
    }
    return microphoneState() == "granted"
}

// MARK: - Which microphone

/// The system's default input device, or nil.
func defaultInputDevice() -> AudioDeviceID? {
    var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultInputDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var device = AudioDeviceID(0)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    return AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &device) == noErr && device != 0 ? device : nil
}

/// The name of the Core Audio device `device`, or nil.
func deviceName(_ device: AudioDeviceID) -> String? {
    var address = AudioObjectPropertyAddress(mSelector: kAudioObjectPropertyName, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var name: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, &name) == noErr, let named = name else { return nil }
    return named.takeRetainedValue() as String
}

// MARK: - A capture client

/// One `capture` connection, written to from the audio thread through a queue of its own, so that a slow client never stalls the microphone.
final class Sink {
    let connection: Connection
    private let queue = DispatchQueue(label: "voice-helper.sink")

    init(connection: Connection) {
        self.connection = connection
    }

    func deliver(_ frame: Data) {
        queue.async { [connection] in
            if !connection.send(frame) { connection.close() }
        }
    }
}

// MARK: - The engine: one AVAudioEngine records and plays, so that voice processing knows what was played

enum End: String {
    case done
    case stopped
}

/// One sound admitted to the speaker.
final class Sound {
    let generation: Int
    private let lock = NSLock()
    private var outstanding = 0

    init(generation: Int) {
        self.generation = generation
    }

    func scheduled() {
        lock.lock()
        outstanding += 1
        lock.unlock()
    }

    func played() {
        lock.lock()
        outstanding -= 1
        lock.unlock()
    }

    var isFinished: Bool {
        lock.lock()
        defer { lock.unlock() }
        return outstanding == 0
    }
}

// MARK: - When the microphone is opened and closed

/// The decisions of opening and closing the capture, apart from the engine they act on, so `--self-test` runs them against a stand-in engine, with no microphone.
/// `isCapturing` is what the helper believes; `isRunning` is what the engine is. They part when macOS stops the engine under open streams, on an audio hardware change.
final class CaptureLifecycle {
    private let isRunning: () -> Bool
    private let open: () throws -> Void
    private let close: () -> Void
    private(set) var isCapturing = false

    init(isRunning: @escaping () -> Bool, open: @escaping () throws -> Void, close: @escaping () -> Void) {
        (self.isRunning, self.open, self.close) = (isRunning, open, close)
    }

    /// A capture client arrived: opens the capture for the first one, and again when the engine stopped under the ones before. Throws, capturing nothing, when it cannot open.
    func clientArrived() throws {
        if isCapturing && !isRunning() { shut() }
        if !isCapturing { try reopen() }
    }

    /// The last capture client left: closes the capture.
    func lastClientLeft() {
        if isCapturing { shut() }
    }

    /// The audio hardware changed: a capture the engine stopped under clients that are still there is opened again. Throws, capturing nothing, when it cannot open.
    func hardwareChanged(hasClients: Bool) throws {
        guard isCapturing, hasClients, !isRunning() else { return }
        shut()
        try reopen()
    }

    private func reopen() throws {
        try open()
        isCapturing = true
    }

    private func shut() {
        close()
        isCapturing = false
    }
}

// MARK: - The capture's clients

/// The capture's clients, and the lifecycle they and the audio hardware drive, apart from AVAudioEngine, so `--self-test` runs this very code with a stand-in engine and real notifications.
/// `lock` is the one that serialises every change to the engine; the clients have a lock of their own, since the audio thread reads them for every frame.
final class CaptureHub<Client: AnyObject> {
    let lifecycle: CaptureLifecycle
    private let lock: NSLock
    private let clientLock = NSLock()
    private var clients: [ObjectIdentifier: Client] = [:]
    private let onReopenFailure: (Error) -> Void
    private let afterChange: () -> Void
    private var observer: NSObjectProtocol?

    /// Watches AVAudioEngineConfigurationChange from `source` (the engine): macOS posts it when the audio hardware changes, having stopped the engine. It is handled off the posting thread, since it
    /// can come from inside an engine call made under `lock`. `afterChange` is told when one has been handled, for the self-test.
    init(lock: NSLock, lifecycle: CaptureLifecycle, changesOf source: AnyObject, onReopenFailure: @escaping (Error) -> Void, afterChange: @escaping () -> Void = {}) {
        (self.lock, self.lifecycle, self.onReopenFailure, self.afterChange) = (lock, lifecycle, onReopenFailure, afterChange)
        observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: source, queue: nil) { [weak self] _ in
            DispatchQueue.global().async { self?.hardwareChanged() }
        }
    }

    deinit {
        if let observer = observer { NotificationCenter.default.removeObserver(observer) }
    }

    /// Adds `client`, opening the capture for the first one, or again when the engine stopped under the ones before. Throws, keeping nothing, when it cannot open.
    func add(_ client: Client) throws {
        lock.lock()
        defer { lock.unlock() }
        setClient(client, present: true)
        do { try lifecycle.clientArrived() } catch {
            setClient(client, present: false)
            throw error
        }
    }

    /// Removes `client`, closing the capture with the last one.
    func remove(_ client: Client) {
        lock.lock()
        defer { lock.unlock() }
        setClient(client, present: false)
        if !hasClients { lifecycle.lastClientLeft() }
    }

    /// The clients now, for the audio thread.
    var current: [Client] {
        clientLock.lock()
        defer { clientLock.unlock() }
        return Array(clients.values)
    }

    var hasClients: Bool {
        clientLock.lock()
        defer { clientLock.unlock() }
        return !clients.isEmpty
    }

    /// The audio hardware changed: the capture is opened again while anybody records (`CaptureLifecycle.hardwareChanged`).
    private func hardwareChanged() {
        lock.lock()
        do { try lifecycle.hardwareChanged(hasClients: hasClients) } catch { onReopenFailure(error) }
        lock.unlock()
        afterChange()
    }

    private func setClient(_ client: Client, present: Bool) {
        clientLock.lock()
        clients[ObjectIdentifier(client)] = present ? client : nil
        clientLock.unlock()
    }
}

final class Audio {
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    /// Serialises every change to the engine, and guards `generation`, `isCapturing` and `activeSounds`. The audio thread never takes it: stopping the engine waits for the audio thread.
    private let engineLock = NSLock()
    /// One sound at a time on the speaker: the plugin's own queue orders its sends, and this keeps a second process from overlapping.
    private let speaker = DispatchSemaphore(value: 1)
    private var generation = 0
    private lazy var capture = CaptureHub<Sink>(
        lock: engineLock,
        lifecycle: CaptureLifecycle(isRunning: { [unowned self] in engine.isRunning }, open: { [unowned self] in try startCapture() }, close: { [unowned self] in stopCapture() }),
        changesOf: engine,
        onReopenFailure: { error in FileHandle.standardError.write(Data("VoiceHelper: the microphone could not start again after an audio change: \(error)\n".utf8)) })
    private var isCapturing: Bool { capture.lifecycle.isCapturing }
    /// The name of the device it last recorded from, for `status`: kept after the capture ends, since the plugin asks once it has closed a run of zeros. Nil before the first capture.
    private(set) var inputName: String?
    private var activeSounds = 0
    private var converter: AVAudioConverter?
    private var pending = Data()
    private let captureFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: captureRate, channels: 1, interleaved: true)!

    /// Starts watching the audio hardware at once (`CaptureHub`): macOS stops the engine when it changes, and the capture is opened again while anybody records.
    init() {
        engine.attach(player)
        _ = capture
    }

    var isPlaying: Bool {
        engineLock.lock()
        defer { engineLock.unlock() }
        return activeSounds > 0
    }

    // MARK: capture

    /// Adds `sink`, opening the microphone for the first one, or again when the engine stopped under the ones before. Throws when the engine cannot start.
    func add(_ sink: Sink) throws {
        try capture.add(sink)
    }

    /// Removes `sink`, closing the microphone with the last one.
    func remove(_ sink: Sink) {
        capture.remove(sink)
    }

    /// Voice processing is switched on only for as long as somebody records, and the engine is stopped while it is changed: what plays then is cut.
    ///
    /// THE CONVERTER TAKES CHANNEL 0 BY NAME. With voice processing on, the input node hands over 9 channels in a discrete layout (`kAudioChannelLayoutTag_DiscreteInOrder | 9`), every channel the
    /// same signal. An AVAudioConverter from that layout to mono, with or without `downmix`, writes exact zeros: it finds no channel it can map to mono. `channelMap = [0]` makes it take the first.
    /// Measured on a MacBook Pro (macOS 27.2, 2026-12-15): float input RMS 0.0018, converted int16 RMS 0 without the map, 60 with it.
    ///
    /// NO DEVICE IS SET ON THE INPUT UNIT. With voice processing, the input and output nodes share one unit, and its `kAudioOutputUnitProperty_CurrentDevice` is the OUTPUT device. Setting a
    /// microphone there after voice processing is on makes the engine fail to start (-10875, kAUInitialize on the output node). Setting one before is ignored: voice processing records from the
    /// system's default input. So the helper records from that, and `status` names it.
    private func startCapture() throws {
        cutPlayback()
        engine.stop()
        let input = engine.inputNode
        try input.setVoiceProcessingEnabled(true)
        keepOtherAudioLoud(input)
        inputName = defaultInputDevice().flatMap(deviceName)
        let format = input.outputFormat(forBus: 0)
        converter = AVAudioConverter(from: format, to: captureFormat)
        converter?.channelMap = [0]
        pending = Data()
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in self?.heard(buffer) }
        engine.prepare()
        try engine.start()
    }

    /// Voice processing lowers every other sound on the Mac while it runs ("ducking"), so music, videos and calls go quiet as long as the helper listens. This turns that down to the
    /// least macOS allows. Before macOS 14 there is no setting, and other audio stays ducked.
    private func keepOtherAudioLoud(_ input: AVAudioInputNode) {
        if #available(macOS 14.0, *) {
            input.voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration(enableAdvancedDucking: false, duckingLevel: .min)
        }
    }

    private func stopCapture() {
        engine.inputNode.removeTap(onBus: 0)
        cutPlayback()
        engine.stop()
        try? engine.inputNode.setVoiceProcessingEnabled(false)
        converter = nil
    }

    /// Runs on the audio thread: converts what the microphone heard to 16 kHz mono s16le and sends each whole frame to every capture client.
    private func heard(_ buffer: AVAudioPCMBuffer) {
        guard let converter = converter else { return }
        let ratio = captureRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
        guard let converted = AVAudioPCMBuffer(pcmFormat: captureFormat, frameCapacity: capacity) else { return }
        var supplied = false
        var failure: NSError?
        converter.convert(to: converted, error: &failure) { _, status in
            if supplied {
                status.pointee = .noDataNow
                return nil
            }
            supplied = true
            status.pointee = .haveData
            return buffer
        }
        let samples = Int(converted.frameLength)
        guard failure == nil, samples > 0, let channel = converted.int16ChannelData else { return }
        pending.append(Data(bytes: channel[0], count: samples * 2))
        while pending.count >= captureFrameBytes {
            let frame = Data(pending.prefix(captureFrameBytes))
            pending.removeFirst(captureFrameBytes)
            broadcast(frame)
        }
    }

    private func broadcast(_ frame: Data) {
        for sink in capture.current { sink.deliver(frame) }
    }

    // MARK: playback

    /// Waits for the speaker. Nil when a stop came in the meantime: that sound is stopped before it began.
    func admit() -> Sound? {
        engineLock.lock()
        let asked = generation
        engineLock.unlock()
        speaker.wait()
        engineLock.lock()
        defer { engineLock.unlock() }
        if generation != asked {
            speaker.signal()
            return nil
        }
        activeSounds += 1
        return Sound(generation: generation)
    }

    /// Connects the player to the mixer in `format`, and starts the engine if nobody records yet. The microphone stays closed for a sound alone.
    func begin(_ sound: Sound, format: AVAudioFormat) throws {
        engineLock.lock()
        defer { engineLock.unlock() }
        if sound.generation != generation { return }
        engine.disconnectNodeOutput(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
        if !engine.isRunning {
            engine.prepare()
            try engine.start()
        }
        player.play()
    }

    func schedule(_ buffer: AVAudioPCMBuffer, for sound: Sound) {
        if isCut(sound) { return }
        sound.scheduled()
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in sound.played() }
    }

    func isCut(_ sound: Sound) -> Bool {
        engineLock.lock()
        defer { engineLock.unlock() }
        return sound.generation != generation
    }

    /// Waits for everything scheduled for `sound` to have played, or for a stop.
    func finish(_ sound: Sound) -> End {
        while !sound.isFinished && !isCut(sound) { usleep(20_000) }
        let end: End = isCut(sound) ? .stopped : .done
        engineLock.lock()
        activeSounds -= 1
        if activeSounds == 0 && !isCapturing {
            player.stop()
            engine.stop()
        }
        engineLock.unlock()
        speaker.signal()
        return end
    }

    /// Cuts all playback at once: every sound admitted or waiting is stopped.
    func stop() {
        engineLock.lock()
        defer { engineLock.unlock() }
        cutPlayback()
    }

    private func cutPlayback() {
        generation += 1
        player.stop()
    }
}

// MARK: - The requests

final class Server {
    private let path: String
    private let audio = Audio()
    private let lock = NSLock()
    private var connections = 0
    private var lastActive = Date()

    init(path: String) {
        self.path = path
    }

    /// Whether nobody has been connected for `idleQuitSeconds`.
    var isIdle: Bool {
        lock.lock()
        defer { lock.unlock() }
        return connections == 0 && Date().timeIntervalSince(lastActive) >= idleQuitSeconds
    }

    /// Binds the socket, mode 0600, removing a stale one at the path first, and accepts on a thread of its own. Exits when it cannot.
    func start() {
        unlink(path)
        let listener = socket(AF_UNIX, SOCK_STREAM, 0)
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bytes = Array(path.utf8CString)
        guard listener >= 0, bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { fail("the socket path is too long or no socket could be made: \(path)") }
        withUnsafeMutablePointer(to: &address.sun_path) { target in
            target.withMemoryRebound(to: CChar.self, capacity: bytes.count) { destination in
                for (index, byte) in bytes.enumerated() { destination[index] = byte }
            }
        }
        let previous = umask(0o177)
        let bound = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        umask(previous)
        chmod(path, 0o600)
        guard bound == 0, listen(listener, 16) == 0 else { fail("could not listen at \(path): \(String(cString: strerror(errno)))") }
        Thread.detachNewThread { [self] in accept(on: listener) }
    }

    func cleanup() {
        unlink(path)
    }

    private func fail(_ message: String) -> Never {
        FileHandle.standardError.write(Data("VoiceHelper: \(message)\n".utf8))
        exit(1)
    }

    private func accept(on listener: Int32) {
        while true {
            let client = Darwin.accept(listener, nil, nil)
            if client < 0 {
                if errno == EINTR { continue }
                return
            }
            let connection = Connection(fd: client)
            track(+1)
            Thread.detachNewThread { [self] in
                handle(connection)
                connection.close()
                track(-1)
            }
        }
    }

    private func track(_ change: Int) {
        lock.lock()
        connections += change
        lastActive = Date()
        lock.unlock()
    }

    private func handle(_ connection: Connection) {
        guard let line = connection.receiveLine(), let data = line.data(using: .utf8),
              let request = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let op = request["op"] as? String else {
            connection.sendLine(["error": "a request is one line of JSON with an op"])
            return
        }
        switch op {
        case "status": connection.sendLine(["version": protocolVersion, "microphone": microphoneState(), "playing": audio.isPlaying, "input": audio.inputName ?? NSNull()])
        case "stop":
            audio.stop()
            connection.sendLine(["ok": true])
        case "capture": capture(connection)
        case "play": playStream(connection, rate: (request["rate"] as? NSNumber)?.doubleValue ?? 0)
        case "play-file": playFile(connection, path: request["path"] as? String ?? "")
        default: connection.sendLine(["error": "unknown op \(op)"])
        }
    }

    /// Streams the microphone until the client closes. Without the grant the stream is zeros, at the pace of the real one, which the plugin names as a missing grant.
    private func capture(_ connection: Connection) {
        if !microphoneIsGranted() {
            streamZeros(to: connection)
            return
        }
        let sink = Sink(connection: connection)
        do { try audio.add(sink) } catch {
            FileHandle.standardError.write(Data("VoiceHelper: the microphone could not start: \(error)\n".utf8))
            streamZeros(to: connection)
            return
        }
        while connection.receive(max: 64) != nil {}
        audio.remove(sink)
    }

    private func streamZeros(to connection: Connection) {
        let zeros = Data(count: captureFrameBytes)
        while connection.send(zeros) { usleep(30_000) }
    }

    /// Plays raw s16le mono PCM at `rate` as it arrives, until the client half-closes.
    private func playStream(_ connection: Connection, rate: Double) {
        guard rate >= 8_000, rate <= 192_000, let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false) else {
            connection.sendLine(["error": "play needs a rate between 8000 and 192000"])
            return
        }
        guard let sound = audio.admit() else {
            connection.sendLine(["end": End.stopped.rawValue])
            return
        }
        do { try audio.begin(sound, format: format) } catch {
            _ = audio.finish(sound)
            connection.sendLine(["error": "the speaker could not start: \(error)"])
            return
        }
        var odd = Data()
        while let chunk = connection.receive(max: 16_384) {
            let bytes = odd + chunk
            let whole = bytes.count - bytes.count % 2
            odd = bytes.suffix(bytes.count - whole)
            if whole > 0, !audio.isCut(sound), let buffer = floatBuffer(from: bytes.prefix(whole), format: format) { audio.schedule(buffer, for: sound) }
        }
        connection.sendLine(["end": audio.finish(sound).rawValue])
    }

    private func playFile(_ connection: Connection, path: String) {
        guard path.hasPrefix("/"), !path.contains(".."), let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)),
              file.length > 0, let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)), (try? file.read(into: buffer)) != nil else {
            connection.sendLine(["error": "there is no sound file at \(path)"])
            return
        }
        guard let sound = audio.admit() else {
            connection.sendLine(["end": End.stopped.rawValue])
            return
        }
        do { try audio.begin(sound, format: file.processingFormat) } catch {
            _ = audio.finish(sound)
            connection.sendLine(["error": "the speaker could not start: \(error)"])
            return
        }
        audio.schedule(buffer, for: sound)
        connection.sendLine(["end": audio.finish(sound).rawValue])
    }
}

/// `pcm`, raw little-endian 16-bit mono, as floats in `format`.
func floatBuffer(from pcm: Data, format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let frames = pcm.count / 2
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)), let channel = buffer.floatChannelData else { return nil }
    buffer.frameLength = AVAudioFrameCount(frames)
    pcm.withUnsafeBytes { raw in
        for index in 0..<frames {
            let sample = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: index * 2, as: Int16.self))
            channel[0][index] = Float(sample) / 32_768
        }
    }
    return buffer
}

// MARK: - The self-test

/// A stand-in for the engine: whether it runs, and what was opened and closed on it.
final class StandInEngine {
    var running = false
    var failsToOpen = false
    var log: [String] = []

    func lifecycle() -> CaptureLifecycle {
        CaptureLifecycle(isRunning: { [unowned self] in running }, open: { [unowned self] in
            if failsToOpen { throw NSError(domain: "stand-in", code: 1) }
            log.append("open")
            running = true
        }, close: { [unowned self] in
            log.append("close")
            running = false
        })
    }
}

/// A client of the stand-in capture.
final class StandInClient {}

/// Runs `CaptureHub` as the helper runs it, with a stand-in engine and the real NotificationCenter: clients open and close the capture, and an AVAudioEngineConfigurationChange from the
/// engine, and from nothing else, opens a stopped capture again, off the posting thread.
func hubSelfTest(_ expect: (Bool, String) -> Void) {
    let engine = StandInEngine(), source = NSObject(), handled = DispatchSemaphore(value: 0)
    let hub = CaptureHub<StandInClient>(lock: NSLock(), lifecycle: engine.lifecycle(), changesOf: source, onReopenFailure: { _ in }, afterChange: { handled.signal() })
    let first = StandInClient(), second = StandInClient()
    try? hub.add(first)
    try? hub.add(second)
    hub.remove(first)
    expect(engine.log == ["open"] && hub.hasClients, "two clients open the capture once, and one leaving keeps it open")
    engine.running = false
    try? hub.add(first)
    expect(engine.log == ["open", "close", "open"] && engine.running, "a client that finds the engine stopped under the capture opens it again")
    hub.remove(first)
    engine.running = false
    NotificationCenter.default.post(name: .AVAudioEngineConfigurationChange, object: NSObject())
    expect(handled.wait(timeout: .now() + 0.5) == .timedOut && engine.log.count == 3 && !engine.running, "a configuration change from another engine is not taken")
    NotificationCenter.default.post(name: .AVAudioEngineConfigurationChange, object: source)
    expect(handled.wait(timeout: .now() + 5) == .success, "a configuration change from the engine is handled")
    expect(engine.log == ["open", "close", "open", "close", "open"] && engine.running, "a configuration change that stopped the engine under a client opens the capture again")
    hub.remove(second)
    expect(engine.log.last == "close" && !hub.hasClients, "the last client leaving closes the capture")
    engine.failsToOpen = true
    let third = StandInClient()
    expect((try? hub.add(third)) == nil && !hub.hasClients, "a client whose capture cannot open is not kept")
}

/// Runs `CaptureLifecycle` through each case against a stand-in engine, with no microphone, and prints each failure. The number of failures, 0 when all hold.
func lifecycleSelfTest() -> Int32 {
    var failures: Int32 = 0
    func expect(_ holds: Bool, _ what: String) {
        if !holds { failures += 1; print("FAIL: \(what)") }
    }
    do {
        let engine = StandInEngine(), capture = engine.lifecycle()
        try capture.clientArrived()
        try capture.clientArrived()
        expect(engine.log == ["open"] && capture.isCapturing, "the first client opens the capture, and a second with the engine running opens nothing more")
        engine.running = false
        try capture.clientArrived()
        expect(engine.log == ["open", "close", "open"] && engine.running, "a client that finds the engine stopped under the capture closes it and opens it again")
        engine.running = false
        try capture.hardwareChanged(hasClients: true)
        expect(engine.log == ["open", "close", "open", "close", "open"] && engine.running, "an audio change that stopped the engine under clients opens the capture again")
        try capture.hardwareChanged(hasClients: true)
        expect(engine.log.count == 5, "an audio change with the engine still running changes nothing")
        engine.running = false
        try capture.hardwareChanged(hasClients: false)
        expect(engine.log.count == 5, "an audio change with no clients left opens nothing")
        capture.lastClientLeft()
        expect(engine.log.last == "close" && !capture.isCapturing, "the last client leaving closes the capture")
        try capture.hardwareChanged(hasClients: true)
        expect(engine.log.count == 6, "an audio change with nothing capturing opens nothing")
        engine.failsToOpen = true
        do {
            try capture.clientArrived()
            expect(false, "a capture that cannot open throws")
        } catch {
            expect(!capture.isCapturing, "a capture that cannot open is not taken as capturing")
        }
    } catch {
        expect(false, "no step but the failing open throws: \(error)")
    }
    hubSelfTest(expect)
    if failures == 0 { print("self-test: the capture lifecycle holds") }
    return failures
}

// MARK: - Start

signal(SIGPIPE, SIG_IGN)
let arguments = CommandLine.arguments
if arguments.contains("--self-test") { exit(lifecycleSelfTest()) }
guard let flag = arguments.firstIndex(of: "--socket"), flag + 1 < arguments.count else {
    FileHandle.standardError.write(Data("usage: VoiceHelper --socket <path>\n".utf8))
    exit(2)
}
let server = Server(path: arguments[flag + 1])
server.start()

signal(SIGTERM, SIG_IGN)
let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termination.setEventHandler {
    server.cleanup()
    exit(0)
}
termination.resume()

let idleCheck = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in
    if server.isIdle {
        server.cleanup()
        exit(0)
    }
}
_ = idleCheck

let application = NSApplication.shared
application.setActivationPolicy(.accessory)
application.run()
