# Piezo buzzer — optional

**Status: draft.** Optional part. The box works without it; the
[LED indicator](led-status.md) carries all passive state on its own.

## What it is for

Exactly one thing: **confirming the shutdown button registered.**

Press the button today and nothing happens for about ten seconds, until the Pi
goes quiet. A press that did nothing — bad solder joint, wrong pad, broken switch
— looks identical to a press that worked. A beep collapses that ambiguity to
instant.

A second sound at halt pairs with the LED's solid white as "safe to pull power".

## The rule: sound only for actions you take

**This box lives near a nursery and a children's bedroom.**

The buzzer never announces passive state. Not a dropped drive, not a lost
network, not a failed mount. A status beep firing at 2am is how the whole device
ends up unplugged for good, and then none of the hardening matters.

The LED carries state. The buzzer confirms that *you* just did something. Two
sounds, both immediately after a button press:

- **One short beep** — the press registered, shutdown has begun.
- **Two short beeps** — halt complete, safe to disconnect power.

## First: work out which type you have

This determines the entire circuit, and the part number is not always a reliable
guide.

- **Passive transducer** — no oscillator. It needs a square wave, and the
  frequency you feed it is the pitch. In PUI Audio's scheme the `AT-` prefix
  (e.g. AT-3040) means transducer, so passive.
- **Active indicator** — contains its own oscillator. Apply DC and it sounds at
  one fixed pitch. PUI's `AI-` prefix.

**The ten-second bench test.** Touch it briefly across a 3 V source — a coin cell
is ideal:

- A continuous tone means **active**.
- A single faint click, then silence, means **passive**. The click is the
  diaphragm moving once for the DC step, which is all a passive element does
  without an alternating drive.

Two other signals: three pins usually means onboard drive electronics, so active;
and a voltage *range* printed on the body ("3–20 V") means active, since a
passive transducer has no supply to specify.

## Wiring

Use **`GPIO18` (pin 12)** for the signal and **`GND` (pin 14)** for the return.
They are adjacent in the even-numbered row, and `GPIO18` is `PWM0`, which matters
for the passive case.

Take ground from pin 14 rather than sharing pin 6 with the shutdown button, for
the same reason the LED strip gets its own return: a switching load sharing a
ground with a high-impedance switch input causes phantom presses, and a phantom
press on `GPIO3` shuts the machine down.

Nothing here collides with the LED strip, which is on SPI.

### If passive

```
   GPIO18 (pin 12) ────[ 100R ]────┬──── piezo (+)
                                   │
   GND    (pin 14) ────────────────┴──── piezo (-)
```

Drive it with a square wave at its **resonant frequency**, typically 2–4 kHz.
This is not a detail you can skip — output falls off sharply either side of
resonance, and a piezo driven at the wrong frequency sounds broken rather than
quiet. The datasheet names it; without one, sweep 1–5 kHz and listen for the
obvious peak.

The 100 Ω resistor limits the inrush into what is essentially a capacitor.
Current draw is a few mA either way.

### If active

```
   GPIO18 (pin 12) ────[ 100R ]────┬──── buzzer (+)
                                   │
   GND    (pin 14) ────────────────┴──── buzzer (-)
```

Same wiring, simpler software: set the pin high to sound, low to stop. No PWM.

Check the rated current first. A Pi GPIO sources **16 mA maximum**, and above
about 8 mA you want a small transistor rather than driving it directly.

### If it is too quiet

Driving from 3.3 V gives a modest beep — fine in a quiet room, not across one.
Two ways up, in order of effort:

1. **Switch 5 V with a transistor** (2N3904 or BS170, 1 kΩ base resistor from the
   GPIO). More swing, more volume, one component.
2. **Antiphase drive** from two PWM channels 180° out of phase, doubling the
   voltage across the element with no extra parts. `PWM0` is `GPIO18` (pin 12)
   and `PWM1` is `GPIO13` (pin 33) or `GPIO19` (pin 35). Fiddlier in software and
   the pins are not adjacent.

Start direct. Add the transistor only if it is genuinely too quiet in place.

## Implementation

The `gpio-shutdown` overlay already emits `KEY_POWER` on an input device — on
this board, `soc:shutdown_button@3` at `/dev/input/event0`. A small listener
watches for that event and beeps.

That is the important design point: **the safety-critical shutdown path is not
modified.** The overlay keeps doing exactly what it does today, and the buzzer is
a passive observer of the same event. If the listener crashes, the Pi still shuts
down correctly; you just lose the beep.

The halt beep runs from the same unit that writes the LED's final white frame,
with `DefaultDependencies=no` and `Before=shutdown.target`, so it fires after the
normal services are gone but before the CPU stops.

## Bill of materials

- One piezo — passive transducer or active indicator, either works
- One 100 Ω resistor
- Optionally a 2N3904 or BS170 and a 1 kΩ resistor, if it needs to be louder
- Two wires to pins 12 and 14

## Open decisions

1. Passive or active — settle it with the bench test above.
2. Resonant frequency, if passive.
3. Whether to fit it at all. The LED alone covers every passive state; this only
   adds press confirmation.
