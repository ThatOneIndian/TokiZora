@file:OptIn(ExperimentalCoroutinesApi::class)

package app.hoshizora.tokizora

import app.hoshizora.tokizora.cloud.Account
import app.hoshizora.tokizora.cloud.CloudException
import app.hoshizora.tokizora.cloud.CloudServer
import app.hoshizora.tokizora.cloud.Http
import app.hoshizora.tokizora.cloud.SupabaseServer
import app.hoshizora.tokizora.cloud.SyncPhase
import app.hoshizora.tokizora.core.CalendarItem
import app.hoshizora.tokizora.core.CloudKeep
import app.hoshizora.tokizora.core.ItemKind
import app.hoshizora.tokizora.core.lines
import app.hoshizora.tokizora.model.AppSettings
import app.hoshizora.tokizora.model.CalendarStore
import app.hoshizora.tokizora.model.CloudSync
import app.hoshizora.tokizora.model.SnapshotFile
import app.hoshizora.tokizora.model.syncLine
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.time.ZoneId
import java.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Behaves like `sync_push` and the two tables of the account sync migration, for one account. */
internal class FakeCloud : CloudServer {
    val records = mutableMapOf<String, JsonObject>()
    var revision = 0L
    var isOffline = false
    var pulls = 0
    var pushes = 0
    val refuses = mutableSetOf<String>()
    private val listeners = mutableSetOf<(Long?) -> Unit>()

    fun put(kind: String, id: String, body: JsonElement): JsonObject {
        val record = buildJsonObject { put("kind", kind); put("id", id); put("revision", ++revision); put("body", body) }
        records["$kind/$id"] = record
        return record
    }

    fun title(id: String) = (records["item/$id"]?.get("body") as? JsonObject)?.get("title")?.jsonPrimitive?.content

    override suspend fun pull(cursor: Long): JsonArray {
        pulls++
        reach()
        return JsonArray(records.values.filter { it.revision > cursor }.sortedBy { it.revision }.take(CloudServer.PAGE_SIZE))
    }

    override suspend fun push(changes: JsonArray): JsonArray {
        pushes++
        reach()
        val taken = changes.map { it.jsonObject }.mapNotNull { change ->
            val (kind, id) = listOf("kind", "id").map { change.getValue(it).jsonPrimitive.content }
            val now = records["$kind/$id"]?.takeIf { it["body"] != JsonNull }?.revision ?: 0
            val body = change["body"] ?: JsonNull
            if (id in refuses || now != change.getValue("baseRevision").jsonPrimitive.long && !(body == JsonNull && now == 0L)) null
            else JsonObject(put(kind, id, body) - "body")
        }
        listeners.toList().forEach { it(revision) }
        return JsonArray(taken)
    }

    override suspend fun listen(onNews: (Long?) -> Unit) {
        listeners += onNews
        try { awaitCancellation() } finally { listeners -= onNews }
    }

    private val JsonObject.revision get() = getValue("revision").jsonPrimitive.long
    private fun reach() { if (isOffline) throw CloudException("no answer", isOffline = true) }
}

internal fun session(id: String = "user-1", access: String = "a1", refresh: String = "r1") =
    """{"access_token":"$access","refresh_token":"$refresh","expires_in":3600,"user":{"id":"$id","email":"me@example.com"}}"""

class CloudTest {
    @get:Rule val folder = TemporaryFolder()

    private inner class Phone(private val scope: TestScope, private val cloud: FakeCloud, private val file: File = folder.newFolder().resolve("tokizora.json")) {
        private var sync: CloudSync? = null
        val store = CalendarStore(AppSettings(MapStorage()), SnapshotFile(file)) { sync?.edited() }
        private val account = Account(MapStorage(), { _, _, _ -> Http.Answer(200, Json.parseToJsonElement(session())) })
        val cloudSync = CloudSync(store, account, cloud, CoroutineScope(scope.backgroundScope.coroutineContext + UnconfinedTestDispatcher(scope.testScheduler))) {
            // The engine stamps edits with the real time.
            System.currentTimeMillis() + scope.testScheduler.currentTime
        }.also { sync = it }

        fun signIn(turnOn: Boolean = true) = apply {
            cloudSync.signIn("me@example.com", "secret")
            if (turnOn) cloudSync.turnOn()
            cloudSync.listen()
            scope.runCurrent()
        }

        fun again() = Phone(scope, cloud, file)
        val titles get() = store.unscheduled.map { it.title }.sorted()
    }

    private fun task(id: String, title: String) = CalendarItem(id, ItemKind.Task, title)
    private fun TestScope.pastUndo() { advanceTimeBy(6_000); runCurrent() }

    @Test
    fun anEditReachesTheOtherPhoneOnceItCanNoLongerBeUndone() = runTest {
        val cloud = FakeCloud()
        val (a, b) = Phone(this, cloud).signIn() to Phone(this, cloud).signIn()
        a.store.save(task("t1", "Buy rice"))
        advanceTimeBy(3_000)
        assertEquals(0, cloud.pushes)
        assertEquals("Sending 1 change in a moment", a.cloudSync.line(ZoneId.of("UTC"), false))
        pastUndo()
        assertEquals(listOf("Buy rice"), b.titles)
        assertEquals(SyncPhase.Idle, a.cloudSync.phase)
        assertEquals(0, a.cloudSync.waiting)
        // Its own records are not fetched back.
        val pulls = cloud.pulls
        advanceTimeBy(60_000)
        assertEquals(pulls, cloud.pulls)
    }

    @Test
    fun nothingIsSentBeforeTheSwitchIsOnOrAfterItIsOff() = runTest {
        val cloud = FakeCloud()
        val phone = Phone(this, cloud).signIn(turnOn = false)
        phone.store.save(task("t1", "Private"))
        pastUndo()
        assertEquals(0, cloud.pulls + cloud.pushes)
        phone.cloudSync.turnOn()
        pastUndo()
        assertEquals("Private", cloud.title("t1"))
        phone.cloudSync.turnOff()
        val pushes = cloud.pushes
        phone.store.save(task("t2", "Later"))
        pastUndo()
        assertEquals(pushes, cloud.pushes)
        assertEquals(listOf("Later", "Private"), phone.titles)
    }

    @Test
    fun anUndoneEditIsNeverSent() = runTest {
        val cloud = FakeCloud()
        val phone = Phone(this, cloud).signIn()
        phone.store.save(task("t1", "Oops"))
        phone.store.undo()
        pastUndo()
        assertEquals(0, cloud.pushes)
    }

    @Test
    fun editsMadeOfflineSurviveARestartAndAreSentLater() = runTest {
        val cloud = FakeCloud()
        val phone = Phone(this, cloud).signIn()
        cloud.isOffline = true
        phone.store.save(task("t1", "On the train"))
        pastUndo()
        assertEquals(SyncPhase.Offline, phone.cloudSync.phase)
        assertEquals("Offline. 1 change waiting.", phone.cloudSync.line(ZoneId.of("UTC"), false))
        phone.cloudSync.stopListening()
        val again = phone.again().signIn(turnOn = false)
        assertTrue(again.cloudSync.isOn)
        cloud.isOffline = false
        advanceTimeBy(400_000)
        assertEquals("On the train", cloud.title("t1"))
        assertEquals(SyncPhase.Idle, again.cloudSync.phase)
    }

    @Test
    fun aClashWaitsForAChoice() = runTest {
        val cloud = FakeCloud()
        val (a, b) = Phone(this, cloud).signIn() to Phone(this, cloud).signIn()
        a.store.save(task("t1", "Dinner"))
        pastUndo()
        // The same field on both, before either hears of the other.
        cloud.isOffline = true
        a.store.save(a.store.stored("t1")!!.copy(title = "Breakfast"))
        b.store.save(b.store.stored("t1")!!.copy(title = "Lunch"))
        pastUndo()
        cloud.isOffline = false
        advanceTimeBy(400_000)
        val late = listOf(a, b).single { it.store.cloud.conflicts.isNotEmpty() }
        assertEquals("1 to choose", late.cloudSync.summary)
        val conflict = late.store.cloud.conflicts.single()
        val line = conflict.lines(late.store.stored("t1"), ZoneId.of("UTC"), false).single()
        assertEquals("Title", line.label)
        assertEquals(setOf("Breakfast", "Lunch"), setOf(line.mine, line.theirs))
        late.store.resolve(conflict, CloudKeep.Mine)
        pastUndo()
        assertEquals(listOf(line.mine), a.titles)
        assertEquals(listOf(line.mine), b.titles)
        assertTrue(late.store.cloud.conflicts.isEmpty())
    }

    @Test
    fun keepingTheOtherVersionIsRememberedOverARestart() = runTest {
        val cloud = FakeCloud()
        val (a, b) = Phone(this, cloud).signIn() to Phone(this, cloud).signIn()
        a.store.save(task("t1", "Dinner"))
        pastUndo()
        cloud.isOffline = true
        a.store.save(a.store.stored("t1")!!.copy(title = "Breakfast"))
        b.store.save(b.store.stored("t1")!!.copy(title = "Lunch"))
        pastUndo()
        cloud.isOffline = false
        advanceTimeBy(400_000)
        val late = listOf(a, b).single { it.store.cloud.conflicts.isNotEmpty() }
        val theirs = late.titles
        late.store.resolve(late.store.cloud.conflicts.single(), CloudKeep.Theirs)
        assertEquals(theirs, late.again().titles)
        assertTrue(late.again().store.cloud.conflicts.isEmpty())
    }

    @Test
    fun aRefusedRecordDoesNotHoldUpTheOthersAndIsTriedEverMoreSlowly() = runTest {
        val cloud = FakeCloud().apply { refuses += "bad" }
        val phone = Phone(this, cloud).signIn()
        phone.store.save(task("bad", "Bad"))
        phone.store.save(task("good", "Good"))
        pastUndo()
        assertEquals("Good", cloud.title("good"))
        assertEquals(SyncPhase.Failed, phone.cloudSync.phase)
        val pushes = cloud.pushes
        advanceTimeBy(600_000)
        assertTrue(cloud.pushes - pushes < 30)
        cloud.refuses.clear()
        advanceTimeBy(301_000)
        assertEquals(SyncPhase.Idle, phone.cloudSync.phase)
    }

    @Test
    fun aBigCalendarComesInPages() = runTest {
        val cloud = FakeCloud()
        val first = Phone(this, cloud).signIn()
        first.store.save(task("t", "N"))
        pastUndo()
        val body = cloud.records.getValue("item/t").getValue("body").jsonObject
        repeat(1_200) { cloud.put("item", "n$it", JsonObject(body + ("id" to JsonPrimitive("n$it")))) }
        cloud.pulls = 0
        assertEquals(1_201, Phone(this, cloud).signIn().titles.size)
        assertEquals(3, cloud.pulls)
    }

    @Test
    fun signingOutCanTakeTheCalendarOffThePhoneButNeverOffTheServer() = runTest {
        val cloud = FakeCloud()
        val phone = Phone(this, cloud).signIn()
        phone.store.save(task("t1", "Dinner"))
        pastUndo()
        phone.cloudSync.signOut(clear = true)
        pastUndo()
        assertNull(phone.cloudSync.user)
        assertEquals("Off", phone.cloudSync.summary)
        assertEquals(emptyList<String>(), phone.titles)
        assertEquals(emptyList<String>(), phone.again().titles)
        assertEquals("Dinner", cloud.title("t1"))
    }

    // The account

    private class Asked(val path: String, val body: JsonElement?, val token: String?)

    private class Answers(vararg val answers: Pair<Int, String>?) : Http {
        val asked = mutableListOf<Asked>()
        override suspend fun send(path: String, body: JsonElement?, token: String?): Http.Answer {
            asked += Asked(path, body, token)
            val (status, text) = answers[asked.size - 1] ?: throw IOException("no network")
            return Http.Answer(status, Json.parseToJsonElement(text))
        }
    }

    private suspend fun refusal(body: suspend () -> Unit): CloudException {
        try { body() } catch (e: CloudException) { return e }
        fail("nothing was thrown")
        throw AssertionError()
    }

    @Test
    fun theSessionIsKeptRenewedInTimeAndEndedWhenTheServerSaysSo() = runTest {
        var now = 0L
        val storage = MapStorage()
        val http = Answers(200 to session(), 200 to "[]", 200 to session(access = "a2", refresh = "r2"), 200 to "[]", null, 400 to """{"error_code":"refresh_token_not_found"}""")
        Account(storage, http, { now }).signIn("me@example.com", "secret")
        val account = Account(storage, http, { now })
        assertEquals("me@example.com", account.user?.email)
        val server = SupabaseServer(account)
        server.pull(7)
        assertEquals("a1", http.asked[1].token)
        assertTrue("revision=gt.7" in http.asked[1].path)
        now = 3_550_000
        server.push(JsonArray(emptyList()))
        assertEquals("r1", http.asked[2].body!!.jsonObject.getValue("refresh_token").jsonPrimitive.content)
        assertEquals("a2", http.asked[3].token)
        now = 9_000_000
        assertTrue(refusal { server.pull(7) }.isOffline)
        assertNotNull(account.user)
        assertFalse(refusal { server.pull(7) }.isOffline)
        assertNull(account.user)
        assertNull(Account(storage, http).user)
    }

    @Test
    fun googleComesBackWithACodeOnlyThisPhoneCanUse() = runTest {
        val storage = MapStorage()
        val http = Answers(200 to session())
        val page = Account(storage, http).googlePage()
        assertTrue("redirect_to=com.hoshizora.tokizora.app%3A%2F%2Fauth-callback" in page)
        // The app may have been closed while the browser was open.
        val account = Account(storage, http)
        account.finish("com.hoshizora.tokizora.app://auth-callback?code=abc")
        assertEquals("user-1", account.user?.id)
        val sent = http.asked.single().body!!.jsonObject
        assertEquals("abc", sent.getValue("auth_code").jsonPrimitive.content)
        val verifier = sent.getValue("code_verifier").jsonPrimitive.content
        val challenge = Base64.getUrlEncoder().withoutPadding()
            .encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        assertTrue("code_challenge=$challenge&" in page)
        // The same link again, or one nobody asked for.
        refusal { account.finish("com.hoshizora.tokizora.app://auth-callback?code=abc") }
        assertEquals(1, http.asked.size)
    }

    @Test
    fun signingUpSaysWhatHappened() = runTest {
        val http = Answers(200 to """{"id":"u","identities":[{}]}""", 200 to """{"id":"u","identities":[]}""", 400 to """{"error_code":"weak_password"}""", 500 to "null")
        val account = Account(MapStorage(), http)
        assertFalse(account.signUp("me@example.com", "secret"))
        assertTrue("already" in refusal { account.signUp("me@example.com", "secret") }.message!!)
        assertTrue("8 characters" in refusal { account.signUp("me@example.com", "secret") }.message!!)
        assertTrue("Try again" in refusal { account.signIn("me@example.com", "secret") }.message!!)
        assertNull(account.user)
    }

    @Test
    fun changeFeedMessages() {
        assertEquals(12L, SupabaseServer.news("""{"event":"postgres_changes","payload":{"data":{"record":{"revision":12}}}}""")?.revision)
        assertNotNull(SupabaseServer.news("""{"event":"system","payload":{"status":"ok"}}"""))
        assertNull(SupabaseServer.news("""{"event":"phx_reply","payload":{"status":"ok"}}"""))
        assertNull(SupabaseServer.news("not json"))
    }

    @Test
    fun howTheSyncIsDoing() {
        assertEquals("Offline. Everything here is sent.", syncLine(SyncPhase.Offline, 0, null))
        assertEquals("Up to date · now", syncLine(SyncPhase.Idle, 0, "now"))
        assertEquals("Sync isn’t working right now. It tries again by itself. 2 changes waiting.", syncLine(SyncPhase.Failed, 2, null))
    }
}
