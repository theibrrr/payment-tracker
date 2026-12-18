"""Websocket API of Payment Tracker: one command per kind of change, no bulk overwrite."""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN, MAX_INSTALLMENTS
from .store import (
    NAME,
    NOTE,
    NOTE_TEXT,
    TAG_NAME,
    PaymentStore,
    PaymentTrackerError,
    valid_amount,
    valid_color,
    valid_date,
    valid_id,
    valid_link,
)

SCOPES = vol.In(["one", "following", "all"])


@callback
def _respond(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    action: Callable[[PaymentStore], dict[str, Any] | None],
) -> None:
    """Run a change and answer with the new data (or a readable error)."""
    store: PaymentStore = hass.data[DOMAIN]
    try:
        extra = action(store)
    except PaymentTrackerError as err:
        connection.send_error(msg["id"], err.code, err.message)
        return
    connection.send_result(msg["id"], {"data": store.snapshot(), **(extra or {})})


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/get"})
@callback
def ws_get(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    """Return all data and the configured currency."""
    store: PaymentStore = hass.data[DOMAIN]
    connection.send_result(
        msg["id"], {"data": store.snapshot(), "currency": store.currency}
    )


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/info"})
@callback
def ws_info(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    """Return the configured currency."""
    connection.send_result(msg["id"], {"currency": hass.data[DOMAIN].currency})


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@callback
def ws_subscribe(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Push the full data to the card whenever anybody changes something."""
    store: PaymentStore = hass.data[DOMAIN]

    @callback
    def _forward() -> None:
        connection.send_message(
            websocket_api.event_message(msg["id"], {"data": store.snapshot()})
        )

    connection.subscriptions[msg["id"]] = store.async_add_listener(_forward)
    connection.send_result(msg["id"])
    _forward()


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/import", vol.Required("data"): dict}
)
@callback
def ws_import(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    """Merge an older per-user copy into the shared data (adds missing records only)."""
    _respond(
        hass,
        connection,
        msg,
        lambda store: {"added": store.import_data(msg["data"])},
    )


# -- payments ---------------------------------------------------------------
@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/entries/add",
        vol.Required("date"): valid_date,
        vol.Required("name"): NAME,
        vol.Required("tag"): valid_id,
        vol.Required("amount"): valid_amount,
        vol.Optional("link", default=""): valid_link,
        vol.Optional("note", default=""): NOTE,
        vol.Optional("installments", default=1): vol.All(
            int, vol.Range(min=1, max=MAX_INSTALLMENTS)
        ),
    }
)
@callback
def ws_entries_add(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Add a payment, or a series of monthly installments."""
    _respond(
        hass,
        connection,
        msg,
        lambda store: {
            "created": store.add_entries(
                day=msg["date"],
                name=msg["name"],
                tag=msg["tag"],
                amount=msg["amount"],
                link=msg["link"],
                note=msg["note"],
                installments=msg["installments"],
            )
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/entries/update",
        vol.Required("entry_id"): valid_id,
        vol.Required("date"): valid_date,
        vol.Required("name"): NAME,
        vol.Required("tag"): valid_id,
        vol.Required("amount"): valid_amount,
        vol.Optional("link", default=""): valid_link,
        vol.Optional("note", default=""): NOTE,
        vol.Optional("following", default=False): bool,
    }
)
@callback
def ws_entries_update(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Edit one payment (and optionally the later installments of its series)."""
    _respond(
        hass,
        connection,
        msg,
        lambda store: store.update_entry(
            msg["entry_id"],
            day=msg["date"],
            name=msg["name"],
            tag=msg["tag"],
            amount=msg["amount"],
            link=msg["link"],
            note=msg["note"],
            following=msg["following"],
        ),
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/entries/delete",
        vol.Required("entry_id"): valid_id,
        vol.Optional("scope", default="one"): SCOPES,
    }
)
@callback
def ws_entries_delete(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Delete one payment, it and the following installments, or the whole series."""
    _respond(
        hass,
        connection,
        msg,
        lambda store: store.delete_entries(msg["entry_id"], msg["scope"]),
    )


# -- tags -------------------------------------------------------------------
@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/tags/add",
        vol.Required("name"): TAG_NAME,
        vol.Required("color"): valid_color,
    }
)
@callback
def ws_tags_add(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    """Create a tag."""
    _respond(
        hass,
        connection,
        msg,
        lambda store: {"created": store.add_tag(msg["name"], msg["color"])},
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/tags/update",
        vol.Required("tag_id"): valid_id,
        vol.Optional("name"): TAG_NAME,
        vol.Optional("color"): valid_color,
    }
)
@callback
def ws_tags_update(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Rename or recolour a tag."""
    _respond(
        hass,
        connection,
        msg,
        lambda store: store.update_tag(msg["tag_id"], msg.get("name"), msg.get("color")),
    )


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/tags/delete", vol.Required("tag_id"): valid_id}
)
@callback
def ws_tags_delete(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Delete a tag that no payment uses."""
    _respond(hass, connection, msg, lambda store: store.delete_tag(msg["tag_id"]))


# -- notes ------------------------------------------------------------------
@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/notes/add", vol.Required("text"): NOTE_TEXT}
)
@callback
def ws_notes_add(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    """Add a 'to add later' note."""
    _respond(
        hass, connection, msg, lambda store: {"created": store.add_note(msg["text"])}
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/notes/update",
        vol.Required("note_id"): valid_id,
        vol.Optional("text"): NOTE_TEXT,
        vol.Optional("done"): bool,
    }
)
@callback
def ws_notes_update(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Edit a note's text or tick state."""
    _respond(
        hass,
        connection,
        msg,
        lambda store: store.update_note(msg["note_id"], msg.get("text"), msg.get("done")),
    )


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/notes/delete", vol.Required("note_id"): valid_id}
)
@callback
def ws_notes_delete(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Delete one note."""
    _respond(hass, connection, msg, lambda store: store.delete_note(msg["note_id"]))


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/notes/clear_done"}
)
@callback
def ws_notes_clear_done(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict
) -> None:
    """Delete every ticked note."""
    _respond(hass, connection, msg, lambda store: store.clear_done_notes())


@callback
def async_register_api(hass: HomeAssistant) -> None:
    """Register every command."""
    for command in (
        ws_get,
        ws_info,
        ws_subscribe,
        ws_import,
        ws_entries_add,
        ws_entries_update,
        ws_entries_delete,
        ws_tags_add,
        ws_tags_update,
        ws_tags_delete,
        ws_notes_add,
        ws_notes_update,
        ws_notes_delete,
        ws_notes_clear_done,
    ):
        websocket_api.async_register_command(hass, command)
