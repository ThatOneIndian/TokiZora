// swift-tools-version: 5.10
import PackageDescription

// Run scripts/build-ios.sh first: it produces the xcframework and the generated bindings.
let package = Package(
    name: "TokizoraCoreKit",
    platforms: [.iOS(.v17)],
    products: [.library(name: "TokizoraCoreKit", targets: ["TokizoraCoreKit"])],
    targets: [
        .binaryTarget(name: "TokizoraCoreFFI", path: "TokizoraCoreFFI.xcframework"),
        .target(name: "TokizoraCoreKit", dependencies: ["TokizoraCoreFFI"]),
    ]
)
