               'location_precision': 'city_proxy', 'forecast_lead_hours': 24,
               'interrupted': interrupted, 'errors': len(errors)}
    (output / 'report.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
    (output / 'errors.json').write_text(json.dumps(errors, indent=2), encoding='utf-8')
    return summary

try:
    print('Campionato:', LEAGUE, '| Modalita:', MODE)
    if COUNTRY not in CITY_COORDINATES:
        raise StopDownload('Coordinate di questo campionato non ancora predisposte. Selezionare 135.')
    if not KEY:
        raise StopDownload('Secret API_FOOTBALL_KEY assente')
    data = request_json(FOOTBALL, {'league': LEAGUE_ID, 'season': SEASON,
                                 'timezone': 'UTC'}, 'football',
                        {'x-apisports-key': KEY})
    seen = set()
    for item in data.get('response', []):
        fixture = item['fixture']
        if fixture['status']['short'] != 'FT' or fixture['id'] in seen:
            continue
        seen.add(fixture['id'])
        venue = fixture.get('venue') or {}
        rows.append({'fixture_id': fixture['id'], 'league': LEAGUE,
                     'league_id': LEAGUE_ID, 'season': SEASON,
                     'kickoff_utc': fixture['date'], 'venue_id': venue.get('id'),
                     'venue': venue.get('name'), 'city': venue.get('city'),
                     'home': item['teams']['home']['name'],
                     'away': item['teams']['away']['name'],
                     'home_goals': item['goals']['home'],
                     'away_goals': item['goals']['away'], 'weather_status': 'pending'})
    rows.sort(key=lambda r: (kickoff(r), r['fixture_id']), reverse=True)
    if MODE == 'test':
        rows = rows[:10]
    print('Partite selezionate:', len(rows))
    if not rows:
        raise StopDownload('Nessuna partita disponibile')
    for row in rows:
        city = row['city']
        coords = CITY_COORDINATES[COUNTRY].get(normalize(city))
        if coords is None:
            row['weather_status'] = 'missing_coordinates' if city else 'missing_city'
            errors.append({'stage': 'coordinates', 'city': city,
                           'fixture_id': row['fixture_id'], 'error': 'City not in mapping'})
            continue
        lat, lon = coords
        row.update(latitude=lat, longitude=lon, location_precision='city_proxy',
                   coordinate_source='static_city_mapping')
        dt = kickoff(row)
        groups[(lat, lon, dt.year, dt.month)].append(row)
    save_progress()
    print('Gruppi meteo:', len(groups))
    for number, (group, matches) in enumerate(groups.items(), 1):
        lat, lon, year, month = group
        dates = [kickoff(r).date() for r in matches]
        try:
            weather = request_json(WEATHER, {
                'latitude': lat, 'longitude': lon,
                'start_date': min(dates).isoformat(), 'end_date': max(dates).isoformat(),
                'hourly': ','.join(HOURLY), 'timezone': 'GMT',
                'temperature_unit': 'celsius', 'wind_speed_unit': 'kmh',
                'precipitation_unit': 'mm'}, 'weather')
            hourly = weather.get('hourly', {})
            lookup = {t[:16]: i for i, t in enumerate(hourly.get('time', []))}
            for row in matches:
                target = kickoff(row).replace(minute=0, second=0, microsecond=0)
                row.update(weather_valid_time_utc=target.isoformat(), weather_lead_hours=24,
                           weather_source='Open-Meteo Previous Runs API')
                idx = lookup.get(target.strftime('%Y-%m-%dT%H:%M'))
                if idx is None:
                    row['weather_status'] = 'missing_hour'
                    continue
                valid = 0
                for variable in VARIABLES:
                    series = hourly.get(variable + '_previous_day1') or []
                    value = series[idx] if idx < len(series) else None
                    row[variable] = value
                    valid += int(value is not None)
                row['weather_status'] = ('complete' if valid == len(VARIABLES)
                                         else 'partial' if valid else 'missing')
        except StopDownload:
            raise
        except Exception as e:
            for row in matches:
                row['weather_status'] = 'download_error'
            errors.append({'stage': 'weather', 'group': str(group), 'error': str(e)})
            print('ERRORE:', str(e))
        summary = save_progress()
        print('Gruppo', number, '/', len(groups), '| Partite:', len(matches),
              '| Complete totali:', summary['weather_complete'])
except Exception as e:
    interrupted = True
    errors.append({'stage': 'execution', 'error': str(e)})
    print('ACQUISIZIONE INTERROTTA:', str(e))
finally:
    for row in rows:
        if row['weather_status'] == 'pending':
            row['weather_status'] = 'not_processed'
    summary = save_progress()
    (output / 'SOURCE.txt').write_text(
        'Weather data: Open-Meteo https://open-meteo.com/\nCC BY 4.0\n'
        'Coordinates: approximate city centres, not stadiums.\n'
        'Historical forecasts: previous_day1; nominal lead relative to valid hour.\n',
        encoding='utf-8')
    print('\n=== RIEPILOGO ===')
    print(json.dumps(summary, indent=2))
if interrupted or not summary['weather_complete']:
    raise SystemExit('Acquisizione interrotta o nessuna partita con meteo completo')
if summary['coverage_pct'] < 100:
    print('ATTENZIONE: copertura parziale, consultare report.json ed errors.json')
