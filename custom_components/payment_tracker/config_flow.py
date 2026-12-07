"""Config flow for Payment Tracker."""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import callback

from .const import CONF_CURRENCY, DEFAULT_CURRENCY, DOMAIN


def _valid_currency(value: str) -> str | None:
    value = str(value).strip().upper()
    return value if len(value) == 3 and value.isalpha() else None


class PaymentTrackerConfigFlow(ConfigFlow, domain=DOMAIN):
    """Single step setup: choose the currency."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")

        errors: dict[str, str] = {}
        if user_input is not None:
            currency = _valid_currency(user_input[CONF_CURRENCY])
            if currency:
                return self.async_create_entry(
                    title="Payment Tracker", data={CONF_CURRENCY: currency}
                )
            errors[CONF_CURRENCY] = "invalid_currency"

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {vol.Required(CONF_CURRENCY, default=DEFAULT_CURRENCY): str}
            ),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return PaymentTrackerOptionsFlow()


class PaymentTrackerOptionsFlow(OptionsFlow):
    """Change the currency later."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        current = self.config_entry.options.get(
            CONF_CURRENCY, self.config_entry.data.get(CONF_CURRENCY, DEFAULT_CURRENCY)
        )
        if user_input is not None:
            currency = _valid_currency(user_input[CONF_CURRENCY])
            if currency:
                return self.async_create_entry(data={CONF_CURRENCY: currency})
            errors[CONF_CURRENCY] = "invalid_currency"

        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema({vol.Required(CONF_CURRENCY, default=current): str}),
            errors=errors,
        )
