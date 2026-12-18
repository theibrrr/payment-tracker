"""Validated, record-level storage for Payment Tracker.

Everything that reaches the store goes through the voluptuous validators in this
module, and every change is made to a single record (never by replacing the whole
data set), so two devices can never overwrite each other's payments.
"""
from __future__ import annotations

from calendar import monthrange
from collections.abc import Callable
from copy import deepcopy
from datetime import date
import logging
import math
import re
import secrets
from typing import Any
from urllib.parse import urlsplit

import voluptuous as vol

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.storage import Store

from .const import (
    DEFAULT_CURRENCY,
    DEFAULT_TAGS,
    DOMAIN,
    LEGACY_TAG_RENAMES,
    MAX_AMOUNT,
    MAX_INSTALLMENTS,
    MAX_LINK,
    MAX_NAME,
    MAX_NOTE,
    MAX_NOTE_TEXT,
    MAX_RECORDS,
    MAX_TAG_NAME,
    STORAGE_VERSION,
)

_LOGGER = logging.getLogger(__name__)

_ID_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")
_DATE_RE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")

SAVE_DELAY = 1  # seconds; HA also flushes pending writes on shutdown


class PaymentTrackerError(Exception):
    """A request that is valid JSON but cannot be applied (unknown id, tag in use, ...)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


# ---------------------------------------------------------------------------
# Validators
# ---------------------------------------------------------------------------
def valid_id(value: Any) -> str:
    """Record ids: short, URL-safe strings."""
    if isinstance(value, str) and _ID_RE.fullmatch(value):
        return value
    raise vol.Invalid("invalid id")


def valid_date(value: Any) -> str:
    """A real calendar date written as YYYY-MM-DD."""
    if not isinstance(value, str) or not _DATE_RE.fullmatch(value):
        raise vol.Invalid("date must be YYYY-MM-DD")
    try:
        date.fromisoformat(value)
    except ValueError as err:
        raise vol.Invalid("not a real calendar date") from err
    return value


def valid_amount(value: Any) -> float:
    """A finite, positive number with at most two decimals."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise vol.Invalid("amount must be a number")
    number = float(value)
    if not math.isfinite(number):
        raise vol.Invalid("amount must be a finite number")
    number = round(number, 2)
    if not 0 < number <= MAX_AMOUNT:
        raise vol.Invalid("amount is out of range")
    return number


def valid_link(value: Any) -> str:
    """Empty, or an absolute http(s) URL."""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise vol.Invalid("link must be a string")
    value = value.strip()
    if not value:
        return ""
    if len(value) > MAX_LINK:
        raise vol.Invalid("link is too long")
    try:
        parts = urlsplit(value)
    except ValueError as err:
        raise vol.Invalid("link is not a valid URL") from err
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc:
        raise vol.Invalid("link must be an http or https URL")
    return value


def valid_color(value: Any) -> str:
    """A #rrggbb colour."""
    if isinstance(value, str) and _COLOR_RE.fullmatch(value):
        return value.lower()
    raise vol.Invalid("colour must look like #aabbcc")


def text(max_length: int, *, required: bool = True) -> Callable[[Any], str]:
    """A trimmed string of at most max_length characters."""

    def _validate(value: Any) -> str:
        if not isinstance(value, str):
            raise vol.Invalid("must be a string")
        value = value.strip()
        if required and not value:
            raise vol.Invalid("must not be empty")
        if len(value) > max_length:
            raise vol.Invalid(f"must be at most {max_length} characters")
        return value

    return _validate


def valid_count(value: Any) -> int:
    """Installment position or total."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise vol.Invalid("must be a whole number")
    if not 1 <= value <= MAX_INSTALLMENTS:
        raise vol.Invalid(f"must be between 1 and {MAX_INSTALLMENTS}")
    return value


# Fields shared by the websocket commands and the stored records.
NAME = text(MAX_NAME)
NOTE = text(MAX_NOTE, required=False)
TAG_NAME = text(MAX_TAG_NAME)
NOTE_TEXT = text(MAX_NOTE_TEXT)

# Stored records. Unknown keys are dropped; optional ones get defaults.
ENTRY_SCHEMA = vol.Schema(
    {
        vol.Required("id"): valid_id,
        vol.Required("date"): valid_date,
        vol.Required("name"): NAME,
        vol.Required("tag"): valid_id,
        vol.Required("amount"): valid_amount,
        vol.Optional("link", default=""): valid_link,
        vol.Optional("note", default=""): NOTE,
        vol.Optional("group", default=None): vol.Any(None, valid_id),
        vol.Optional("idx", default=1): valid_count,
        vol.Optional("total", default=1): valid_count,
    },
    extra=vol.REMOVE_EXTRA,
)
TAG_SCHEMA = vol.Schema(
    {
        vol.Required("id"): valid_id,
        vol.Required("name"): TAG_NAME,
        vol.Required("color"): valid_color,
    },
    extra=vol.REMOVE_EXTRA,
)
NOTE_SCHEMA = vol.Schema(
    {
        vol.Required("id"): valid_id,
        vol.Required("text"): NOTE_TEXT,
        vol.Optional("done", default=False): bool,
    },
    extra=vol.REMOVE_EXTRA,
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def new_id() -> str:
    """Return a new random record id."""
    return secrets.token_hex(6)


def add_months(date_iso: str, months: int) -> str:
    """Return date_iso moved by months; clamps to the last day (31 Jan -> 28/29 Feb)."""
    day = date.fromisoformat(date_iso)
    index = day.year * 12 + (day.month - 1) + months
    year, month0 = divmod(index, 12)
    if not 1 <= year <= 9999:
        raise PaymentTrackerError("invalid_date", "Date is out of range")
    month = month0 + 1
    return date(year, month, min(day.day, monthrange(year, month)[1])).isoformat()


def _as_list(value: Any, limit: int) -> list[Any]:
    """Return value if it is a list (cut to limit items), otherwise an empty list."""
    return value[:limit] if isinstance(value, list) else []


def _load_records(
    raw: Any, schema: vol.Schema, kind: str, rejected: list
) -> list[dict[str, Any]]:
    """Validate stored records; keep the ones that fail aside instead of deleting them."""
    records: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in _as_list(raw, MAX_RECORDS):
        try:
            record = schema(item)
        except vol.Invalid as err:
            _LOGGER.warning("Ignoring invalid stored %s (%s): %s", kind, err, item)
            rejected.append({"kind": kind, "record": item})
            continue
        if record["id"] in seen:
            _LOGGER.warning("Ignoring duplicate stored %s id %s", kind, record["id"])
            rejected.append({"kind": kind, "record": item})
            continue
        seen.add(record["id"])
        records.append(record)
    return records


# ---------------------------------------------------------------------------
# Store
# ---------------------------------------------------------------------------
class PaymentStore:
    """All payment data, with single-record operations and change listeners."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store = Store(hass, STORAGE_VERSION, DOMAIN)
        self._tags: list[dict[str, Any]] = []
        self._entries: list[dict[str, Any]] = []
        self._notes: list[dict[str, Any]] = []
        self._rejected: list[dict[str, Any]] = []
        self._listeners: list[Callable[[], None]] = []
        self.currency: str = DEFAULT_CURRENCY

    # -- persistence --------------------------------------------------------
    async def async_load(self) -> None:
        """Load and validate the stored data."""
        raw = await self._store.async_load()
        if not isinstance(raw, dict):
            self._tags = [dict(tag) for tag in DEFAULT_TAGS]
            return
        rejected: list[dict[str, Any]] = []
        rejected.extend(_as_list(raw.get("invalid"), MAX_RECORDS))
        self._tags = _load_records(raw.get("tags"), TAG_SCHEMA, "tag", rejected)
        self._entries = _load_records(raw.get("entries"), ENTRY_SCHEMA, "entry", rejected)
        self._notes = _load_records(raw.get("notes"), NOTE_SCHEMA, "note", rejected)
        self._rejected = rejected
        for tag in self._tags:
            old_name, new_name = LEGACY_TAG_RENAMES.get(tag["id"], (None, None))
            if old_name and tag["name"] == old_name:
                tag["name"] = new_name

    def _persist(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "tags": self._tags,
            "entries": self._entries,
            "notes": self._notes,
        }
        if self._rejected:
            data["invalid"] = self._rejected
        return data

    @callback
    def _changed(self) -> None:
        self._store.async_delay_save(self._persist, SAVE_DELAY)
        for listener in list(self._listeners):
            listener()

    # -- reading ------------------------------------------------------------
    def snapshot(self) -> dict[str, Any]:
        """Return a copy of the data that is safe to hand to the websocket layer."""
        return deepcopy(
            {"tags": self._tags, "entries": self._entries, "notes": self._notes}
        )

    def entries_on(self, day_iso: str) -> list[dict[str, Any]]:
        """Return the stored payments due on one day."""
        return [entry for entry in self._entries if entry["date"] == day_iso]

    def tag_name(self, tag_id: str) -> str:
        """Return a tag's display name."""
        for tag in self._tags:
            if tag["id"] == tag_id:
                return tag["name"]
        return "?"

    @callback
    def async_add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call listener after every change; returns a function that removes it."""
        self._listeners.append(listener)

        @callback
        def _remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return _remove

    # -- lookups ------------------------------------------------------------
    def _tag(self, tag_id: str) -> dict[str, Any]:
        for tag in self._tags:
            if tag["id"] == tag_id:
                return tag
        raise PaymentTrackerError("tag_not_found", "Unknown tag")

    def _entry(self, entry_id: str) -> dict[str, Any]:
        for entry in self._entries:
            if entry["id"] == entry_id:
                return entry
        raise PaymentTrackerError("not_found", "This payment no longer exists")

    def _note(self, note_id: str) -> dict[str, Any]:
        for note in self._notes:
            if note["id"] == note_id:
                return note
        raise PaymentTrackerError("not_found", "This note no longer exists")

    def _check_capacity(self, adding: int) -> None:
        if len(self._entries) + adding > MAX_RECORDS:
            raise PaymentTrackerError("too_many", "Too many payments are stored")

    # -- payments -----------------------------------------------------------
    @callback
    def add_entries(
        self,
        *,
        day: str,
        name: str,
        tag: str,
        amount: float,
        link: str,
        note: str,
        installments: int,
    ) -> list[dict[str, Any]]:
        """Add one payment, or a series of monthly installments."""
        self._tag(tag)
        self._check_capacity(installments)
        group = new_id() if installments > 1 else None
        created = [
            {
                "id": new_id(),
                "date": add_months(day, index),
                "name": name,
                "tag": tag,
                "amount": amount,
                "link": link,
                "note": note,
                "group": group,
                "idx": index + 1,
                "total": installments,
            }
            for index in range(installments)
        ]
        self._entries.extend(created)
        self._changed()
        return deepcopy(created)

    @callback
    def update_entry(
        self,
        entry_id: str,
        *,
        day: str,
        name: str,
        tag: str,
        amount: float,
        link: str,
        note: str,
        following: bool,
    ) -> None:
        """Edit one payment, optionally with every later installment of its series."""
        current = self._entry(entry_id)
        self._tag(tag)
        if following and current["group"]:
            targets = [
                entry
                for entry in self._entries
                if entry["group"] == current["group"] and entry["idx"] >= current["idx"]
            ]
        else:
            targets = [current]
        # Work out every new date first so a failure cannot leave a half-edited series.
        new_dates = {
            entry["id"]: day
            if entry is current
            else add_months(day, entry["idx"] - current["idx"])
            for entry in targets
        }
        shift = day != current["date"]
        for entry in targets:
            entry.update(name=name, tag=tag, amount=amount, link=link, note=note)
            if shift:
                entry["date"] = new_dates[entry["id"]]
        self._changed()

    @callback
    def delete_entries(self, entry_id: str, scope: str) -> None:
        """Delete one payment, it and the later installments, or the whole series."""
        current = self._entry(entry_id)
        group = current["group"]
        if scope == "one" or not group:
            doomed = {current["id"]}
        elif scope == "following":
            doomed = {
                entry["id"]
                for entry in self._entries
                if entry["group"] == group and entry["idx"] >= current["idx"]
            }
        else:
            doomed = {e["id"] for e in self._entries if e["group"] == group}
        self._entries = [entry for entry in self._entries if entry["id"] not in doomed]
        self._changed()

    # -- tags ---------------------------------------------------------------
    def _check_tag_name(self, name: str, ignore_id: str | None = None) -> None:
        lowered = name.lower()
        for tag in self._tags:
            if tag["id"] != ignore_id and tag["name"].lower() == lowered:
                raise PaymentTrackerError("tag_exists", "This tag already exists")

    @callback
    def add_tag(self, name: str, color: str) -> dict[str, Any]:
        """Create a tag."""
        self._check_tag_name(name)
        if len(self._tags) >= 200:
            raise PaymentTrackerError("too_many", "Too many tags")
        tag = {"id": new_id(), "name": name, "color": color}
        self._tags.append(tag)
        self._changed()
        return dict(tag)

    @callback
    def update_tag(
        self, tag_id: str, name: str | None = None, color: str | None = None
    ) -> None:
        """Rename or recolour a tag."""
        tag = self._tag(tag_id)
        if name is not None:
            self._check_tag_name(name, ignore_id=tag_id)
            tag["name"] = name
        if color is not None:
            tag["color"] = color
        self._changed()

    @callback
    def delete_tag(self, tag_id: str) -> None:
        """Delete a tag that no payment uses."""
        tag = self._tag(tag_id)
        if any(entry["tag"] == tag_id for entry in self._entries):
            raise PaymentTrackerError(
                "tag_in_use", "This tag is used by payments and can't be deleted"
            )
        self._tags.remove(tag)
        self._changed()

    # -- notes --------------------------------------------------------------
    @callback
    def add_note(self, note_text: str) -> dict[str, Any]:
        """Add a 'to add later' note."""
        if len(self._notes) >= MAX_RECORDS:
            raise PaymentTrackerError("too_many", "Too many notes")
        note = {"id": new_id(), "text": note_text, "done": False}
        self._notes.append(note)
        self._changed()
        return dict(note)

    @callback
    def update_note(
        self, note_id: str, note_text: str | None = None, done: bool | None = None
    ) -> None:
        """Edit a note's text or tick state."""
        note = self._note(note_id)
        if note_text is not None:
            note["text"] = note_text
        if done is not None:
            note["done"] = done
        self._changed()

    @callback
    def delete_note(self, note_id: str) -> None:
        """Delete one note."""
        self._notes.remove(self._note(note_id))
        self._changed()

    @callback
    def clear_done_notes(self) -> None:
        """Delete every ticked note."""
        self._notes = [note for note in self._notes if not note["done"]]
        self._changed()

    # -- migration ----------------------------------------------------------
    @callback
    def import_data(self, raw: dict[str, Any]) -> dict[str, int]:
        """Add records from an older per-user copy; never changes or removes existing ones."""
        added = {"tags": 0, "entries": 0, "notes": 0}
        by_name = {tag["name"].lower(): tag["id"] for tag in self._tags}
        tag_ids = {tag["id"] for tag in self._tags}
        remap: dict[str, str] = {}  # legacy tag id -> tag id that is stored now

        for item in _as_list(raw.get("tags"), 200):
            try:
                tag = TAG_SCHEMA(item)
            except vol.Invalid:
                continue
            if tag["id"] in tag_ids:
                continue
            if tag["name"].lower() in by_name:
                remap[tag["id"]] = by_name[tag["name"].lower()]
                continue
            self._tags.append(tag)
            tag_ids.add(tag["id"])
            by_name[tag["name"].lower()] = tag["id"]
            added["tags"] += 1

        entry_ids = {entry["id"] for entry in self._entries}
        for item in _as_list(raw.get("entries"), MAX_RECORDS):
            try:
                entry = ENTRY_SCHEMA(item)
            except vol.Invalid:
                continue
            entry["tag"] = remap.get(entry["tag"], entry["tag"])
            if entry["id"] in entry_ids or entry["tag"] not in tag_ids:
                continue
            if len(self._entries) >= MAX_RECORDS:
                break
            self._entries.append(entry)
            entry_ids.add(entry["id"])
            added["entries"] += 1

        note_ids = {note["id"] for note in self._notes}
        for item in _as_list(raw.get("notes"), MAX_RECORDS):
            try:
                note = NOTE_SCHEMA(item)
            except vol.Invalid:
                continue
            if note["id"] in note_ids or len(self._notes) >= MAX_RECORDS:
                continue
            self._notes.append(note)
            note_ids.add(note["id"])
            added["notes"] += 1

        if any(added.values()):
            self._changed()
        return added
