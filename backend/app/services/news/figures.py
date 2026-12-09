"""Verified data figures for the club's own news articles.

A figure is a small two-way table: one value (with its unit) for every pair of an X category and a Z series, for
example benchmark scores per model (X) and per task (Z). It is drawn as interactive 3D bars only because both
dimensions matter; a single series is a table or flat chart, so it is refused here. A figure is never generated or
estimated: a club editor enters numbers taken from a named, linked source, and the article page shows that source,
the units and the full table beside the 3D view.

Collected (syndicated) articles never carry a figure: no feed supplies verified structured data.
"""

import math
from typing import Any

from pydantic import Field, ValidationError, field_validator, model_validator

from app.services.content.common import plain_text
from app.services.content.schemas import Strict
from app.services.news.categories import safe_news_url

MAX_X = 12
MAX_Z = 8
MAX_VALUE = 1e12


def _label(value: str) -> str:
    text = plain_text(str(value or ""), 80)
    if not text:
        raise ValueError("Enter a label.")
    return text


def _categories(value: list[str]) -> list[str]:
    cleaned = [plain_text(str(item or ""), 40) for item in value]
    if any(not item for item in cleaned):
        raise ValueError("Every category needs a name.")
    if len({item.lower() for item in cleaned}) != len(cleaned):
        raise ValueError("Category names must be different.")
    return cleaned


class FigureSource(Strict):
    name: str = Field(min_length=1, max_length=120)
    url: str = Field(min_length=1, max_length=2000)

    _name = field_validator("name")(_label)

    @field_validator("url")
    @classmethod
    def public_url(cls, value: str) -> str:
        safe = safe_news_url(value)
        if not safe:
            raise ValueError("The source needs a public HTTPS link.")
        return safe


class FigureAxis(Strict):
    label: str = Field(min_length=1, max_length=80)
    categories: list[str]

    _label = field_validator("label")(_label)
    _categories = field_validator("categories")(_categories)


class FigureValue(Strict):
    label: str = Field(min_length=1, max_length=80)
    unit: str = Field(default="", max_length=30)

    _label = field_validator("label")(_label)

    @field_validator("unit")
    @classmethod
    def clean_unit(cls, value: str) -> str:
        return plain_text(value or "", 30)


class FigureIn(Strict):
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=400)
    source: FigureSource
    x: FigureAxis
    z: FigureAxis
    value: FigureValue
    values: list[list[float]]

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        text = plain_text(value, 160)
        if not text:
            raise ValueError("Enter a title.")
        return text

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str) -> str:
        return plain_text(value or "", 400)

    @model_validator(mode="after")
    def shape(self) -> "FigureIn":
        columns, series = len(self.x.categories), len(self.z.categories)
        if not 2 <= columns <= MAX_X:
            raise ValueError(f"The X axis needs 2 to {MAX_X} categories.")
        if not 2 <= series <= MAX_Z:
            raise ValueError(f"The Z axis needs 2 to {MAX_Z} series: with one series a flat chart explains the data better.")
        if len(self.values) != series or any(len(row) != columns for row in self.values):
            raise ValueError(f"Values need one row per Z series ({series}) with one number per X category ({columns}).")
        for row in self.values:
            for number in row:
                if not math.isfinite(number) or number < 0 or number > MAX_VALUE:
                    raise ValueError("Values must be numbers from 0 up to 10^12.")
        return self


def public_figure(raw: Any) -> dict | None:
    """The stored figure as the page receives it, or None when there is none or it no longer validates."""
    if not isinstance(raw, dict):
        return None
    try:
        return FigureIn.model_validate(raw).model_dump()
    except ValidationError:
        return None
