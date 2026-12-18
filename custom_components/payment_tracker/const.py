"""Constants for Payment Tracker."""

DOMAIN = "payment_tracker"
CONF_CURRENCY = "currency"
DEFAULT_CURRENCY = "EUR"

STORAGE_VERSION = 1
URL_BASE = "/payment_tracker_static"
CARD_FILE = "payment-tracker-card.js"

# Limits enforced on everything that is stored.
MAX_INSTALLMENTS = 60
MAX_AMOUNT = 1_000_000_000
MAX_NAME = 200
MAX_TAG_NAME = 100
MAX_NOTE = 2000
MAX_NOTE_TEXT = 1000
MAX_LINK = 2048
MAX_RECORDS = 20000

DEFAULT_TAGS = [
    {"id": "paypal", "name": "PayPal", "color": "#0070ba"},
    {"id": "debit", "name": "Debit", "color": "#e67e22"},
    {"id": "cash", "name": "Cash", "color": "#2ecc71"},
]

# Tags saved by early versions with a Turkish default name.
LEGACY_TAG_RENAMES = {
    "kredi": ("Kredi Kartı", "Credit Card"),
    "nakit": ("Nakit", "Cash"),
}
