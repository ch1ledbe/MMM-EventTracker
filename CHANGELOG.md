# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.0.1] - 2026-11-28

### Fixed

- Crash on startup under MagicMirror ("Cannot read properties of undefined (reading 'apiToken')")
- Times of later events were missing when the website rate-limited requests (HTTP 429); requests are now retried after the time the server asks for

### Added

- Web interface tabs can be opened directly (`/eventtracker#alert`)
- Screenshots in the README

## [1.0.0] - 2026-11-28

### Added

- Events from GOViS municipality event lists (e.g. Entsorgungskalender Lohn-Ammannsegg) incl. times and descriptions from the detail pages
- iCalendar (.ics) sources
- Own events, event types with keywords, icon, color, display name and alert setting
- Alert before the next event: banner, popup (alert module), sound, repetition, acknowledge
- Web configuration at /eventtracker
- Translations: German, English, French, Italian
