"""Fails while pytest imports it, so none of its tests are collected."""

raise RuntimeError("broken at import")


def test_never_collected():
    pass
