import AuthenticationServices
import SwiftUI
import TokizoraCoreKit

/// The row in Settings that leads to the account.
struct SyncSection: View {
    @Environment(CloudSync.self) private var sync

    var body: some View {
        Section {
            NavigationLink { SyncView() } label: { LabeledContent("Sync · Beta", value: sync.summary) }.accessibilityIdentifier("sync")
        } footer: { FormNote("Have this calendar on your other phones, tablets and computers too.") }
    }
}

/// Settings, Sync: the account, the switch, how it is doing, and what was changed on two devices.
struct SyncView: View {
    @Environment(CloudSync.self) private var sync
    @Environment(\.theme) private var theme

    var body: some View {
        Form {
            Group {
                if sync.isCutOff {
                    Section { FormNote("You were signed out. Sign in again to keep syncing. Nothing on this device is lost.", isError: true) }
                }
                if let user = sync.user { SignedInSections(email: user.email ?? "your account") } else { SignInSections() }
            }
            .listRowBackground(theme.elevated)
        }
        .font(.ui(16)).foregroundStyle(theme.textPrimary)
        .scrollContentBackground(.hidden).background(theme.sky)
        .navigationTitle("Sync · Beta")
        .onDisappear { if !sync.isBusy { sync.said = nil } }
    }
}

/// What came of the last thing asked of the account.
private struct Answer: View {
    @Environment(CloudSync.self) private var sync

    var body: some View {
        if let said = sync.said {
            FormNote(said.text, isError: said.isError).accessibilityIdentifier("sync-said")
                .onAppear { AccessibilityNotification.Announcement(said.text).post() }
        }
    }
}

private struct SignInSections: View {
    @Environment(CloudSync.self) private var sync
    @Environment(\.theme) private var theme
    @Environment(\.webAuthenticationSession) private var browser
    @State private var email = ""
    @State private var password = ""
    @State private var nonce = ""
    @FocusState private var focus: Field?
    private enum Field { case email, password }

    private var address: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var isAddress: Bool { !sync.isBusy && address.contains("@") }
    private var isReady: Bool { isAddress && !password.isEmpty }

    var body: some View {
        Section {
            TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress)
                .focused($focus, equals: .email).submitLabel(.next).onSubmit { focus = .password }
                .accessibilityIdentifier("sync-email")
            SecureField("Password", text: $password).textContentType(.password)
                .focused($focus, equals: .password).submitLabel(.go).onSubmit(signIn)
                .accessibilityIdentifier("sync-password")
            Answer()
            Group {
                Button("Sign in", action: signIn).disabled(!isReady).accessibilityIdentifier("sync-sign-in")
                Button("Create account") { sync.signUp(address, password) }.disabled(!isReady).accessibilityIdentifier("sync-sign-up")
                Button("Forgot password") { sync.sendReset(address) }.disabled(!isAddress).accessibilityIdentifier("sync-forgot")
            }
            .foregroundStyle(theme.goldText)
        } footer: {
            if !sync.isCutOff {
                FormNote("Your calendar is on this device only. Sign in to have it on your other devices too. Nothing is sent until you turn sync on.")
            }
        }
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        Section {
            SignInWithAppleButton(.continue) { request in
                nonce = Account.random()
                request.requestedScopes = [.email]
                request.nonce = Account.hash(nonce)
            } onCompletion: { result in
                // Closed without signing in: nothing to say.
                guard case let .success(done) = result, let apple = done.credential as? ASAuthorizationAppleIDCredential else { return }
                sync.signInWithApple(token: apple.identityToken, nonce: nonce)
            }
            .signInWithAppleButtonStyle(theme.isDark ? .white : .black)
            .frame(height: 46).listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
            .accessibilityIdentifier("sync-apple")
            Button("Continue with Google") {
                sync.signInWithGoogle { page in
                    do { return try await browser.authenticate(using: page, callbackURLScheme: Account.scheme) } catch ASWebAuthenticationSessionError.canceledLogin { return nil }
                }
            }
            .foregroundStyle(theme.goldText).accessibilityIdentifier("sync-google")
        }
        .disabled(sync.isBusy)
    }

    private func signIn() {
        guard isReady else { return }
        sync.signIn(address, password)
    }
}

private struct SignedInSections: View {
    let email: String
    @Environment(CloudSync.self) private var sync
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme
    @State private var isLeaving = false
    @State private var isDeleting = false

    var body: some View {
        Section {
            Toggle("Sync this calendar", isOn: Binding(get: { sync.isOn }, set: { $0 ? sync.turnOn() : sync.turnOff() })).tint(theme.gold)
                .accessibilityIdentifier("sync-toggle")
            if sync.isOn {
                Text(sync.line).font(.ui(14)).monospacedDigit().foregroundStyle(theme.textSecondary).accessibilityIdentifier("sync-line")
                Button("Sync now") { sync.syncNow() }.foregroundStyle(theme.goldText).accessibilityIdentifier("sync-now")
            }
        } footer: {
            if sync.isOn || store.cloud.userId == nil {
                FormNote("Signed in as \(email). Events, tasks, calendars and settings are the same on every device you sign in on. Travel addresses stay here.")
            } else {
                FormNote("This calendar was syncing with another account. Turned on, it joins what \(email) has.")
            }
        }
        if sync.isOn { ForEach(store.cloud.conflicts) { ConflictSection(conflict: $0) } }
        Section {
            Answer()
            Button("Sign out…") { isLeaving = true }.foregroundStyle(theme.goldText).accessibilityIdentifier("sync-sign-out")
            Button("Delete account…") { isDeleting = true }.foregroundStyle(theme.coralText).accessibilityIdentifier("sync-delete")
        }
        .disabled(sync.isBusy)
        .alert("Sign out on this device?", isPresented: $isLeaving) {
            Button("Keep the calendar here") { sync.signOut(clear: false) }
            if sync.isOn { Button("Remove it from this device", role: .destructive) { sync.signOut(clear: true) } }
            Button("Cancel", role: .cancel) {}
        } message: { Text("Your account and your other devices keep everything.\(waiting)") }
        .alert("Delete your account?", isPresented: $isDeleting) {
            Button("Delete account", role: .destructive) { sync.deleteAccount() }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The account and everything it keeps on the server are deleted for good. The calendars on your devices stay where they are.") }
    }

    private var waiting: String {
        switch sync.waiting {
        case 0: ""
        case 1: " 1 change made here did not reach them yet."
        default: " \(sync.waiting) changes made here did not reach them yet."
        }
    }
}

/// One item changed here and elsewhere in ways that could not be combined. The other version is on the
/// calendar until this is settled.
private struct ConflictSection: View {
    let conflict: CloudConflict
    @Environment(CalendarStore.self) private var store
    @Environment(\.theme) private var theme

    var body: some View {
        let theirs = store.stored(conflict.itemId)
        let title = conflict.mine.title.isEmpty ? "Untitled" : conflict.mine.title
        Section {
            Text("“\(title)” was changed on two devices").font(.ui(16, .semibold)).accessibilityIdentifier("sync-conflict")
            ForEach(conflict.lines(theirs, zone: store.settings.viewZone, store.locale), id: \.label) { line in
                VStack(alignment: .leading, spacing: 4) {
                    Text(line.label).font(.ui(13, .semibold)).foregroundStyle(theme.textSecondary)
                    Text("Here: \(line.mine)").lineLimit(3)
                    Text("Other device: \(line.theirs)").lineLimit(3)
                }
                .font(.ui(15)).monospacedDigit().accessibilityElement(children: .combine)
            }
            Group {
                Button("Keep this one") { store.resolve(conflict, keep: .mine) }
                    .accessibilityLabel("Keep this device’s version of \(title)").accessibilityIdentifier("conflict-mine")
                Button("Keep the other") { store.resolve(conflict, keep: .theirs) }
                    .accessibilityLabel("Keep the other device’s version of \(title)").accessibilityIdentifier("conflict-theirs")
                if theirs != nil {
                    Button("Keep both") { store.resolve(conflict, keep: .both) }
                        .accessibilityLabel("Keep both versions of \(title)").accessibilityIdentifier("conflict-both")
                }
            }
            .foregroundStyle(theme.goldText)
        }
        .listRowBackground(theme.elevated.overlay(theme.coral.opacity(0.14)))
    }
}
