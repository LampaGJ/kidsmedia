# LED status indicator — design

**Status: draft.** Not implemented. Decisions marked **OPEN** need answering first.

## Why

The box has no screen. Every question about it — which wifi mode, is the library
writable, did the drive mount — currently requires an SSH session, which requires
the network to be working. That is circular precisely when something is wrong.

A few addressable pixels wired directly to the Pi answer those questions from
across the room, and keep working when the network does not.

The highest-value state is **library writable**. The `media-rw` window is the only
period in which a power cut can corrupt the library, and today it is invisible.

## Hardware

Three WS2812B pixels on the header, no separate supply:

- **Pin 2 (5 V)** → strip `V+`
- **Pin 20 (GND)** → strip `GND`
- **Pin 19 (GPIO10 / SPI MOSI)** → strip `DIN`

### Ground return

Take ground from **pin 20 or 14**, physically near the data pin — *not* from pin 6,
which the shutdown button uses. A switching current source sharing a ground return
with a high-impedance switch input is how phantom presses happen, and a phantom
press on `GPIO3` shuts the machine down.

### The sacrificial pixel needs a diode

Pixel 0 is a level shifter and is never lit. The common "just use the first pixel
as a buffer" advice does not work on its own: that pixel has the same ~3.5 V input
threshold (0.7 × VDD) as every other, so 3.3 V data is equally marginal.

Put a **1N4148 or 1N4001 in series with pixel 0's `V+` only.** The ~0.7 V drop puts
it at about 4.3 V, lowering its input threshold to roughly 3.0 V so the Pi's 3.3 V
data is solidly valid. Its output still swings to ~4.3 V, comfortably above the
3.5 V threshold of the pixels downstream, which run at the full 5 V.

If you would rather not rely on that, a 74AHCT125 is the textbook fix.

### Power

Header 5 V is unregulated and unfused — it is the Pi's own input rail, shared with
the SoC and a bus-powered SSD that has already failed to enumerate once with
`error -71`.

Cap brightness in software at **20–30%**. Three pixels at 30% is roughly 25 mA and
disappears into the budget. The same three at full white would be about 180 mA,
drawn hardest at boot, which is exactly when the drive is trying to enumerate.

### SPI timing

SPI-driven WS2812 timing depends on a stable `core_freq`. Pin it in `config.txt`
or expect intermittent colour corruption that looks like a wiring fault.

## State model

**Pixel 0** — sacrificial level shifter. Always off.

**Pixel 1 — storage**

- **Green** — library mounted read-only, state partition present. Normal.
- **Yellow** — library is writable. A `media-rw` window is open, and this is the
  only time a power cut can corrupt it.
- **Red** — library or state partition missing.

**Pixel 2 — network**

- **Blue** — joined the home network.
- **Purple** — self-serving; running its own hotspot.
- **Dim red** — neither. The radio is wedged or no network could be reached.
  `wifi-fallback.sh` explicitly handles this by bouncing `nmcli radio`, so it is a
  reachable state, not a theoretical one. Dim rather than full red so it reads
  differently from pixel 1's storage fault at a glance.

**Shutdown** — both pixels blink white, alternating with their current colours, for
the duration of the shutdown sequence.

**Halted** — solid white on both pixels.

That last state is free. WS2812s hold their last colour while powered, so once the
CPU halts the strip freezes on whatever was written last. Writing solid white as
the final act before halt turns that into **"safe to pull power"** — the signal this
project has otherwise lacked entirely. It persists until the battery is
disconnected, drawing roughly 25 mA, which a 20 Ah bank sustains for days.

## Implementation sketch

A polling daemon, 2-second interval, reading exactly what `verify/check-all.sh`
reads so the light and the checks can never disagree:

- `mountpoint -q /srv/media` and `/srv/state`
- `findmnt -no VFS-OPTIONS /srv/media` for `ro` versus `rw`
- `nmcli -t -f NAME connection show --active` against `HOME_CON` / `HOTSPOT_CON`
  from `/etc/kidsmedia/wifi.conf`

`media-rw` and `media-ro` signal the daemon directly (`SIGUSR1`) so the yellow
state appears instantly rather than up to two seconds late. Polling covers
everything else.

Shutdown blinking is a unit with `DefaultDependencies=no` and `Before=shutdown.target`,
so it runs after the normal services are gone but before halt.

## Dependencies must be installed before the overlay

This is the one ordering trap. Once the root is read-only, `apt` cannot install
anything persistently. The LED library has to be baked in during provisioning,
before `--with-overlay`.

**OPEN:** which library. Preference is a maintained package over hand-rolled SPI
bit-banging. `adafruit-circuitpython-neopixel-spi` needs no root and suits the SPI
path; `rpi_ws281x` is the more widely used option but its default PWM method needs
root and conflicts with onboard audio. Debian trixie is externally-managed
(PEP 668), so either needs a venv or a distribution package — check what Raspberry
Pi OS ships before committing.

## Piezo buzzer (optional)

The Zero W has **no analog audio**. Its only ALSA device is `vc4hdmi`, so sound
goes to a TV over mini-HDMI or nowhere. `snd_bcm2835` loads but exposes no card
because there is no jack to drive.

None of that matters for a piezo, which needs a square wave rather than audio.
One GPIO, clear of the LED's SPI pins.

- **Active buzzer** — built-in oscillator, GPIO high means beep. Sufficient.
- **Passive piezo** — you supply the waveform, so pitch is controllable.

Check the buzzer's current draw. A GPIO sources 16 mA maximum; anything above
about 8 mA wants a small transistor (2N3904, BS170) and a series resistor.

### Sound is for events you initiate, never for status

**This box lives near a nursery and a children's bedroom.** A status beep firing
at 2am because the drive dropped is how the whole device ends up unplugged for
good. The LED carries passive state; the buzzer only ever confirms an action you
just took.

Two sounds total:

- **One short beep** the moment the shutdown button is pressed. Today a press
  gives no feedback for about ten seconds, so a registered press is
  indistinguishable from a bad solder joint.
- **Two short beeps** as the last act before halt, pairing with the solid-white
  LED as "safe to pull power".

The `gpio-shutdown` overlay already emits `KEY_POWER` on `/dev/input/event0`. A
listener watches for that and beeps, so the safety-critical shutdown path itself
stays untouched.

## Open decisions

1. Which LED library, and how it is installed given PEP 668.
2. Whether the strip is worth a fourth pixel for a future state (minidlna
   scanning, overlay on/off). Pixels are cheap; the wiring is identical.
3. Whether to fit the buzzer at all, given the nursery. The LED alone covers
   every passive state; the buzzer only adds press confirmation.

## Not doing

- **Driving the strip over the network** via a WLED controller. An indicator that
  reports network state must not depend on the network to do it, and a strip on the
  home wifi goes unreachable the moment the Pi switches to its own hotspot.
- **Animations beyond the shutdown blink.** This is a status light, not a display.
