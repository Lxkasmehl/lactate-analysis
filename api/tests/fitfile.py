"""A tiny FIT encoder for tests: synthetic activities with laps, no real data."""
import datetime as dt
import struct

FIT_EPOCH = 631065600  # 1989-12-31 00:00 UTC

_CRC_TABLE = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
              0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400]


def crc(data: bytes, value: int = 0) -> int:
    for byte in data:
        tmp = _CRC_TABLE[value & 0xF]
        value = (value >> 4) & 0x0FFF
        value = value ^ tmp ^ _CRC_TABLE[byte & 0xF]
        tmp = _CRC_TABLE[value & 0xF]
        value = (value >> 4) & 0x0FFF
        value = value ^ tmp ^ _CRC_TABLE[(byte >> 4) & 0xF]
    return value


# (field number, struct format, FIT base type)
FIELDS = {
    0: [(0, "B", 0x00)],                                                   # file_id: type
    19: [(2, "I", 0x86), (3, "i", 0x85), (4, "i", 0x85), (7, "I", 0x86),   # lap: start_time, lat, long,
         (8, "I", 0x86), (9, "I", 0x86), (15, "B", 0x02)],                 # elapsed, timer, distance, avg HR
    18: [(2, "I", 0x86), (3, "i", 0x85), (4, "i", 0x85), (5, "B", 0x00)],  # session: start_time, lat, long, sport
    34: [(253, "I", 0x86), (5, "I", 0x86)],                                # activity: timestamp, local_timestamp
}
INVALID = {"I": 0xFFFFFFFF, "i": 0x7FFFFFFF, "B": 0xFF}


def _ts(t: dt.datetime) -> int:
    return int(t.timestamp()) - FIT_EPOCH


def _semi(deg: float) -> int:
    return round(deg * 2**31 / 180)


def activity(laps: list[tuple[float, float, int | None]], start: dt.datetime, position=(48.14, 11.58),
             local_offset_s: int | None = 3600) -> bytes:
    """laps: (distance m, seconds, avg HR). position None = indoor (no GPS)."""
    body = b""
    local = {}

    def record(gnum: int, values: list):
        nonlocal body
        fields = FIELDS[gnum]
        if gnum not in local:
            local[gnum] = len(local)
            body += bytes([0x40 | local[gnum], 0, 0]) + struct.pack("<HB", gnum, len(fields))
            for num, fmt, base in fields:
                body += bytes([num, struct.calcsize(fmt), base])
        body += bytes([local[gnum]])
        for (_, fmt, _), v in zip(fields, values):
            body += struct.pack("<" + fmt, INVALID[fmt] if v is None else v)

    lat, lon = (_semi(position[0]), _semi(position[1])) if position else (None, None)
    record(0, [4])
    t = start
    for i, (dist, secs, hr) in enumerate(laps):
        record(19, [_ts(t), lat if i == 0 else None, lon if i == 0 else None,
                    round(secs * 1000), round(secs * 1000), round(dist * 100), hr])
        t += dt.timedelta(seconds=secs)
    record(18, [_ts(start), lat, lon, 1])
    record(34, [_ts(t), None if local_offset_s is None else _ts(t) + local_offset_s])
    header = struct.pack("<BBHI4s", 14, 0x20, 2132, len(body), b".FIT")
    header += struct.pack("<H", crc(header))
    data = header + body
    return data + struct.pack("<H", crc(data))
