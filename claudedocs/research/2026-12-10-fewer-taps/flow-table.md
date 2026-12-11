# /secure flow table and page-tap count (#84, option B items 1 and 2)

Every number here comes from WebKit (Playwright) with STUBBED browser facts and a stubbed Pi: a stub is NOT a device. What only a real iPad can show is listed at the end.

## Page taps from "nothing done" to all four cards green

Driver: `taps.mjs` taps the gold card's button, plays what the outside world does (the Shortcuts app, Settings, the Pi), and repeats. Before = the page committed at 5.56.0 (`BEFORE=1`); after = this change.

| # | before (5.56.0) | after (this change) |
|---|---|---|
| 1 | Install Shortcut | Install Shortcut |
| 2 | Run Shortcut | Install Certificate |
| 3 | Install Certificate | Trust Certificate |
| 4 | Trust Certificate | Trust Certificate |
| 5 | Trust Certificate | Allow Camera |
| 6 | Allow Camera |  |
| 7 | Allow Motion |  |
| **page taps** | **7** | **5** |

Taps this lane removed: **Run Shortcut** (the page runs the Shortcut itself once when it comes back after Install Shortcut: the scripted open is the the Shortcuts app opened by a scripted run, text=ping; the Shortcuts app opened by a scripted run, text=profile; the Shortcuts app opened by a scripted run, text=settings; the Shortcuts app opened by a scripted run, text=trust) and **Allow Motion** (one tap on Camera or Motion asks both). The issue counts the two Trust Certificate taps (Settings, then the trust page) as one, so its "6 page taps" are 5 here and 4 after this lane; the Shortcut lane and the Certificate follow-up are expected to take it to 3.

## The flow table (`walk.mjs`)

| flow | step | expected | got | ok |
|---|---|---|---|---|
| A happy | 0 nothing done | Shortcut gold "Install Shortcut"; the other three locked; one gold; nothing armed | shortcut:Install Shortcut[-,gold] certificate:Install Certificate[mk-locked,dim] camera:Allow Camera[mk-locked,dim] motion:Allow Motion[mk-locked,dim] | ok |
| A happy | 1 tap Install Shortcut (page tap 1) | the file is fetched once; the card reads "Run Shortcut"; the one automatic run is armed; no scripted open yet | requests shortcut-file; shortcut:Run Shortcut[-,gold]; armed=true opens 0 | ok |
| A happy | 2 the page leaves for Shortcuts (Add Shortcut) and comes back: the Shortcut runs by itself, ONCE (no page tap) | one open of shortcuts://x-callback-url/run-shortcut with name KidsMediaSetup, text ping and the page as x-success; the card still reads "Run Shortcut" (spinner); the attempt is used up | opens 1 {"host":"x-callback-url","name":"KidsMediaSetup","input":"text","text":"ping","xs":"http://127.0.0.1:8199/secure","xe":"http://127.0.0.1:8199/secure"}; shortcut:Run Shortcut[sp,gold]; armed=false | ok |
| A happy | 3 Shortcuts ran it and phoned home; Safari is back | green "Shortcut Installed", Certificate gold; still exactly one scripted open (the return did not run it again) | shortcut:Shortcut Installed[mk-green] certificate:Install Certificate[-,gold] opens 1 | ok |
| A happy | 4 tap Install Certificate (page tap 2) | runs the Shortcut with "profile" (a scripted open from the tap); the button becomes "Trust Certificate" | opens 2 text=profile; certificate:Trust Certificate[-,gold] | ok |
| A happy | 5 tap Trust Certificate twice (page taps 3 and 4: Settings, then the trust page) | Settings opens by the Shortcut (text settings, then trust); the card waits with a spinner | texts settings,trust; spinner | ok |
| A happy | 6 the https probe passes, the page hops to https | https page, Shortcut and Certificate green; nothing asked by itself; Camera gold and live, Motion dim but live | https://kidsmedia.local/secure shortcut:Shortcut Installed[mk-green] certificate:Certificate Trusted[mk-green] camera:Allow Camera[-,gold] motion:Allow Motion[mk-locked,dim] calls 0 | ok |
| A happy | 7 tap Allow Camera (page tap 5): ONE tap asks both | motion asked first, camera second, both inside the same click; Camera and Motion both green; "All set" once; no Motion tap needed | camera:Camera Allowed[mk-green] motion:Motion Allowed[mk-green] calls motion:click,camera:click toasts ["All set. Add the app to the Home Screen"] | ok |
| B motion button | 1 arrived by the hop | nothing asked; Camera gold, Motion dim but live | camera:Allow Camera[-,gold] motion:Allow Motion[mk-locked,dim] calls 0 | ok |
| B motion button | 2 tap Allow Motion | the same combined ask: motion first, then camera, once each; both green; "All set" once | camera:Camera Allowed[mk-green] motion:Motion Allowed[mk-green] calls motion:click,camera:click toasts 1 | ok |
| C taps elsewhere | 1 tap an empty area, the header, a card title | no permission call; no card changes | calls 0; camera:Allow Camera[-,gold] motion:Allow Motion[mk-locked,dim] | ok |
| G1 camera blocked, motion allowed | tap Allow Camera; the child allows motion and refuses the camera | Motion green "Motion Allowed"; Camera red "Camera Blocked"; one toast naming Settings, Safari, Camera; both asked once, motion first | camera:Camera Blocked[mk-red] motion:Motion Allowed[mk-green] ["Camera is blocked: Settings, Safari, Camera"] calls motion:click,camera:click | ok |
| G2 motion blocked, camera allowed | tap Allow Motion; the child refuses motion and allows the camera | Camera green "Camera Allowed"; Motion red "Motion Blocked"; one toast naming Settings, Safari, Motion & Orientation; no "All set" | camera:Camera Allowed[mk-green] motion:Motion Blocked[mk-red] ["Motion is blocked: Settings, Safari, Motion & Orientation"] | ok |
| G3 no camera | a device with no camera: tap Allow Motion | Camera stays red "No Camera" (not asked); Motion green; only the motion call | camera:No Camera[mk-red] motion:Motion Allowed[mk-green] calls motion:click | ok |
| G4 no motion sensor | a device with no motion sensor: tap Allow Camera | Motion stays red "No Motion" (not asked); Camera green; only the camera call | camera:Camera Allowed[mk-green] motion:No Motion[mk-red] calls camera:click | ok |
| G5 the camera refused at once | an iOS that wants a tap of its own for the camera: tap Allow Camera, then tap it again | first tap: motion green, Camera still "Allow Camera" and live (a refusal at once is a missed tap, not a denial); second tap asks the camera only (motion is finished) and Camera goes green | camera:Allow Camera[-,gold] motion:Motion Allowed[mk-green] then camera:Camera Allowed[mk-green] motion:Motion Allowed[mk-green] calls motion:click,camera:click,camera:click | ok |
| H1 no answer | 1 install, return: the run goes out, Safari (or nothing) answers nothing | one scripted open; card "Run Shortcut" with the spinner; its button is live | opens 1 shortcut:Run Shortcut[sp,gold] live=true | ok |
| H1 no answer | 2 two more trips away and back, still no answer | no second automatic run (still one open) | opens 1 | ok |
| H1 no answer | 3 the Run Shortcut button as the fallback (Safari blocked the scripted open, or it was cancelled) | the button works as it always did: a second open from the tap, text ping, a ping on record | opens 2 ping pend=true | ok |
| H1 no answer | 4 nothing ran on the Pi after the manual run either (the Shortcut is not installed) | the card drops to "Install Shortcut"; never another automatic run | shortcut:Install Shortcut[-,gold] opens 2 | ok |
| H1 no answer | 5 a failure never repeats it: another return after the card dropped | no open (still 2) | opens 2 | ok |
| H1 no answer | 6 a NEW Install Shortcut tap is a new attempt | its return runs the Shortcut once more (3 opens) | opens 3 | ok |
| H2 fresh answer | a page that already has a fresh answer, armed, then a return | green "Shortcut Installed"; no scripted open | shortcut:Shortcut Installed[mk-green] opens 0 | ok |
| H3 never downloaded | two returns with no Install Shortcut tap | no scripted open; the card still reads "Install Shortcut" | opens 0 shortcut:Install Shortcut[-,gold] | ok |
| H4 too late | the Install Shortcut tap was 11 minutes ago | no scripted open; the card reads "Run Shortcut" and its button works | opens 0 shortcut:Run Shortcut[-,gold] | ok |
| H5 a page loaded after the tap | Safari reloaded the page on the way back (a fresh load 20 s after the Install Shortcut tap) | it runs the Shortcut once by itself | opens 1 shortcut:Run Shortcut[sp,gold] | ok |
| H6 a ping already out | a manual ping is already waiting when the page loads armed | no automatic open on top of it | opens 0 | ok |
| H7 the callback page | the auto run went out; Shortcuts answers "pong" and Safari loads /secure?result=pong | green "Shortcut Installed"; the answer does not run it again (no open on the new page) | shortcut:Shortcut Installed[mk-green] opens on this page 0 | ok |

28 of 28 steps ok.

## What only a real iPad can show

- Whether Safari allows the scripted `shortcuts://` open that no tap made (it may block it, ask "Open in Shortcuts?", or open at once). The harness cannot tell: a stub page stays put whichever it is. If it is blocked, the card still reads "Run Shortcut" (with its spinner) and the button works as before (flow H1).
- Whether one tap really shows both system prompts in turn (motion, then camera), or iOS refuses the second call made in the same gesture (flow G5 shows the fallback: the camera card stays live and a second tap asks only the camera).
- Whether a granted motion survives a blocked camera on a real device (flows G1 and G2 show the page keeps each card's own answer).
