#!/bin/sh
# Every shipped shell script parses: under bash (macOS's 3.2 is what people run; #908), and one whose first line says
# sh also under sh (dash on Linux). test_repo's test_each_parses checks the shipped ones too.
cd "$(dirname "$0")/../.." || exit 1
for f in install.sh bin/herdr-browser guard/herdr-app test/tools/pre-push test/tools/ci_install.sh test/tools/ci_shell.sh $(find mods -name '*.sh'); do
  bash -n "$f" || { echo "doesn't parse under bash: $f"; exit 1; }
  case "$(head -1 "$f")" in *bash*) ;; *) sh -n "$f" || { echo "doesn't parse under sh: $f"; exit 1; } ;; esac
done
