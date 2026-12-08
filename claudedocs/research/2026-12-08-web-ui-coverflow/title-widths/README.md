# Detail title widths (#27)

`measure-title.js` (iOS Simulator, `safari-dom --ios --eval-file`; `__ROUTE__` and `__SEL__` are replaced: `#/movie/<id>` with `#movie h1`, `#/show/<id>` with `#show h1`,
`#/play/<encoded path>?autoplay=0` with `.pinfo h1` (movie player) or `.ptitle b` (episode player)) loads the route in an iframe at 393x852, 834x1194, 1180x820 and 844x390
and reports the title's container width, the widest line, the line count and the font size (lines found from the Range client rects, clustered by height).
The before and after numbers are tabulated in docs/web-ui.md, section "Detail titles use the width they have".
