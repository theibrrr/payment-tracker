"""Payment Tracker: shared payment calendar, reminder sensors and the bundled dashboard card."""
from __future__ import annotations

from pathlib import Path

from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .api import async_register_api
from .const import (
    CARD_FILE,
    CONF_CURRENCY,
    DEFAULT_CURRENCY,
    DOMAIN,
    URL_BASE,
)
from .store import PaymentStore

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

PLATFORMS = [Platform.SENSOR]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """One-time setup per Home Assistant run: storage, websocket API, static files."""
    store = PaymentStore(hass)
    await store.async_load()
    hass.data[DOMAIN] = store
    async_register_api(hass)
    await hass.http.async_register_static_paths(
        [
            StaticPathConfig(
                URL_BASE, str(Path(__file__).parent / "www"), cache_headers=False
            )
        ]
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Activate the integration: load the card in the frontend and add the sensors."""
    store: PaymentStore = hass.data[DOMAIN]
    store.currency = entry.options.get(
        CONF_CURRENCY, entry.data.get(CONF_CURRENCY, DEFAULT_CURRENCY)
    )

    integration = await async_get_integration(hass, DOMAIN)
    url = f"{URL_BASE}/{CARD_FILE}?v={integration.version}"
    add_extra_js_url(hass, url)
    entry.async_on_unload(lambda: remove_extra_js_url(hass, url))

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_reload_on_update))
    return True


async def _async_reload_on_update(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload the sensors; the on_unload callbacks remove the card URL."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
