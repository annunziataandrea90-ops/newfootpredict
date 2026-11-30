import os
import csv
import json
import time
import traceback
import unicodedata
import urllib.request
import urllib.parse
import urllib.error

from pathlib import Path
from collections import Counter, defaultdict
from datetime import datetime, timezone

OUTPUT = Path("weather-data")
OUTPUT.mkdir(exist_ok=True)

KEY = os.environ.get("API_FOOTBALL_KEY", "")
MODE = os.environ.get("MODE", "test")
LEAGUE_ID = int(os.environ.get("LEAGUE_ID", "135"))
SEASON = 2024

FOOTBALL = "https://v3.football.api-sports.io/fixtures"
WEATHER = "https://previous-runs-api.open-meteo.com/v1/forecast"

COORDINATES = {
    "roma": (41.9028, 12.4964),
    "rome": (41.9028, 12.4964),
    "milano": (45.4642, 9.1900),
    "milan": (45.4642, 9.1900),
    "napoli": (40.8518, 14.2681),
    "naples": (40.8518, 14.2681),
    "torino": (45.0703, 7.6869),
    "turin": (45.0703, 7.6869),
    "bergamo": (45.6983, 9.6773),
    "bologna": (44.4949, 11.3426),
    "udine": (46.0711, 13.2346),
    "venezia": (45.4408, 12.3155),
    "venice": (45.4408, 12.3155),
    "empoli": (43.7170, 10.9476),
    "como": (45.8081, 9.0852),
    "monza": (45.5845, 9.2744),
    "parma": (44.8015, 10.3279),
    "genova": (44.4056, 8.9463),
    "genoa": (44.4056, 8.9463),
    "firenze": (43.7696, 11.2558),
    "florence": (43.7696, 11.2558),
    "cagliari": (39.2238, 9.1217),
    "lecce": (40.3515, 18.1750),
    "verona": (45.4384, 10.9916)
}

VARIABLES = [
    "temperature_2m",
    "relative_humidity_2m",
    "precipitation",
    "rain",
    "snowfall",
    "wind_speed_10m"
]

HOURLY = [
    variable + "_previous_day1"
    for variable in VARIABLES
]

rows = []
errors = []
calls = Counter()
groups = defaultdict(list)

START = time.monotonic()
MAX_SECONDS = 150 * 60


def normalize(value):

    value = unicodedata.normalize(
        "NFKD", str(value or "")
    )

    return "".join(
        c for c in value
        if not unicodedata.combining(c)
        and c.isalnum()
    ).casefold()


def kickoff(row):

    return datetime.fromisoformat(
        row["kickoff_utc"].replace("Z", "+00:00")
    ).astimezone(timezone.utc)


def request_json(url, params, source, headers=None):

    max_attempts = 4

    for attempt in range(1, max_attempts + 1):

        if time.monotonic() - START >= MAX_SECONDS:
            raise RuntimeError("Limite interno raggiunto")

        if source == "weather" and calls["weather"] >= 500:
            raise RuntimeError("Limite richieste raggiunto")

        calls[source] += 1

        request = urllib.request.Request(
            url + "?" + urllib.parse.urlencode(params),
            headers=headers or {
                "User-Agent": "FootPredict Research"
            }
        )

        try:

            with urllib.request.urlopen(
                request, timeout=40
            ) as response:

                data = json.load(response)

            if data.get("error") or data.get("errors"):

                raise RuntimeError(
                    str(
                        data.get("reason")
                        or data.get("errors")
                    )
                )

            return data

        except urllib.error.HTTPError as error:

            if error.code == 429:
                raise

            if error.code not in (
                408, 500, 502, 503, 504
            ):
                raise

            if attempt == max_attempts:
                raise

            print(
                "HTTP ERROR:",
                error.code,
                "| Tentativo:",
                attempt,
                "/",
                max_attempts
            )

        except (
            urllib.error.URLError,
            TimeoutError,
            ConnectionError
        ) as error:

            if attempt == max_attempts:
                raise

            print(
                "ERRORE CONNESSIONE:",
                str(error),
                "| Tentativo:",
                attempt,
                "/",
                max_attempts
            )

        delay = 5 * (2 ** (attempt - 1))

        print(
            "Nuovo tentativo tra",
            delay,
            "secondi"
        )

        time.sleep(delay)


def save_results():

    if rows:

        fields = sorted({
            field
            for row in rows
            for field in row
        })

        with open(
            OUTPUT / "weather_matches.csv",
            "w",
            newline="",
            encoding="utf-8"
        ) as file:

            writer = csv.DictWriter(
                file,
                fieldnames=fields
            )

            writer.writeheader()
            writer.writerows(rows)

    counts = Counter(
        row.get("weather_status", "pending")
        for row in rows
    )

    complete = counts.get("complete", 0)

    report = {
        "league": "Serie A",
        "league_id": LEAGUE_ID,
        "season": SEASON,
        "mode": MODE,
        "matches": len(rows),
        "weather_complete": complete,
        "coverage_pct": (
            round(100 * complete / len(rows), 2)
            if rows else 0
        ),
        "status_counts": dict(counts),
        "requests": dict(calls),
        "location_precision": "city_proxy",
        "forecast_lead_hours": 24,
        "errors": len(errors)
    }

    (OUTPUT / "report.json").write_text(
        json.dumps(report, indent=2),
        encoding="utf-8"
    )

    (OUTPUT / "errors.json").write_text(
        json.dumps(errors, indent=2),
        encoding="utf-8"
    )

    (OUTPUT / "SOURCE.txt").write_text(
        "Weather data: Open-Meteo\n"
        "https://open-meteo.com/\n"
        "CC BY 4.0\n"
        "Coordinates: approximate city centres.\n"
        "Forecast: previous_day1.\n",
        encoding="utf-8"
    )

    return report


def main():

    print("=== AVVIO FOOTPredict WEATHER ===")
    print("Campionato:", LEAGUE_ID)
    print("Stagione:", SEASON)
    print("Modalita:", MODE)

    if not KEY:

        raise RuntimeError(
            "Secret API_FOOTBALL_KEY mancante"
        )

    print("Secret API-Football presente")

    if LEAGUE_ID != 135:

        raise RuntimeError(
            "Solo Serie A supportata in questa versione"
        )

    if MODE not in ("test", "full"):

        raise RuntimeError("Modalita non valida")

    print("\n=== DOWNLOAD PARTITE ===")

    data = request_json(
        FOOTBALL,
        {
            "league": LEAGUE_ID,
            "season": SEASON,
            "timezone": "UTC"
        },
        "football",
        {"x-apisports-key": KEY}
    )

    seen = set()

    for item in data.get("response", []):

        fixture = item["fixture"]

        if fixture["status"]["short"] != "FT":
            continue

        fixture_id = fixture["id"]

        if fixture_id in seen:
            continue

        seen.add(fixture_id)

        venue = fixture.get("venue") or {}

        rows.append({
            "fixture_id": fixture_id,
            "league": "Serie A",
            "league_id": LEAGUE_ID,
            "season": SEASON,
            "kickoff_utc": fixture["date"],
            "venue_id": venue.get("id"),
            "venue": venue.get("name"),
            "city": venue.get("city"),
            "home": item["teams"]["home"]["name"],
            "away": item["teams"]["away"]["name"],
            "home_goals": item["goals"]["home"],
            "away_goals": item["goals"]["away"],
            "weather_status": "pending"
        })

    rows.sort(
        key=lambda row: (
            kickoff(row),
            row["fixture_id"]
        ),
        reverse=True
    )

    if MODE == "test":

        del rows[10:]

    print("Partite selezionate:", len(rows))

    if not rows:

        raise RuntimeError(
            "Nessuna partita disponibile"
        )

    save_results()

    print("\n=== ASSEGNAZIONE COORDINATE ===")

    for row in rows:

        city = row["city"]

        coords = COORDINATES.get(
            normalize(city)
        )

        if coords is None:

            row["weather_status"] = (
                "missing_coordinates"
            )

            errors.append({
                "fixture_id": row["fixture_id"],
                "city": city,
                "error": "Coordinate non disponibili"
            })

            print("CITTA NON RICONOSCIUTA:", city)
            continue

        latitude, longitude = coords

        row["latitude"] = latitude
        row["longitude"] = longitude
        row["location_precision"] = "city_proxy"
        row["coordinate_source"] = "static_city_mapping"

        dt = kickoff(row)

        groups[
            (
                latitude,
                longitude,
                dt.year,
                dt.month
            )
        ].append(row)

        print(
            "OK:",
            city,
            latitude,
            longitude
        )

    save_results()

    print("\nGruppi meteo:", len(groups))
    print("\n=== DOWNLOAD METEO ===")

    for number, (group, matches) in enumerate(
        groups.items(), start=1
    ):

        if time.monotonic() - START >= MAX_SECONDS:

            errors.append({
                "error": "Limite interno raggiunto"
            })

            break

        if calls["weather"] >= 500:

            errors.append({
                "error": "Limite richieste raggiunto"
            })

            break

        latitude, longitude, year, month = group

        dates = [
            kickoff(row).date()
            for row in matches
        ]

        try:

            weather = request_json(
                WEATHER,
                {
                    "latitude": latitude,
                    "longitude": longitude,
                    "start_date": min(dates).isoformat(),
                    "end_date": max(dates).isoformat(),
                    "hourly": ",".join(HOURLY),
                    "timezone": "GMT",
                    "temperature_unit": "celsius",
                    "wind_speed_unit": "kmh",
                    "precipitation_unit": "mm"
                },
                "weather"
            )

            hourly = weather.get("hourly", {})

            lookup = {
                value[:16]: index
                for index, value in enumerate(
                    hourly.get("time", [])
                )
            }

            for row in matches:

                target = kickoff(row).replace(
                    minute=0,
                    second=0,
                    microsecond=0
                )

                row["weather_valid_time_utc"] = (
                    target.isoformat()
                )

                row["weather_source"] = (
                    "Open-Meteo Previous Runs API"
                )

                row["weather_lead_hours"] = 24

                index = lookup.get(
                    target.strftime("%Y-%m-%dT%H:%M")
                )

                if index is None:

                    row["weather_status"] = "missing_hour"
                    continue

                valid = 0

                for variable in VARIABLES:

                    series = hourly.get(
                        variable + "_previous_day1"
                    ) or []

                    value = (
                        series[index]
                        if index < len(series)
                        else None
                    )

                    row[variable] = value

                    if value is not None:

                        valid += 1

                if valid == len(VARIABLES):

                    row["weather_status"] = "complete"

                elif valid:

                    row["weather_status"] = "partial"

                else:

                    row["weather_status"] = "missing"

        except urllib.error.HTTPError as error:

            for row in matches:

                row["weather_status"] = "download_error"

            errors.append({
                "group": str(group),
                "error": str(error)
            })

            print("ERRORE HTTP:", error.code)

            if error.code == 429:

                print("Limite Open-Meteo raggiunto")
                save_results()
                break

        except Exception as error:

            for row in matches:

                row["weather_status"] = "download_error"

            errors.append({
                "group": str(group),
                "error": str(error)
            })

            print("ERRORE METEO:", str(error))

        report = save_results()

        print(
            "Gruppo", number, "/", len(groups),
            "| Complete:", report["weather_complete"],
            "/", len(rows)
        )

        time.sleep(2)


if __name__ == "__main__":

    failed = False

    try:

        save_results()
        main()

    except Exception as error:

        failed = True

        errors.append({
            "stage": "execution",
            "error": str(error)
        })

        print("\nERRORE FATALE:", str(error))
        traceback.print_exc()

    finally:

        for row in rows:

            if row["weather_status"] == "pending":

                row["weather_status"] = "not_processed"

        report = save_results()

        print("\n=== RIEPILOGO FINALE ===")
        print(json.dumps(report, indent=2))

    if failed or report["weather_complete"] == 0:

        raise SystemExit(1)

    print("\nACQUISIZIONE TERMINATA")
    print("Copertura:", report["coverage_pct"], "%")
