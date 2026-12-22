#!/usr/bin/env bash
# Downloads dependencies (Maven Central), compiles, runs tests and builds a runnable fat jar.
set -euo pipefail
cd "$(dirname "$0")"
M=https://repo1.maven.org/maven2
LIBS=(org/apache/pdfbox/pdfbox/3.0.3/pdfbox-3.0.3.jar
      org/apache/pdfbox/pdfbox-io/3.0.3/pdfbox-io-3.0.3.jar
      org/apache/pdfbox/fontbox/3.0.3/fontbox-3.0.3.jar
      commons-logging/commons-logging/1.3.0/commons-logging-1.3.0.jar
      com/formdev/flatlaf/3.5.1/flatlaf-3.5.1.jar)
mkdir -p lib
for l in "${LIBS[@]}"; do [ -f "lib/$(basename "$l")" ] || curl -fsSL -o "lib/$(basename "$l")" "$M/$l"; done
CP="lib/*"
rm -rf build && mkdir -p build/classes build/test build/fat
javac -cp "$CP" -d build/classes src/main/java/pdftool/*.java
javac -cp "$CP:build/classes" -d build/test src/test/java/pdftool/*.java
java -cp "$CP:build/classes:build/test" pdftool.PdfToolsTest
for j in lib/*.jar; do (cd build/fat && jar xf "../../$j"); done
rm -rf build/fat/META-INF/*.SF build/fat/META-INF/*.RSA build/fat/META-INF/*.DSA build/fat/META-INF/versions/*/module-info.class build/fat/module-info.class
cp -r build/classes/* build/fat/
printf 'Main-Class: pdftool.App\nMulti-Release: true\n' > build/manifest.txt
jar cfm pdf-merger-splitter.jar build/manifest.txt -C build/fat .
echo "Built pdf-merger-splitter.jar  (run: java -jar pdf-merger-splitter.jar)"
