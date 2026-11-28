# MMM-EventTracker

A [MagicMirror²](https://magicmirror.builders/) module that shows upcoming events from a municipality website – for example the waste collection calendar ("Entsorgungskalender") of [Lohn-Ammannsegg](https://www.lohn-ammannsegg.ch/verwaltung/entsorgung/entsorgungskalender.html/114) – and **alerts you before the next event** ("Tomorrow: Kehrichtabfuhr from 07:00"). Everything is configured through a **web interface** (e.g. from your phone), without touching `config.js`.

**Languages:** German, English, French, Italian (mirror and web interface).

| On the mirror | Alert the evening before |
| --- | --- |
| ![Upcoming collections on the mirror](images/screenshot.png) | ![Alert banner for tomorrow's collection](images/alert.png) |

![Web interface – events](images/web-config.png)

## Features

- Reads events automatically from
  - event lists of **GOViS** municipality websites (used by many Swiss municipalities), including start/end time and description from the detail pages
  - **iCalendar** (`.ics`) feeds
- Keeps the dates it has seen: the website only lists the next few collections, the module remembers them until they are past and removes dates that disappear from the list (cancelled/moved)
- Add your own events in addition (e.g. "Sonderabfall Sammelstelle")
- **Event types** assign icon, color, display name and alert behaviour by keywords in the title (`kehricht`, `grün`, `papier` …) – sensible defaults for Swiss waste collection are included
- **Alert for the next event**: from _n_ days before at a set time (default: the evening before at 18:00) until the event starts
  - pulsing banner in the module
  - popup through MagicMirror's default `alert` module
  - optional sound, optional repetition every _n_ minutes
  - acknowledge by tapping the banner (touch screens), from the web interface or by a notification from another module
  - `EVENTTRACKER_ALERT` notification for other modules
- Web interface at `http://<mirror>:8080/eventtracker`, changes appear on the mirror immediately
- Optional access protection with a token

## Installation

```bash
cd ~/MagicMirror/modules
git clone https://github.com/ch1ledbe/MMM-EventTracker
```

The module has no runtime dependencies, so `npm install` is not required. Node.js 18 or newer is needed (MagicMirror² requires this anyway).

## Update

```bash
cd ~/MagicMirror/modules/MMM-EventTracker
git pull
```

Restart MagicMirror afterwards. Saved data in `data/` is kept.

## Configuration

In `~/MagicMirror/config/config.js`:

```js
{
	module: "MMM-EventTracker",
	position: "top_left",
	header: "Entsorgung",
	config: {
		apiToken: "my-secret-key" // optional
	}
},
```

Without further options the module reads the Lohn-Ammannsegg calendar. Sources, types and all options below can then be changed in the web interface; values saved there take precedence over `config.js`.

| Option | Default | Description |
| --- | --- | --- |
| `maxEvents` | `6` | Maximum number of events shown (`0` = all) |
| `maxDaysAhead` | `0` | Only show events within the next _n_ days (`0` = all) |
| `showDate` | `true` | Show the date below the title |
| `showTime` | `true` | Show the time (if known) |
| `showIcons` | `true` | Show icons |
| `showDescription` | `false` | Show the first line of the description |
| `highlightNext` | `true` | Show the next event larger |
| `alertEnabled` | `true` | Alert before the next event |
| `alertDaysBefore` | `1` | Alert starts _n_ days before the event … |
| `alertTime` | `"18:00"` | … at this time |
| `alertUntil` | `"start"` | Alert ends when the event `"start"`s or `"end"`s (all-day events: end of the day) |
| `alertPopup` | `true` | Show a popup through the `alert` module |
| `alertPopupSeconds` | `20` | How long the popup is shown |
| `alertSound` | `false` | Play a short sound |
| `alertRepeatMinutes` | `0` | Repeat popup and sound every _n_ minutes while the alert is active (`0` = once) |
| `updateIntervalHours` | `6` | How often the sources are read |
| `fetchDetails` | `true` | Read times and descriptions from the event detail pages |
| `defaultIcon` | `"calendar-day"` | Icon for events without a type |
| `apiToken` | `""` | If set, the web interface asks for this key |
| `sources` | Lohn-Ammannsegg | Initial sources `[{ name, url }]` – only used until something is saved in the web interface |
| `types` | waste types | Initial event types `[{ name, match, icon, color, label, alert }]` |
| `events` | `[]` | Initial own events `[{ title, date: "YYYY-MM-DD", time, endTime }]` |

The display language follows MagicMirror's `language` setting. The language of the web interface can be switched in the top right corner.

### Other municipalities

Many Swiss municipalities use the same CMS (GOViS / "i-web"). Open the event list of your municipality, copy the address and add it under **Sources** in the web interface. If the page shows "no events found", check whether the municipality offers an iCalendar (`.ics`) subscription and use that address instead.

### Alert

The alert covers the next event whose type (or the event itself) has the alert switched on. Several events on the same day are combined into one alert. Example with the defaults: Kehrichtabfuhr on Thursday 07:00 → banner and popup on Wednesday from 18:00 until Thursday 07:00.

Notifications:

| Notification | Direction | Payload |
| --- | --- | --- |
| `EVENTTRACKER_ALERT` | sent | `{ key, date, title, message, events: [{ title, date, time, type }] }` |
| `EVENTTRACKER_ALERT_END` | sent | `{ key }` |
| `SHOW_ALERT` / `HIDE_ALERT` | sent | popup for the `alert` module |
| `EVENTTRACKER_DISMISS` | received | acknowledges the current alert (e.g. from a button or voice module) |

## Web interface

Open `http://<mirror-ip>:8080/eventtracker` (port as in your MagicMirror `config.js`). If you access the mirror from another device, make sure the device is allowed by `ipWhitelist` in `config.js`.

| Tab | |
| --- | --- |
| Events | all events with source, type and countdown; hide, rename, change alert, add own events, refresh now |
| Alert | alert time, popup, sound, repetition, test alert on the mirror, re-enable acknowledged alerts |
| Types | keywords, icon, color, display name, alert per type; order (first match wins) |
| Sources | websites and their last update status, update interval |
| Display | number of events, date/time/icons/description |

A tab can be opened directly, e.g. `http://<mirror-ip>:8080/eventtracker#alert`.

| Alert settings | Event types |
| --- | --- |
| ![Alert settings](images/web-alert.png) | ![Event types](images/web-types.png) |

The data is stored in `data/eventtracker.json`.

## Development

```bash
npm install          # eslint only
npm test             # unit tests (parser, alert logic, merging)
npm run lint
npm run preview      # standalone preview without MagicMirror: http://localhost:8091/
```

Set `EVENTTRACKER_OFFLINE=1` for the preview to use the test fixtures instead of the real website.

Preview URL parameters for screenshots: `?screenshot` hides the dev note, `&header=Waste%20collection` sets the module header, `&now=2026-12-09T19:00:00` pretends it is that time (e.g. to show an active alert). The images in `images/` were taken with headless Chrome against `node dev/server.js 8092 en`:

```bash
chrome --headless=new --hide-scrollbars --force-dark-mode --lang=en-US --window-size=560,420 \
  --virtual-time-budget=8000 --screenshot=images/alert.png \
  "http://localhost:8092/?screenshot&header=Waste%20collection&now=2026-12-09T19:00:00"
```

## License

MIT
