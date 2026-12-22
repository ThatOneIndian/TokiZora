import Foundation

/// What to call the device in a sentence: "On this iPad only". The app sets it as it starts; nothing else does.
enum Device {
    nonisolated(unsafe) static var name = "iPhone"
}
