# Show page opens at the top (#24)

`show-top-check.js` (iOS Simulator, `safari-dom --ios --eval-file`, `__SIZES__` replaced by `[[393,852],[1180,820]]`): scroll the home page 300 px,
tap the first TV tile of the recents strip, wait 1.8 s, then read the show page.

Result (iPhone portrait 393x852 and iPad landscape 1180x820 viewports): hash `#/show/s-bluey`, `window.scrollY` 0, the big PLAY at y 178-329 (393x852) and 201-289 (1180x820),
inside the first screen; the poster at y 108, the season pills inside the first screen, 0 `.ep.flash` elements.
