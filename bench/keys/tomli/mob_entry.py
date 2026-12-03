# MobBench task tomli: the function Mob's gate calls for each recorded input.
# Each input is [op, document]. The output records every value with its type,
# and for invalid TOML the error's message and position, so a change cannot
# turn one type into another or move an error without being refused.
import datetime
import decimal
import io
import math
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "src"))
import tomli  # noqa: E402


def typed(value):
    if isinstance(value, dict):
        return {key: typed(v) for key, v in value.items()}
    if isinstance(value, list):
        return [typed(v) for v in value]
    if isinstance(value, bool):
        return ["bool", value]
    if isinstance(value, int):
        return ["int", str(value)]
    if isinstance(value, float):
        return ["float", "nan" if math.isnan(value) else repr(value)]
    if isinstance(value, decimal.Decimal):
        return ["decimal", str(value)]
    if isinstance(value, str):
        return ["str", value]
    if isinstance(value, (datetime.datetime, datetime.time)):
        offset = value.utcoffset() if isinstance(value, datetime.datetime) else None
        return [type(value).__name__, value.isoformat(), None if value.tzinfo is None else str(offset)]
    if isinstance(value, datetime.date):
        return ["date", value.isoformat()]
    return ["other", type(value).__name__, repr(value)]


def run(op, document):
    try:
        if op == "loads":
            return ["ok", typed(tomli.loads(document))]
        if op == "decimal":
            return ["ok", typed(tomli.loads(document, parse_float=decimal.Decimal))]
        if op == "load":
            return ["ok", typed(tomli.load(io.BytesIO(document.encode("utf-8", "surrogatepass"))))]
        raise ValueError(f"unknown op {op}")
    except tomli.TOMLDecodeError as error:
        return ["error", type(error).__name__, error.msg, error.pos, error.lineno, error.colno, str(error)]
    except Exception as error:  # noqa: BLE001
        return ["exception", type(error).__name__, str(error)]
