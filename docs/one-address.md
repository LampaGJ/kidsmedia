# One address: kidsmedia.local

Issue [#14](https://github.com/LampaGJ/kidsmedia/issues/14). The goal, in the
maintainer's words: the recently played list and each user's config should be
available between network environments on one address, for example
`kidsmedia.local`, and that must be reliable.

Two separate things make that true, and this page covers the second:

1. **The state lives on the Pi, behind one web server**, so every address
   shows the same data. See [state-api.md](state-api.md).
2. **The name `kidsmedia.local` keeps pointing at the Pi** when it moves
   between the home Wi-Fi and its own hotspot. That is mDNS, below.

## Who is using it: one profile per device

Nobody picks or creates a profile. Every device is one user, and the Pi works
out which one by itself (`GET /state/v1/whoami`, see [state-api.md](state-api.md)):

- **The MAC address is the primary identity.** The Pi is on the same Wi-Fi
  network as every client, so it sees each device's MAC address in its ARP table
  with no help from the app. nginx passes the caller's address to the state
  service, which looks the MAC up. A router in the path would hide it (the MAC
  would be the router's), so a MAC that is the gateway's, or that stands for
  more than 3 addresses, is ignored.
- **A fingerprint is the bridge between networks.** The app also sends a
  fingerprint built only from device properties (device kind, OS version,
  screen size and pixel ratio, language, time zone). It is the same on every
  address (`kidsmedia.local`, the IP, `10.42.0.1`), and the same in Safari and
  in the home-screen app, because neither storage nor cookies are involved. That
  is why it replaces the cookie idea: a cookie or `localStorage` belongs to one
  address and one browser, the fingerprint does not.
- **iOS "Private Wi-Fi Address".** An iPhone or iPad presents a different MAC on
  each Wi-Fi network (the home Wi-Fi, the KidsMedia hotspot) and may change it
  over time. The MAC alone would call that a new device on every network. The
  fingerprint is what recognises it, and the Pi then remembers the new MAC too
  (up to 6 per profile), so the next visit to that network is matched by MAC.
- **Twins.** Two devices with the same fingerprint (the same model with the
  same settings) are separated by their MACs, and get two profiles, if each is
  first seen where its MAC is visible. A twin's first visit to a *new* network
  (new MAC, same fingerprint) is attached to the first twin's profile. Fix it
  with a rename or the adopt tool in [operations.md](operations.md).

No address is stored. The address is used for one lookup at the moment of the
call and then forgotten.

## Three layers of address

| Layer | Address | Works when |
|---|---|---|
| mDNS name | `http://kidsmedia.local` | the phone or laptop does multicast DNS for `.local` (iOS, macOS, Windows 10+, most Linux) and is on the same network as the Pi |
| IP address | `http://192.168.x.x` (home) or `http://10.42.0.1` (hotspot) | always, if you know it; the hotspot address never changes |
| Hotspot DNS | `kidsmedia.local` and `kidsmedia` answered by the hotspot's own DNS | only as a backstop (see below) |

The state and the web app are the same behind all three. Only the name in the
address bar differs. A browser keeps its own copy of the data per address (that
is how `localStorage` works), which is why the Pi holds the real copy and the
app syncs with it.

## What was installed and why

- `/etc/avahi/avahi-daemon.conf`: host name pinned to `kidsmedia`, IPv4 only,
  published on `wlan0` only. IPv6 is off because the hotspot is IPv4 and every
  extra record is one more thing that can go stale after a network switch.
- `/etc/NetworkManager/dispatcher.d/90-kidsmedia-mdns`: when `wlan0` goes up or
  down, gets a new DHCP lease, or NetworkManager reports a connectivity change
  (this includes every switch between the home Wi-Fi and the hotspot), restart
  `avahi-daemon` so it announces the address `wlan0` has now. A burst of events
  causes one restart, five seconds after the last of them.
- `/usr/local/bin/mdns-watchdog`, run every minute by
  `kidsmedia-mdns-watchdog.timer`: checks that `avahi-daemon` is running and
  that it answers for `kidsmedia.local` with the current `wlan0` address, and
  restarts it if not. Status goes to `/run/kidsmedia-mdns.status`, and
  `journalctl -t kidsmedia-mdns` shows every restart. It never reboots the box.
- `/etc/NetworkManager/dnsmasq-shared.d/kidsmedia.conf`: the hotspot's DNS
  answers `kidsmedia.local` and `kidsmedia` with `10.42.0.1`.

## What the watchdog proves, and what it does not

The watchdog sends one multicast DNS question for `kidsmedia.local` out of
`wlan0` (from the Pi, to the multicast group `224.0.0.251:5353`) and requires an
A record in the answer that equals the address `ip -4 -o addr show wlan0`
reports at that moment.

**What a pass proves.** `avahi-daemon` is running, is listening on `wlan0`,
answers queries on that interface, and is holding the address `wlan0` has now.
That is exactly the fault it exists to catch: avahi still announcing the
address from the previous network after a switch.

**What it does not prove.** It is the Pi asking itself on its own interface, so
a reply from avahi is a weak test of the network. It passes even when:

- the router or the hotspot's Wi-Fi drops multicast between clients (client
  isolation, "multicast filtering", some mesh systems);
- the phone is on a different network or VLAN from the Pi;
- the phone's Wi-Fi is asleep or has its own mDNS problem.

So `status ok` means "the Pi is doing its part", not "your phone can resolve
it". If a phone cannot open `kidsmedia.local` while the status is `ok`, the
problem is between the phone and the Pi, and the IP address still works.

## The hotspot DNS backstop

The dnsmasq snippet answers `kidsmedia.local` and `kidsmedia` for any client
that asks the hotspot's DNS server. **iOS and macOS ask mDNS first for any
`.local` name and do not send it to the DNS server at all**, so on those devices
this file changes nothing. It helps a client with no working mDNS that falls
back to the DNS server it was given by DHCP (some Android versions, some
Windows setups). Treat it as a backstop, not as the mechanism.

It is read when the hotspot is brought up. `provision.sh` does not drop the
hotspot to apply it, so it takes effect at the next hotspot start (the next
fallback, or a reboot).

## When `kidsmedia.local` does not resolve

1. Try the IP address. On the hotspot it is always `http://10.42.0.1`. At home,
   find it from the router's device list, or on the Pi with
   `ip -4 -o addr show wlan0`. If the IP works, the Pi and the state are fine
   and only name resolution is down.
2. On the Pi, `cat /run/kidsmedia-mdns.status`. `state=ok` and a `ts=` within
   the last two minutes means the Pi is announcing correctly; the problem is
   the phone or the network (see "does not prove" above). Turn the phone's
   Wi-Fi off and on, or join the Wi-Fi again.
3. `state=failing` or `restarted-failing`: `journalctl -t kidsmedia-mdns -n 30`,
   then `systemctl status avahi-daemon`. A name conflict (another device on the
   network called `kidsmedia`) shows up as avahi renaming itself
   `kidsmedia-2`; remove the other device or rename it.
4. `state=idle`: `wlan0` has no IPv4 address, the Pi is not on any Wi-Fi yet.
   See `journalctl -t wifi-fallback`.

## Not tested from this repository

All of the above is installed by `provision.sh` and written without access to
the Pi. The dispatcher and the watchdog have stub-based tests that run on any
machine (`bash tests/mdns-dispatcher.test.sh`,
`bash tests/mdns-watchdog.test.sh`, `python3 -I tools/test_mdns_probe.py`);
how avahi behaves during a real hotspot switch has to be seen on the Pi.
