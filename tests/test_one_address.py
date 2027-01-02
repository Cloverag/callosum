"""What counts as one e-mail address, when a seat is saved and again before a mail is sent."""

import pytest

from meridian.board_members import is_one_address


@pytest.mark.parametrize("text", ["ana@lumen.example", "a.b+c@x", "zoë@lumen.example"])
def test_one_address(text):
    assert is_one_address(text)


@pytest.mark.parametrize("text", [
    "", "ana", "@x", "ana@", "a@b@c", "a@x, b@x", "a@x;b@x", "Ana <a@x>", "a@x\nBcc: b@x", "a b@x", '"a"@x', pytest.param("!" * 100_000, id="long"),
])
def test_not_one_address(text):
    assert not is_one_address(text)
