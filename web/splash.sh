#!/usr/bin/env bash
# The phone start screens (web/public/splash): Skepr's mark in the middle of a plain background, one picture per screen
# size, light and dark. The drawing is assets/brand/web/start-*.svg (docs/brand.md). Needs rsvg-convert (librsvg).
#   web/splash.sh        makes them all again; a new size also needs its two lines in web/index.html
set -euo pipefail
cd "$(dirname "$0")/public/splash"
master=../../../assets/brand/web
for size in 375x667@2 375x812@3 390x844@3 393x852@3 402x874@3 414x896@2 414x896@3 428x926@3 430x932@3 440x956@3; do
  points=${size%@*} times=${size#*@}
  w=${points%x*} h=${points#*x}
  for look in light dark; do
    # the mark's box is 94 on a 390 wide screen, at most 144
    svg=$(awk -v w="$w" -v h="$h" '{
      box = 94 * w / 390; if (box > 144) box = 144
      sub(/width="390" height="844" viewBox="0 0 390 844"/, "width=\"" w "\" height=\"" h "\" viewBox=\"0 0 " w " " h "\"")
      sub(/width="390" height="844" rx="0"/, "width=\"" w "\" height=\"" h "\"")
      sub(/translate\(148 375\) scale\(0\.97916[0-9]*\)/, "translate(" (w - box) / 2 " " (h - box) / 2 ") scale(" box / 96 ")")
      print }' "$master/start-$look.svg")
    rsvg-convert --zoom "$times" -o "$size-$look.png" <<<"$svg"
  done
done
