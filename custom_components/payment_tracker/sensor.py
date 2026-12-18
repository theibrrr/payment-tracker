"""Sensors for Payment Tracker: how many payments are due today and tomorrow."""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.event import async_track_time_change
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .store import PaymentStore

SYMBOLS = {"EUR": "€", "USD": "$", "GBP": "£", "TRY": "₺"}


def format_amount(amount: float, currency: str) -> str:
    """Format an amount, e.g. €120 or €9.90."""
    text = f"{amount:.0f}" if float(amount).is_integer() else f"{amount:.2f}"
    symbol = SYMBOLS.get(currency)
    return f"{symbol}{text}" if symbol else f"{text} {currency}"


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    """Create the two sensors."""
    store: PaymentStore = hass.data[DOMAIN]
    async_add_entities([PaymentsTodaySensor(store), PaymentsTomorrowSensor(store)])


class PaymentsDueSensor(SensorEntity):
    """Number of payments due on one day, with the details as attributes."""

    _attr_should_poll = False
    _attr_icon = "mdi:calendar-clock"
    _attr_native_unit_of_measurement = "payments"

    _key: str
    _label: str
    _days_ahead: int

    def __init__(self, store: PaymentStore) -> None:
        self._store = store
        self._attr_unique_id = f"{DOMAIN}_{self._key}"

    async def async_added_to_hass(self) -> None:
        """Follow data changes and the change of day."""
        self._refresh()
        self.async_on_remove(self._store.async_add_listener(self._handle_change))
        self.async_on_remove(
            async_track_time_change(
                self.hass, self._handle_new_day, hour=0, minute=0, second=5
            )
        )

    @callback
    def _handle_change(self) -> None:
        self._refresh()
        self.async_write_ha_state()

    @callback
    def _handle_new_day(self, _now: Any) -> None:
        self._handle_change()

    def _due_date(self) -> date:
        return dt_util.now().date() + timedelta(days=self._days_ahead)

    @callback
    def _refresh(self) -> None:
        day = self._due_date().isoformat()
        currency = self._store.currency
        entries = sorted(self._store.entries_on(day), key=lambda e: -e["amount"])
        items = [
            {
                "name": entry["name"],
                "amount": entry["amount"],
                "tag": self._store.tag_name(entry["tag"]),
                "note": entry["note"],
                "link": entry["link"],
            }
            for entry in entries
        ]
        total = round(sum(item["amount"] for item in items), 2)
        count = len(items)
        self._attr_native_value = count
        self._attr_extra_state_attributes = {
            "date": day,
            "total": total,
            "title": (
                f"{self._label}: {count} payment{'s' if count != 1 else ''} · "
                f"{format_amount(total, currency)}"
            ),
            "message": " · ".join(
                f"{item['tag']} {format_amount(item['amount'], currency)} – {item['name']}"
                for item in items
            ),
            "items": items,
        }


class PaymentsTodaySensor(PaymentsDueSensor):
    """Payments due today."""

    _key = "today"
    _label = "Today"
    _days_ahead = 0
    _attr_name = "Payments today"


class PaymentsTomorrowSensor(PaymentsDueSensor):
    """Payments due tomorrow."""

    _key = "tomorrow"
    _label = "Tomorrow"
    _days_ahead = 1
    _attr_name = "Payments tomorrow"
