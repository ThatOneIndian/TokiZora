package app.hoshizora.tokizora

import app.hoshizora.tokizora.ui.Room
import app.hoshizora.tokizora.ui.pillsShown
import org.junit.Assert.assertEquals
import org.junit.Test

class RoomTest {
    @Test
    fun onlyTheWindowDecides() {
        assertEquals(Room.Phone, Room.of(411, 891))
        assertEquals("a phone on its side", Room.Phone, Room.of(915, 412))
        assertEquals("a tablet upright", Room.Wide, Room.of(800, 1280))
        assertEquals("a small tablet on its side", Room.Wide, Room.of(960, 600))
        assertEquals("a tablet on its side", Room.Panel, Room.of(1280, 800))
        assertEquals("a tablet in split screen", Room.Phone, Room.of(420, 800))
    }

    @Test
    fun aLineForMoreIsKeptOnlyWhenNeeded() {
        fun shown(count: Int, room: Float) = pillsShown(count, room, pill = 26f, more = 20f)
        assertEquals(3, shown(count = 3, room = 80f))
        assertEquals(2, shown(count = 4, room = 80f))
        assertEquals("one at least", 1, shown(count = 4, room = 10f))
        assertEquals(0, shown(count = 0, room = 80f))
    }
}
