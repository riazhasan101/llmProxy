# RizoticLLM Android app

A small app that opens https://llm.rizotic.com/chat full screen using the phone's
browser engine (Trusted Web Activity). Site changes show up without a new APK.

Build (needs JDK 17+, Gradle 8.13+ and the Android SDK with platform 35):

    gradle -PsigningDir=/path/to/folder :app:assembleRelease

`signingDir` holds `rizoticllm.jks` and `signing.properties`. Keep them private and
backed up: updates must be signed with the same key. Raise `versionCode` for each release.

The key's SHA-256 fingerprint is in `client/public/.well-known/assetlinks.json`. If the
site doesn't serve that file, the app still opens but shows an address bar.
