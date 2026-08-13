# Hardware

## Bill of materials

- **Raspberry Pi Zero W** (or any Pi; see the caveats in [design.md](design.md))
- **microSD card**, 8 GB or larger. Written once at install, read-only after.
- **USB drive** for the library. Any size; the reference layout assumes about
  1 TB and is easily adjusted in `provision.sh`.
- **Momentary, normally-open switch.** A 16 mm panel-mount anti-vandal switch is
  around four dollars and survives abuse. A 12 mm panel button or a bare 6 mm
  tactile switch works identically.
- **100 nF ceramic capacitor.** Not optional — see below.
- **Stranded wire, 26–28 AWG**, under a metre.
- **USB power.** A battery bank makes the box portable.

## The switch must be momentary and normally-open

Both properties matter, and getting either wrong produces a machine that behaves
badly rather than one that obviously does not work.

- **Latching instead of momentary:** the switch holds the pin low, so the Pi
  shuts down, boots, and shuts down again immediately.
- **Normally-closed instead of normally-open:** the line is held low
  permanently, so the Pi never stays running at all.

## Wiring

Connect the switch between **`GPIO3` (header pin 5)** and **`GND` (header pin 6)**.
They sit directly across from each other, so a two-pin jumper cannot be
off-by-one in a way that matters.

```
 Raspberry Pi 40-pin header, pins 1-10
 (pin 1 is the SQUARE pad; every other pad is round)

        3V3  ▣ 1  ○ 2   5V
      GPIO2  ○ 3  ○ 4   5V
      GPIO3  ○ 5  ○ 6   GND     <-- the button goes here
      GPIO4  ○ 7  ○ 8   GPIO14
        GND  ○ 9  ○ 10  GPIO15
```

Switch and capacitor go **in parallel** across those two pins:

```
   pin 5  (GPIO3) ─────┬──────────────┬─────
                       │              │
                    ┌──┴──┐      ┌────┴────┐
                    │100nF│      │  SWITCH │   momentary,
                    │ cap │      │   o  o  │   normally-open
                    └──┬──┘      └────┬────┘
                       │              │
   pin 6  (GND)   ─────┴──────────────┴─────
```

No resistor is needed. `GPIO3` carries a 1.8 kΩ pull-up on the board, and the
overlay enables the internal pull-up as well.

`GPIO3` is chosen over other pins because on most Pi models it also **wakes the
board from halt**, making one button both "shut down" and "turn on". Verify this
on your own board rather than assuming it.

### The capacitor is required

Solder a **100 nF ceramic capacitor across the switch terminals.**

`GPIO3` is held high by only a 1.8 kΩ pull-up. That is a high-impedance node, and
the wire to the button is an antenna. Without filtering, induced noise can pull
the line low enough to register a press — which shuts down the one machine whose
entire purpose is not shutting down unexpectedly.

Also keep the run **under a metre and twist the pair.** Between the twist and the
capacitor, spurious triggers stop being a concern.

Software debounce defaults to 100 ms and needs no adjustment.

## Soldering to a headerless Zero W

A plain Zero W ships with no header. You can fit a solderless hammer header, but
if you are mounting the button in an enclosure anyway, two wires soldered
directly to the pads are neater and lower-profile.

**Identify the pads.** Pin 1 is the square pad; the rest are round. Pins 5 and 6
are the third pair along, with odd numbers in one row and even in the other.
Confirm before committing solder: **pin 6 is ground and reads continuity to the
HDMI shell and the USB connector shells.** That check beats counting pads twice.

**Pin 6 sinks heat.** It ties into the board's ground pour, so a small iron at
300 °C will heat the whole plane without the joint ever flowing — and holding it
there longer is how pads lift. Use a chisel tip at 350–370 °C and get in and out
in two to three seconds. Pin 5 is an ordinary signal pad and behaves normally.

**Strain relief.** Once continuity is confirmed, put a dab of hot glue over both
joints. A wire that tears loose takes the pad with it.

## Verifying the button

After provisioning and a reboot:

```bash
# the pin should be claimed, input, high, active low
sudo cat /sys/kernel/debug/gpio | grep -i shutdown
# expect: gpio-3  (GPIO3  |shutdown  ) in  hi  IRQ ACTIVE LOW

# an input device should exist for it
cat /sys/class/input/*/name
# expect a line like: soc:shutdown_button@3
```

Then press it. The Pi should halt cleanly, which you can confirm on the next boot
by an absence of unclean-shutdown complaints:

```bash
sudo dmesg | grep -iE "recovery|not properly unmounted"
```

Press again to test wake-from-halt. If nothing happens, your board does not
support it and you power-cycle instead — the shutdown half still works.

## Power

Any USB source. A battery bank makes the box portable and, in testing, carried
the Pi plus a bus-powered SSD through sustained I/O without a single undervoltage
event.

Check for brownouts at any time:

```bash
vcgencmd get_throttled
# 0x0 means no undervoltage has occurred since boot
```

That flag is sticky since boot, so a `0x0` after a long uptime is a genuine clean
bill rather than a snapshot.

Note that some battery banks power off when current draw drops below a threshold.
A Pi Zero W plus an idle SSD may or may not stay above it; if the box dies when
idle, that is the bank, not the Pi.
