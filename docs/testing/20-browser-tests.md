# Browser Tests

Playwright runs one worker against its own Vite server. Use [Running Browser Tests](../guides/30-running-browser-tests.md) to install Chromium and run the suite.

- Input — The shipped demo, the committed QA project, bundled Ogg files, and two isolated Chromium profiles.
- Steps — Load the demo, import the QA project, edit notes and mixer toggles, release piano keys inside and outside the keyboard, decode samples, force decode failures and exchange collaboration edits.
- Result — Record is enabled, note undo restores the fixture values, mixer audition flags stay local, each piano preview stops once, each bundled sample decodes, and one warning can be dismissed.

The suite replaces health, session, room REST and signaling responses. Both peers use native WebRTC without external ICE servers. Chromium hides local addresses behind mDNS names, and with those a connection between two pages of one machine sometimes never finished: the host got no answer it accepted to its connectivity checks, although the guest received and answered every one. On CI this failed 20 of 1200 runs of the peer retry test, on first joins as well as rejoins, and dropping the separately sent candidates did not stop it (3 of 480). The signaling fixture therefore grants the microphone permission, which makes Chromium offer real addresses (0 of 480 runs of the same test with the permission). A spec that grants other permissions to the same origin lists the microphone too, because a new grant replaces the old one. Join checks still wait up to 30 seconds, which covers one retry of the app after 15 seconds. Chromium decodes the actual served assets. The negative codec test replaces the decoder only in its own page.

Editor, track and mixer checks use data attributes and accessible controls so changes to CSS class names leave the locators usable.

[Browser workflow test cases](test-cases/browser/10-sequencer-workflows.md)

`e2e/project-todo.spec.ts` covers the Inspector Todo tab, its file and recovery round trips and a two peer room. [Project Todo test cases](test-cases/app/80-project-todo.md)

`e2e/light-theme.spec.ts` checks text and icon contrast on the light theme screens and that the chosen theme survives a reload. [Color theme test cases](test-cases/app/60-color-theme.md)
