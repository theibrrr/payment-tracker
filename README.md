<p align="center">
  <img src="https://raw.githubusercontent.com/theibrrr/payment-tracker/main/custom_components/payment_tracker/brand/logo.png" alt="Payment Tracker" width="520">
</p>

# Payment Tracker for Home Assistant

A shared **payment calendar** for your household: write down what you paid or will pay, colour it by tag (Klarna, PayPal, credit card, …), split purchases into **installments**, see what is **left to pay this month**, and get a **reminder the evening before** a payment is due.

Everything ships in one HACS package: the integration (shared storage, sensors) and the dashboard card (loaded automatically, no manual resources needed).

## Features

- **Month calendar.** Each day shows its total. The day cell is coloured by tag, split into horizontal bands in proportion to the amounts (e.g. 70 % PayPal blue on top, 30 % Cash green below).
- **Tags with colours.** New installs start with **PayPal**, **Debit** and **Cash**; add your own (Klarna, Amazon, …) and pick any colour.
- **Day details.** Tap a day to see every payment with tag, product, amount, note and link, and to **add / edit / delete**.
- **Installments.** Enable *Installments*, type how many (e.g. 5) and the payment is repeated on the same day for the following months (day 31 falls back to the last day of shorter months). Editing one installment can apply to **this and all following** installments, including moving the date.
- **Monthly timeline** below the calendar, always for the month you are viewing: product, price, tag, note, link. A **search box** filters by name, note, link or tag.
- **"Left to pay"**: the timeline header shows how many payments and how much are still ahead (payments dated before today count as paid), with a progress bar.
- **To add later**: a small to-do list (📝) for purchases that are not booked yet.
- **Shared by everyone** in your Home Assistant, no admin rights needed to use it.
- **Sensors** `sensor.payments_today` and `sensor.payments_tomorrow` for notifications and automations.

## Screenshots

<p align="center">
  <img src="https://raw.githubusercontent.com/theibrrr/payment-tracker/main/docs/screenshots/overview-light.png" alt="Calendar and timeline, light theme" width="380">
  <img src="https://raw.githubusercontent.com/theibrrr/payment-tracker/main/docs/screenshots/overview-dark.png" alt="Calendar and timeline, dark theme" width="380">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/theibrrr/payment-tracker/main/docs/screenshots/day-details.png" alt="Day details" width="380">
  <img src="https://raw.githubusercontent.com/theibrrr/payment-tracker/main/docs/screenshots/add-installments.png" alt="Adding a payment with installments" width="380">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/theibrrr/payment-tracker/main/docs/screenshots/search.png" alt="Timeline search" width="560">
</p>

<sub>Screenshots use demo data.</sub>

## Installation

### With HACS (recommended)

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/theibrrr/payment-tracker` with category **Integration**. (Skip this step once the repository is part of the default HACS store; then simply search for *Payment Tracker*.)
2. Download **Payment Tracker** and **restart Home Assistant**.
3. **Settings → Devices & services → Add integration → Payment Tracker**, choose your currency.
4. Open a dashboard → **Edit → Add card → Payment Tracker**.

> Downloading from HACS only copies the files. Nothing appears until you restart and add the integration (step 3).

### Manual

Copy `custom_components/payment_tracker` into your `config/custom_components/` folder, restart, then continue with steps 3 and 4.

## Using it

| Action | How |
| --- | --- |
| Add a payment | Tap a day → **+ Add** |
| Colour / tags | ⚙ in the card header (add, rename, recolour, delete tags) |
| Installments | In the add form tick **Installments** and enter the count |
| Edit | Tap a day → ✎ on the payment |
| Search | Search box above the timeline (current month) |
| Notes to add later | 📝 in the card header |

### Dashboard YAML

The card appears in the *Add card* picker, so YAML is optional. To create a whole dashboard view for it, open a new dashboard → ⋮ → **Raw configuration editor** and paste (also in [`examples/dashboard.yaml`](examples/dashboard.yaml)):

```yaml
title: Payments
views:
  - title: Calendar
    path: calendar
    icon: mdi:calendar-clock
    panel: true
    cards:
      - type: custom:payment-tracker-card
        title: Payment Calendar
```

The **currency** is not set in the card: you choose it when you add the integration and the card picks it up automatically (change it later under *Configure*). Optional card settings:

| Option | Default | Description |
| --- | --- | --- |
| `title` | `Payment Calendar` | Title shown next to the month total |
| `currency` | integration setting | Override the currency for this card only |
| `locale` | `en-GB` | Date and number formatting, e.g. `de-DE` |

## Reminders

The integration provides two sensor entities (they have a unique ID, so you can rename them, give them an area or disable them in the UI). They update whenever a payment changes and at midnight:

| Sensor | State | Useful attributes |
| --- | --- | --- |
| `sensor.payments_today` | number of payments due today | `title`, `message`, `total`, `items` |
| `sensor.payments_tomorrow` | number of payments due tomorrow | `title`, `message`, `total`, `items` |

A ready-made evening-before notification is in [`examples/notification_automation.yaml`](examples/notification_automation.yaml). Replace `notify.mobile_app_YOUR_PHONE` with your phone's notify service (Developer tools → Actions → search `notify.mobile_app`) and the dashboard path with your own. Add the block twice for two phones.

## Data and backup

- Payments, tags and notes are stored in `config/.storage/payment_tracker`. Include your `config` folder in your normal backups.
- Data is shared by all users. The card never overwrites the stored data: every change (add, edit or delete of a payment, tag or note) is sent to Home Assistant as one request for that one record, so several phones and tablets can be used at the same time. Open cards are updated live.
- If a change cannot be saved (for example the connection dropped), the card shows an error and keeps your input. If the data cannot be loaded, the card shows an error with a *Try again* button and does not allow changes.
- Everything is validated before it is stored (dates, numeric amounts, `http`/`https` links, colours). A stored record that fails validation is not shown and not used, but it is kept in the storage file under `invalid` and logged as a warning, so nothing is silently lost.
- Removing the integration does **not** delete that file.

## Changing the currency

Settings → Devices & services → Payment Tracker → **Configure**.

## Troubleshooting

- **Card not in the picker / "Custom element doesn't exist"**: restart Home Assistant after installing, make sure the integration was added (step 3), then hard-refresh the browser (Ctrl+Shift+R). In the mobile app: Settings → Companion app → Troubleshooting → *Reset frontend cache*.
- **No icon in the integrations list**: local brand images need Home Assistant 2026.3 or newer. Everything else works on older versions.
- **Empty calendar for another user**: all users see the same data. If a user sees nothing, check that the integration is set up and that the page was hard-refreshed.

## Upgrading from a manual setup

If you used earlier manual copies (`www/payment-tracker-card.js`, a `payment_tracker:` line in `configuration.yaml`, an `extra_module_url` entry or a Lovelace resource): remove those, install through HACS, add the integration from the UI (your data in `.storage/payment_tracker` is kept) and re-add the card.

## Development

```
custom_components/payment_tracker/
├── __init__.py          setup, card registration
├── store.py             validated storage, one operation per record
├── api.py               websocket API (add/update/delete for payments, tags, notes)
├── sensor.py            the two reminder sensor entities
├── config_flow.py       UI setup and options
├── brand/               icon.png, logo.png
└── www/payment-tracker-card.js   the dashboard card (plain JS, no build step)
```

Pull requests are welcome. The *Validate* workflow runs the HACS action and hassfest.

## License

MIT, see [LICENSE](LICENSE).

---

<details>
<summary><strong>Maintainer notes: getting this repository into the official HACS store</strong></summary>

The code is published at https://github.com/theibrrr/payment-tracker. Before you start, make sure the workflow file lives at `.github/workflows/validate.yaml`.

**A. Prepare the repository**

1. Keep the repository **public** and under your **personal** account (not an organization).
2. In the repository settings (*About*): add a **description**, add **topics** (for example `home-assistant`, `hacs`, `integration`, `lovelace`, `payments`) and keep **Issues enabled**.
3. Push the code to the default branch.
4. Open the **Actions** tab. Both jobs of *Validate* (HACS action and hassfest) must pass. The HACS action must pass **without errors or ignores**, so do not add an `ignore:` option to the workflow. Fix whatever they report.
5. Check that the domain `payment_tracker` does not collide with a Home Assistant core integration (search https://www.home-assistant.io/integrations/ and the core repository).
6. Confirm the repo is not archived, the license is detected by GitHub (MIT) and `hacs.json` contains a `name`.
7. Keep `custom_components/payment_tracker/brand/icon.png` (already included).

**B. Create a release**

1. After the workflows are green, create a **full GitHub release** (not just a tag), e.g. `v1.0.0`, matching `"version"` in `manifest.json`.
2. Bump `"version"` in `manifest.json` for every future release; Home Assistant uses it to refresh the card cache.

**C. Test as a custom repository first (recommended)**

Add the repository to your own HACS as a custom repository, install it on a spare/test instance (or your own after a backup) and use it for a few weeks. Fix problems before asking the HACS team to review it.

**D. Submit to the HACS default store**

1. Fork https://github.com/hacs/default.
2. Create a **new branch from `master`** (do not commit to `master`).
3. Add `theibrrr/payment-tracker` to the file named **`integration`**, keeping the list **alphabetically sorted**.
4. Open a pull request from your **personal account** (not an organization) so it stays editable. Fill in the PR template completely and honestly.
5. Expect the PR to be moved to draft for small issues or closed for big ones. Mark it ready for review again after you fixed things.
6. All automated checks must pass. Review can take **months**.
7. After the merge, the repository is included in the next scheduled HACS scan; then users can find it in HACS without adding a custom repository.

Only the repository owner or a major contributor may submit it. Update the *Installation* section above (remove the custom repository step) once it is accepted.

Official reference: https://www.hacs.xyz/docs/publish/include/

</details>
