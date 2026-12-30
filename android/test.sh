#!/bin/bash
# Runs the app's own code in Robolectric (an Android simulator for tests) against a local server.
# Needs JDK 8, and the jars of org.robolectric:robolectric:3.8, android-all:8.1.0-robolectric-4611349 and junit in $ROBO/lib.
set -euo pipefail
cd "$(dirname "$0")"
ROBO=${ROBO:-$HOME/robo}; J=/usr/lib/jvm/java-8-openjdk-amd64
export STASH_DIR=$(cd ..; pwd) STASH_KEY=test-key-test-key-123 STASH_URL=http://127.0.0.1:8791
T=$(mktemp -d); mkdir "$T/out"
APP_TOKEN=$STASH_KEY PORT=8791 DB_FILE=$T/s.db node --no-warnings ../server/node.mjs & SRV=$!; trap 'kill $SRV; rm -rf "$T"' EXIT
CP="$(ls -d $ROBO/lib/*.jar | tr '\n' ':')"
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath $J/jre/lib/rt.jar -cp "${ROBO_COMPILE:-$ROBO/compile.jar}:$CP" -d "$T/out" src/app/stash/reader/*.java test/StashTest.java
mkdir -p "$T/off"; ln -s $ROBO/lib/android-all-*.jar "$T/off/"; ls $ROBO/off/*.jar >/dev/null 2>&1 && ln -s $ROBO/off/*.jar "$T/off/"
JAVA_TOOL_OPTIONS= $J/bin/java -Drobolectric.offline=true -Drobolectric.dependency.dir="$T/off" -cp "$T/out:$CP" org.junit.runner.JUnitCore app.stash.reader.StashTest
