"""Sample suite for the pytest report fixtures. Several tests fail on purpose."""

import unittest

import pytest

attempts: dict[str, int] = {}


def attempt(name: str) -> int:
    """Counts the attempts of a test across reruns in this process."""
    attempts[name] = attempts.get(name, 0) + 1
    return attempts[name]


def test_applies_a_percentage_coupon():
    assert 100 * 0.9 == 90


def test_rejects_an_expired_coupon():
    assert "expired" == "valid"


@pytest.mark.skip(reason="gift cards are not built yet")
def test_applies_a_gift_card():
    raise AssertionError("never runs")


def test_reads_the_cart():
    cart = None
    cart.items()


@pytest.mark.xfail(reason="known rounding bug")
def test_rounds_half_even():
    assert round(2.5) == 3


@pytest.mark.xfail(reason="was fixed", strict=True)
def test_unexpectedly_passes():
    pass


@pytest.mark.parametrize("currency", ["EUR", "JPY", "a::b.c[d]"])
def test_formats(currency):
    assert currency != "JPY"


class TestPayments:
    def test_charges_the_card(self):
        pass

    class TestRefunds:
        def test_refunds_the_card(self):
            assert "refunded" == "pending"


class LegacyTest(unittest.TestCase):
    def test_from_unittest(self):
        self.assertEqual(1, 1)


@pytest.fixture
def broken_setup():
    raise RuntimeError("no database")


@pytest.fixture
def broken_teardown():
    yield
    raise RuntimeError("couldn't drop the database")


def test_with_broken_setup(broken_setup):
    pass


def test_passes_then_breaks_in_teardown(broken_teardown):
    pass


def test_fails_then_breaks_in_teardown(broken_teardown):
    assert 1 == 2


@pytest.mark.flaky(reruns=2)
def test_flakes_once():
    assert attempt("once") == 2


@pytest.mark.flaky(reruns=2)
def test_flakes_twice():
    assert attempt("twice") == 3


@pytest.mark.flaky(reruns=2)
def test_fails_every_attempt():
    assert attempt("never") == 0


@pytest.mark.flaky(reruns=1)
def test_flakes_in_teardown(broken_teardown_once):
    pass


@pytest.fixture
def broken_teardown_once():
    yield
    if attempt("teardown") == 1:
        raise RuntimeError("couldn't drop the database")


def test_with_subtests(subtests):
    for size in ("small", "large"):
        with subtests.test("ships", size=size):
            assert size == "small"
