# Landscape heads (#22 movie page and movie player, #23 show page)

Scripts run in the iOS Simulator through `safari-dom --ios --eval-file`, in a same-origin iframe at 1180x820, 1024x768, 844x390 and 932x430
(placeholders `__ID__`, `__KIND__`, `__PATHS__` are replaced by the caller). `show-before.txt` is the show page before the v4.3 CSS,
`show-after.txt` after it (Bluey, which has an unfinished episode). Movie numbers and the portrait pixel diff are in docs/web-ui.md.
Portrait movie page, committed base vs working tree: 0 differing pixels (iPhone and iPad, Up and Star Wars Episode V; status bar rows excluded).
