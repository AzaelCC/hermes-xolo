package io.github.azaelcc.xolo.protocol

import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TestTimeSource

class ReconnectBackoffTest {

    @Test
    fun `the ceiling doubles from the base up to the cap`() {
        val ladder = (0..8).map { ReconnectBackoff.delay(it, jitter = false) }
        assertEquals(
            listOf(300, 600, 1200, 2400, 4800, 9600, 15000, 15000, 15000).map { it.milliseconds },
            ladder,
        )
    }

    @Test
    fun `jitter stays between zero and the ceiling`() {
        val random = Random(7)
        repeat(1_000) { attempt ->
            val delay = ReconnectBackoff.delay(attempt % 10, random = random)
            assertTrue(delay >= 0.milliseconds && delay < ReconnectBackoff.delay(attempt % 10, jitter = false))
        }
    }

    @Test
    fun `huge or negative attempts stay finite`() {
        assertEquals(15.seconds, ReconnectBackoff.delay(Int.MAX_VALUE, jitter = false))
        assertEquals(300.milliseconds, ReconnectBackoff.delay(-3, jitter = false))
    }

    @Test
    fun `only a socket that stayed up resets the ladder`() {
        val clock = TestTimeSource()
        val opened = clock.markNow()
        clock += 4.seconds
        assertFalse(ReconnectBackoff.isStableOpen(opened, clock.markNow()))
        clock += 1.seconds
        assertTrue(ReconnectBackoff.isStableOpen(opened, clock.markNow()))
        assertFalse(ReconnectBackoff.isStableOpen(null, clock.markNow()))
    }
}
