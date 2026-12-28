# Feel prototype for #193 (throwaway, never merged)

Direction: **Direct**. Things follow the finger, move from where they were, and finish in under
300 ms. No bounce (critically damped at most), nothing decorative. Interrupting reverses from where
things are. Reduce motion: no travel, at most a 100 ms fade, loops stop. Look: design 0003 tokens,
the stepped fret is the only "busy" sign. Learn from Hermes Mobile's behaviour, never its artwork,
globe, wording or branding.

`variants.ts` is the shared switch. `today` always means the unchanged behaviour of `main`.

| Switch | Version | What it does |
|---|---|---|
| nav | slide | The session slides in full width, opaque, ~250 ms. The list moves back about 25% and dims. Back tracks the finger 1:1 and can be cancelled |
| nav | shift | The session comes in opaque from about 20% to the right, ~200 ms. Same finger tracking and cancel |
| steps | fold | Bar above the composer while working (fret, what it does now, timer), nothing else shown. Tapping the running bar opens a drawer of live steps upward. At the end the bar collapses (an open drawer closes into the line) and one quiet line ("3 steps · 13 s") sits above the reply; tapping it unfolds the steps in place, animated |
| steps | sheet | Same bar and line. Tapping either opens a sheet with the steps, live while running; the conversation never changes height |
| steps | settle | Same as fold, but at the end the bar itself moves into the transcript and becomes the line |
| send | fly | The typed text moves from the composer into its bubble, ~250 ms; reply words fade in ~150 ms and the list glides |
| send | rise | The bubble rises a short way from the composer edge, ~200 ms; the reply appears line by line with a soft edge and the list glides |

In every version but `today`: the composer and the transcript stay attached to the keyboard's edge
frame by frame, and opening a session never shows a blank body.
