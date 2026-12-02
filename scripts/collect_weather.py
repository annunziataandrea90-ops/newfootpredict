import os
import csv
import json
import time
import math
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
LEAGUE_ID = int(os.environ.get("LEAGUE_ID", "39"))
SEASON = 2024

LEAGUES = {
    135: ("Serie A", "IT"),
    39: ("Premier League", "GB"),
    78: ("Bundesliga", "DE"),
    140: ("La Liga", "ES"),
    61: ("Ligue 1", "FR"),
    88: ("Eredivisie", "NL")
}

LEAGUE, COUNTRY = LEAGUES[LEAGUE_ID]

FOOTBALL = "https://v3.football.api-sports.io/fixtures"
WEATHER = "https://previous-runs-api.open-meteo.com/v1/forecast"

CITY_COORDINATES = {

    "IT": {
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
    },

    "GB": {
        "london": (51.5074, -0.1278),
        "manchester": (53.4808, -2.2426),
        "liverpool": (53.4084, -2.9916),
        "birmingham": (52.4862, -1.8904),
        "newcastle": (54.9783, -1.6178),
        "newcastleupontyne": (54.9783, -1.6178),
        "brighton": (50.8225, -0.1372),
        "brightonandhove": (50.8225, -0.1372),
        "falmer": (50.8620, -0.0840),
        "bournemouth": (50.7192, -1.8808),
        "wolverhampton": (52.5870, -2.1288),
        "nottingham": (52.9548, -1.1581),
        "leicester": (52.6369, -1.1398),
        "ipswich": (52.0567, 1.1482),
        "southampton": (50.9097, -1.4044),
        "brentford": (51.4880, -0.3070),
        "fulham": (51.4820, -0.1950),
        "chelsea": (51.4875, -0.1687),
        "tottenham": (51.6043, -0.0660),
        "croydon": (51.3762, -0.0982),
        "southnorwood": (51.3980, -0.0760),
        "stratford": (51.5413, -0.0030),
        "trafford": (53.4631, -2.2913),
        "oldtrafford": (53.4631, -2.2913),
        "westbridgford": (52.9290, -1.1270)
    },

    "DE": {
        "munchen": (48.1351, 11.5820),
        "munich": (48.1351, 11.5820),
        "dortmund": (51.5136, 7.4653),
        "leverkusen": (51.0459, 7.0192),
        "leipzig": (51.3397, 12.3731),
        "frankfurt": (50.1109, 8.6821),
        "frankfurtammain": (50.1109, 8.6821),
        "stuttgart": (48.7758, 9.1829),
        "wolfsburg": (52.4227, 10.7865),
        "bremen": (53.0793, 8.8017),
        "freiburg": (47.9990, 7.8421),
        "freiburgimbreisgau": (47.9990, 7.8421),
        "mainz": (49.9929, 8.2473),
        "augsburg": (48.3705, 10.8978),
        "monchengladbach": (51.1805, 6.4428),
        "berlin": (52.5200, 13.4050),
        "kopenick": (52.4460, 13.5780),
        "bochum": (51.4818, 7.2162),
        "heidenheim": (48.6766, 10.1547),
        "heidenheimanderbrenz": (48.6766, 10.1547),
        "sinsheim": (49.2529, 8.8770),
        "hoffenheim": (49.2710, 8.8440),
        "kiel": (54.3233, 10.1228),
        "hamburg": (53.5511, 9.9937)
    },

    "ES": {
        "madrid": (40.4168, -3.7038),
        "barcelona": (41.3874, 2.1686),
        "bilbao": (43.2630, -2.9350),
        "sevilla": (37.3891, -5.9845),
        "seville": (37.3891, -5.9845),
        "valencia": (39.4699, -0.3763),
        "villarreal": (39.9383, -0.1009),
        "vilareal": (39.9383, -0.1009),
        "donostia": (43.3183, -1.9812),
        "sansebastian": (43.3183, -1.9812),
        "donostiasansebastian": (43.3183, -1.9812),
        "girona": (41.9794, 2.8214),
        "getafe": (40.3083, -3.7327),
        "leganes": (40.3272, -3.7635),
        "pamplona": (42.8125, -1.6458),
        "irunea": (42.8125, -1.6458),
        "iruna": (42.8125, -1.6458),
        "vigo": (42.2406, -8.7207),
        "valladolid": (41.6523, -4.7245),
        "vitoria": (42.8467, -2.6716),
        "vitoriagasteiz": (42.8467, -2.6716),
        "laspalmas": (28.1235, -15.4363),
        "laspalmasdegrancanaria": (28.1235, -15.4363),
        "palmademallorca": (39.5696, 2.6502),
        "palma": (39.5696, 2.6502),
        "cornelladellobregat": (41.3557, 2.0706),
        "elpratdellobregat": (41.3278, 2.0947),
        "cornellaelprat": (41.3470, 2.0750),
        "montjuic": (41.3640, 2.1550)
    },

    "FR": {
        "paris": (48.8566, 2.3522),
        "marseille": (43.2965, 5.3698),
        "lyon": (45.7640, 4.8357),
        "decinescharpieu": (45.7680, 4.9590),
        "decines": (45.7680, 4.9590),
        "lille": (50.6292, 3.0573),
        "villeneuvedascq": (50.6230, 3.1450),
        "nice": (43.7102, 7.2620),
        "monaco": (43.7384, 7.4246),
        "rennes": (48.1173, -1.6778),
        "lens": (50.4322, 2.8279),
        "nantes": (47.2184, -1.5536),
        "toulouse": (43.6047, 1.4442),
        "brest": (48.3904, -4.4861),
        "reims": (49.2583, 4.0317),
        "montpellier": (43.6108, 3.8767),
        "strasbourg": (48.5734, 7.7521),
        "lehavre": (49.4944, 0.1079),
        "angers": (47.4784, -0.5632),
        "auxerre": (47.7982, 3.5738),
        "saintetienne": (45.4397, 4.3872),
        "stetienne": (45.4397, 4.3872)
    },

    "NL": {
        "amsterdam": (52.3676, 4.9041),
        "rotterdam": (51.9244, 4.4777),
        "eindhoven": (51.4416, 5.4697),
        "alkmaar": (52.6324, 4.7534),
        "utrecht": (52.0907, 5.1214),
        "enschede": (52.2215, 6.8937),
        "nijmegen": (51.8126, 5.8372),
        "heerenveen": (52.9599, 5.9240),
        "groningen": (53.2194, 6.5665),
        "zwolle": (52.5168, 6.0830),
        "almelo": (52.3560, 6.6620),
        "almere": (52.3508, 5.2647),
        "deventer": (52.2661, 6.1552),
        "sittard": (50.9983, 5.8690),
        "waalwijk": (51.6820, 5.0700),
        "breda": (51.5719, 4.7683),
        "tilburg": (51.5555, 5.0913)
    }
}

VARIABLES = [
    "temperature_2m",
    "relative_humidity_2m",
    "precipitation",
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
MAX_WEATHER_CALLS = 500
MAX_FOOTBALL_CALLS = 4


def normalize(value):

    value = str(value or "").strip()

    if "," in value:
        value = value.split(",", 1)[0].strip()

    value = unicodedata.normalize(
        "NFKD", value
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

        if source == "weather":
            if calls["weather"] >= MAX_WEATHER_CALLS:
                raise RuntimeError("Limite richieste meteo raggiunto")

        if source == "football":
            if calls["football"] >= MAX_FOOTBALL_CALLS:
                raise RuntimeError("Limite richieste football raggiunto")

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


def valid_number(value):

    try:

        number = float(value)

        if math.isfinite(number):
            return number

    except (ValueError, TypeError):
        pass

    return None


def save_results():

    if rows:

        fields = sorted({
            field
            for row in rows
            for field in row
        })

        temporary = OUTPUT / "weather_matches.tmp"

        with temporary.open(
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

        temporary.replace(
            OUTPUT / "weather_matches.csv"
        )

    counts = Counter(
        row.get("weather_status", "pending")
        for row in rows
    )

    complete = counts.get("complete", 0)

    report = {
        "league": LEAGUE,
        "league_id": LEAGUE_ID,
        "country": COUNTRY,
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
        "variables": VARIABLES,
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
    print("Campionato:", LEAGUE)
    print("Stagione:", SEASON)
    print("Modalita:", MODE)

    if not KEY:

        raise RuntimeError(
            "Secret API_FOOTBALL_KEY mancante"
        )

    if MODE not in ("test", "full"):

        raise RuntimeError(
            "Modalita non valida"
        )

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
            "league": LEAGUE,
            "league_id": LEAGUE_ID,
            "season": SEASON,
            "country": COUNTRY,
            "kickoff_utc": fixture["date"],
            "venue_id": venue.get("id"),
            "venue": venue.get("name"),
            "city": venue.get("city"),
            "home": item["teams"]["home"]["name"],
            "away": item["teams"]["away"]["name"],
            "home_team_id": item["teams"]["home"]["id"],
            "away_team_id": item["teams"]["away"]["id"],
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

    unknown_cities = Counter()

    for row in rows:

        city = row["city"]

        coords = CITY_COORDINATES.get(
            COUNTRY, {}
        ).get(normalize(city))

        if coords is None:

            row["weather_status"] = (
                "missing_coordinates"
            )

            unknown_cities[str(city)] += 1

            errors.append({
                "stage": "coordinates",
                "fixture_id": row["fixture_id"],
                "city": city,
                "venue": row["venue"],
                "error": "Coordinate non disponibili"
            })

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
        "Citta non riconosciute:",
        dict(unknown_cities)
    )

    print(
        "Partite con coordinate:",
        sum(
            "latitude" in row
            for row in rows
        )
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

        if calls["weather"] >= MAX_WEATHER_CALLS:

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

                    value = valid_number(value)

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
                "stage": "weather",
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
                "stage": "weather",
                "group": str(group),
                "error": str(error)
            })

            print(
                "ERRORE METEO:",
                str(error)
            )

        report = save_results()

        print(
            "Gruppo", number, "/", len(groups),
            "| Complete:", report["weather_complete"],
            "/", len(rows),
            "| Chiamate meteo:", calls["weather"]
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
    print("Campionato:", LEAGUE)
    print("Copertura:", report["coverage_pct"], "%")
