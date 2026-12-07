"""Payment Tracker: shared payment calendar, reminder sensors and the bundled dashboard card."""
from __future__ import annotations

from datetime import timedelta
from pathlib import Path

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util

from .const import (
    CARD_FILE,
    CONF_CURRENCY,
    DEFAULT_CURRENCY,
    DOMAIN,
    SENSOR_TODAY,
    SENSOR_TOMORROW,
    STORAGE_VERSION,
    URL_BASE,
)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

SYMBOLS = {"EUR": "€", "USD": "$", "GBP": "£", "TRY": "₺"}


def _fmt(amount: float, currency: str) -> str:
    """Format an amount, e.g. €120 or €9.90."""
    text = f"{amount:.0f}" if float(amount).is_integer() else f"{amount:.2f}"
    symbol = SYMBOLS.get(currency)
    return f"{symbol}{text}" if symbol else f"{text} {currency}"


def _summary(data, date_iso: str, label: str, currency: str) -> tuple[int, dict]:
    """Return (count, attributes) for the payments due on date_iso."""
    data = data or {}
    tags = {t.get("id"): t.get("name", "?") for t in data.get("tags", [])}
    entries = [e for e in data.get("entries", []) if e.get("date") == date_iso]
    entries.sort(key=lambda e: -float(e.get("amount", 0)))
    total = sum(float(e.get("amount", 0)) for e in entries)
    count = len(entries)
    items = [
        {
            "name": e.get("name", ""),
            "amount": float(e.get("amount", 0)),
            "tag": tags.get(e.get("tag"), "?"),
            "note": e.get("note", ""),
            "link": e.get("link", ""),
        }
        for e in entries
    ]
    message = " · ".join(
        f"{i['tag']} {_fmt(i['amount'], currency)} – {i['name']}" for i in items
    )
    attrs = {
        "date": date_iso,
        "total": round(total, 2),
        "title": (
            f"{label}: {count} payment{'s' if count != 1 else ''} · "
            f"{_fmt(total, currency)}"
        ),
        "message": message,
        "items": items,
        "unit_of_measurement": "payments",
        "icon": "mdi:calendar-clock",
    }
    return count, attrs


@callback
def _publish(hass: HomeAssistant) -> None:
    """Write the 'today' and 'tomorrow' sensors from the stored data."""
    store_data = hass.data.get(DOMAIN)
    if not store_data:
        return
    today = dt_util.now().date()
    for sensor, day, label, name in (
        (SENSOR_TODAY, today, "Today", "Payments due today"),
        (SENSOR_TOMORROW, today + timedelta(days=1), "Tomorrow", "Payments due tomorrow"),
    ):
        count, attrs = _summary(
            store_data["data"], day.isoformat(), label, store_data["currency"]
        )
        attrs["friendly_name"] = name
        hass.states.async_set(sensor, count, attrs)


@callback
def _remove_states(hass: HomeAssistant) -> None:
    hass.states.async_remove(SENSOR_TODAY)
    hass.states.async_remove(SENSOR_TOMORROW)


def _register_websocket(hass: HomeAssistant) -> None:
    @websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/get"})
    @websocket_api.async_response
    async def ws_get(hass, connection, msg):
        connection.send_result(msg["id"], {"data": hass.data[DOMAIN]["data"]})

    @websocket_api.websocket_command(
        {vol.Required("type"): f"{DOMAIN}/set", vol.Required("data"): dict}
    )
    @websocket_api.async_response
    async def ws_set(hass, connection, msg):
        domain_data = hass.data[DOMAIN]
        domain_data["data"] = msg["data"]
        await domain_data["store"].async_save(msg["data"])
        _publish(hass)
        connection.send_result(msg["id"])

    @websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/info"})
    @websocket_api.async_response
    async def ws_info(hass, connection, msg):
        connection.send_result(msg["id"], {"currency": hass.data[DOMAIN]["currency"]})

    websocket_api.async_register_command(hass, ws_get)
    websocket_api.async_register_command(hass, ws_set)
    websocket_api.async_register_command(hass, ws_info)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """One-time setup per Home Assistant run: storage, websocket API, static files."""
    store: Store = Store(hass, STORAGE_VERSION, DOMAIN)
    hass.data[DOMAIN] = {
        "store": store,
        "data": await store.async_load(),
        "currency": DEFAULT_CURRENCY,
    }
    _register_websocket(hass)
    await hass.http.async_register_static_paths(
        [
            StaticPathConfig(
                URL_BASE, str(Path(__file__).parent / "www"), cache_headers=False
            )
        ]
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Activate the integration: load the card in the frontend and publish sensors."""
    hass.data[DOMAIN]["currency"] = entry.options.get(
        CONF_CURRENCY, entry.data.get(CONF_CURRENCY, DEFAULT_CURRENCY)
    )

    integration = await async_get_integration(hass, DOMAIN)
    url = f"{URL_BASE}/{CARD_FILE}?v={integration.version}"
    add_extra_js_url(hass, url)
    entry.async_on_unload(lambda: remove_extra_js_url(hass, url))

    _publish(hass)

    @callback
    def _midnight(_now) -> None:
        _publish(hass)

    entry.async_on_unload(
        async_track_time_change(hass, _midnight, hour=0, minute=0, second=5)
    )
    entry.async_on_unload(lambda: _remove_states(hass))
    entry.async_on_unload(entry.add_update_listener(_async_reload_on_update))
    return True


async def _async_reload_on_update(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload: the on_unload callbacks above remove the card URL and sensors."""
    return True
