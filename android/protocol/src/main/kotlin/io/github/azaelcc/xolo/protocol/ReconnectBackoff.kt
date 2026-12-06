package io.github.azaelcc.xolo.protocol

import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random
import kotlin.time.ComparableTimeMark
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds

/**
 * Exponential reconnect backoff with full jitter, ported from Hermes' `reconnect-backoff.ts`.
 *
 * Full jitter matters for a fleet: after a gateway restart every client disconnected in the same
 * instant, and a bare exponential ladder would have them all redial in lockstep. Each attempt
 * instead sleeps a random time between zero and the exponential ceiling.
 */
public object ReconnectBackoff {
    public val DEFAULT_BASE: Duration = 300.milliseconds
    public val DEFAULT_CAP: Duration = 15.seconds

    /**
     * A socket that opens and dies within this window counts as a failed attempt. Resetting the
     * ladder on every such open would redial at attempt 0 forever against an accept-then-close proxy.
     */
    public val STABLE_OPEN: Duration = 5.seconds

    private const val MAX_EXPONENT = 32

    /**
     * Delay before reconnect [attempt] (0 is the first retry). With [jitter] the result lies in
     * `[0, min(cap, base * 2^attempt))`; without it, it is that ceiling.
     */
    public fun delay(
        attempt: Int,
        base: Duration = DEFAULT_BASE,
        cap: Duration = DEFAULT_CAP,
        jitter: Boolean = true,
        random: Random = Random.Default,
    ): Duration {
        val exponent = attempt.coerceIn(0, MAX_EXPONENT)
        val ceilingMs = min(cap.inWholeMilliseconds.toDouble(), base.inWholeMilliseconds * 2.0.pow(exponent))
        return (if (jitter) random.nextDouble() * ceilingMs else ceilingMs).milliseconds
    }

    /** True when a socket opened at [openedAt] stayed up long enough to reset the ladder. */
    public fun isStableOpen(openedAt: ComparableTimeMark?, now: ComparableTimeMark): Boolean =
        openedAt != null && now - openedAt >= STABLE_OPEN
}
