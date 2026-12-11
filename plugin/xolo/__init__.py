"""Xolo plugin, spike #1 prototype. Nothing to register on the agent side: the voice route lives
in dashboard/plugin_api.py."""


def register(ctx):  # noqa: ARG001 - the plugin API calls it; the prototype has no hooks or tools
    return None
