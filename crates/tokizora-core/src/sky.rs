//! Moon and sun for a chosen city, worked out on the device: no location permission, no network.
//! Moon phases after Meeus, *Astronomical Algorithms* ch. 49; the sun after NOAA's solar calculator.

use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan};
use serde::{Deserialize, Serialize};

use crate::engine::TokizoraEngine;
use crate::model::CoreError;

/// Longest range asked for at once (a year view).
const MAX_DAYS: i32 = 400;
/// The sun counts as up from here: half its own width and the bending of light at the horizon.
pub const HORIZON: f64 = -0.833;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct City {
    pub id: &'static str,
    pub name: &'static str,
    pub country: &'static str,
    pub tz: &'static str,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MoonPhase {
    New,
    WaxingCrescent,
    FirstQuarter,
    WaxingGibbous,
    Full,
    WaningGibbous,
    LastQuarter,
    WaningCrescent,
}

impl MoonPhase {
    const ALL: [(Self, &'static str); 8] = [
        (Self::New, "New moon"),
        (Self::WaxingCrescent, "Waxing crescent"),
        (Self::FirstQuarter, "First quarter"),
        (Self::WaxingGibbous, "Waxing gibbous"),
        (Self::Full, "Full moon"),
        (Self::WaningGibbous, "Waning gibbous"),
        (Self::LastQuarter, "Last quarter"),
        (Self::WaningCrescent, "Waning crescent"),
    ];
}

/// The moon on one day. The four named phases fall on the day they happen on; the others fill the time
/// between.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Moon {
    pub phase: MoonPhase,
    pub name: String,
    /// Lit share of the disc at noon, 0 to 1.
    pub lit: f64,
    /// The lit side grows.
    pub is_waxing: bool,
}

/// Sun and moon for one day in one city. Times are in the city's zone; a sun that does not rise or set
/// that day leaves them out.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkyDay {
    pub date: String,
    pub moon: Moon,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sunrise_utc: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sunset_utc: Option<String>,
    /// `06:47`, or `6:47 AM` with a 12-hour clock.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sunrise_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sunset_label: Option<String>,
    /// `Up all day` or `Down all day` when there is neither.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub polar: Option<String>,
    /// Stretches of special light, in order. Some are missing far north or south.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bands: Vec<LightBand>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Light {
    /// The last and first faint light: the sun is 12 to 18 degrees below the horizon.
    Astronomical,
    /// 4 to 6 degrees below.
    Blue,
    /// From 6 degrees above to 4 below, or to the horizon if the preferences say so.
    Golden,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LightBand {
    pub kind: Light,
    /// `Golden hour`
    pub name: String,
    pub is_morning: bool,
    pub start_utc: String,
    pub end_utc: String,
    pub start_label: String,
    pub end_label: String,
}

/// How light it is at a minute of the day: 0 at night, 1 in full day.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LightStop {
    pub min: u16,
    pub light: f64,
}

/// Whether a city's clocks show what `tz` shows, so its sun belongs on that timeline.
fn same_clock(city: &City, day: Date, tz: &TimeZone) -> bool {
    let offset = |tz: TimeZone| day.at(12, 0, 0, 0).to_zoned(tz).map(|z| z.offset()).ok();
    TimeZone::get(city.tz).is_ok_and(|own| offset(own) == offset(tz.clone()))
}

pub fn city(id: &str) -> Option<&'static City> {
    CITIES.iter().find(|c| c.id == id)
}

// ---------------------------------------------------------------------------
// The sun

fn julian_day(ms: i64) -> f64 {
    ms as f64 / 86_400_000.0 + 2_440_587.5
}

/// Declination (radians) and equation of time (minutes) at a moment.
fn sun_at(ms: i64) -> (f64, f64) {
    let t = (julian_day(ms) - 2_451_545.0) / 36_525.0;
    let mean_long = (280.46646 + t * (36000.76983 + t * 0.0003032)).rem_euclid(360.0).to_radians();
    let anomaly = (357.52911 + t * (35999.05029 - 0.0001537 * t)).to_radians();
    let ecc = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    let center = anomaly.sin() * (1.914602 - t * (0.004817 + 0.000014 * t))
        + (2.0 * anomaly).sin() * (0.019993 - 0.000101 * t)
        + (3.0 * anomaly).sin() * 0.000289;
    let node = (125.04 - 1934.136 * t).to_radians();
    let apparent = (mean_long.to_degrees() + center - 0.00569 - 0.00478 * node.sin()).to_radians();
    let tilt = 23.0 + (26.0 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60.0) / 60.0 + 0.00256 * node.cos();
    let tilt = tilt.to_radians();
    let declination = (tilt.sin() * apparent.sin()).asin();
    let y = (tilt / 2.0).tan().powi(2);
    let eq = y * (2.0 * mean_long).sin() - 2.0 * ecc * anomaly.sin()
        + 4.0 * ecc * y * anomaly.sin() * (2.0 * mean_long).cos()
        - 0.5 * y * y * (4.0 * mean_long).sin()
        - 1.25 * ecc * ecc * (2.0 * anomaly).sin();
    (declination, 4.0 * eq.to_degrees())
}

/// When the sun stands highest on `date`, in milliseconds.
fn solar_noon(date: Date, lon: f64) -> i64 {
    let midnight = date.to_zoned(TimeZone::UTC).map_or(0, |z| z.timestamp().as_millisecond());
    let mean = midnight + ((720.0 - 4.0 * lon) * 60_000.0) as i64;
    (0..2).fold(mean, |at, _| mean - (sun_at(at).1 * 60_000.0) as i64)
}

/// When the sun's centre passes `degrees` above the horizon on its way up and down on `date`.
/// `None` when it stays on one side all day.
pub(crate) fn sun_passes(city: &City, date: Date, degrees: f64) -> Option<(i64, i64)> {
    let noon = solar_noon(date, city.lon);
    let lat = city.lat.to_radians();
    let pass = |side: f64| -> Option<i64> {
        let mut at = noon;
        for _ in 0..4 {
            let (declination, eq) = sun_at(at);
            let cos = (degrees.to_radians().sin() - lat.sin() * declination.sin()) / (lat.cos() * declination.cos());
            let hour_angle = (-1.0..=1.0).contains(&cos).then(|| cos.acos().to_degrees())?;
            let own_noon = noon + ((sun_at(noon).1 - eq) * 60_000.0) as i64;
            at = own_noon + (side * hour_angle * 4.0 * 60_000.0) as i64;
        }
        Some(at)
    };
    Some((pass(-1.0)?, pass(1.0)?))
}

/// How high the sun's centre stands, in degrees.
pub(crate) fn sun_height(city: &City, ms: i64) -> f64 {
    let (declination, eq) = sun_at(ms);
    let utc_minutes = ms.rem_euclid(86_400_000) as f64 / 60_000.0;
    let hour_angle = ((utc_minutes + eq + 4.0 * city.lon) / 4.0 - 180.0).to_radians();
    let lat = city.lat.to_radians();
    (lat.sin() * declination.sin() + lat.cos() * declination.cos() * hour_angle.cos()).asin().to_degrees()
}

// ---------------------------------------------------------------------------
// The moon

/// The moment of a principal phase. `k` counts lunations since January 2000: whole numbers are new
/// moons, and .25, .5 and .75 the first quarter, full moon and last quarter after them.
fn phase_moment(k: f64) -> i64 {
    let t = k / 1236.85;
    let mean = 2451550.09766 + 29.530588861 * k + t * t * (0.00015437 - t * (0.000000150 - t * 0.00000000073));
    let e = 1.0 - t * (0.002516 + 0.0000074 * t);
    let rad = |base: f64, rate: f64, square: f64| (base + rate * k + square * t * t).to_radians();
    let sun = rad(2.5534, 29.1053567, -0.0000014);
    let moon = rad(201.5643, 385.81693528, 0.0107582);
    let arg = rad(160.7108, 390.67050284, -0.0016118);
    let node = rad(124.7746, -1.56375588, 0.0020672);
    let quarter = (k.rem_euclid(1.0) * 4.0).round() as i64 % 4;
    let sum = |terms: &[(f64, f64)]| terms.iter().map(|(factor, angle)| factor * angle.sin()).sum::<f64>();
    let correction = if quarter % 2 == 0 {
        let (a, b, c, d) = if quarter == 0 { (-0.40720, 0.17241, 0.01608, 0.01039) } else { (-0.40614, 0.17302, 0.01614, 0.01043) };
        let (f, g, h) = if quarter == 0 { (0.00739, -0.00514, 0.00208) } else { (0.00734, -0.00515, 0.00209) };
        sum(&[
            (a, moon),
            (b * e, sun),
            (c, 2.0 * moon),
            (d, 2.0 * arg),
            (f * e, moon - sun),
            (g * e, moon + sun),
            (h * e * e, 2.0 * sun),
            (-0.00111, moon - 2.0 * arg),
            (-0.00057, moon + 2.0 * arg),
            (0.00056 * e, 2.0 * moon + sun),
            (-0.00042, 3.0 * moon),
            (0.00042 * e, sun + 2.0 * arg),
            (0.00038 * e, sun - 2.0 * arg),
            (-0.00024 * e, 2.0 * moon - sun),
            (-0.00017, node),
        ])
    } else {
        let w = 0.00306 - 0.00038 * e * sun.cos() + 0.00026 * moon.cos() - 0.00002 * (moon - sun).cos()
            + 0.00002 * (moon + sun).cos()
            + 0.00002 * (2.0 * arg).cos();
        sum(&[
            (-0.62801, moon),
            (0.17172 * e, sun),
            (-0.01183 * e, moon + sun),
            (0.00862, 2.0 * moon),
            (0.00804, 2.0 * arg),
            (0.00454 * e, moon - sun),
            (0.00204 * e * e, 2.0 * sun),
            (-0.00180, moon - 2.0 * arg),
            (-0.00070, moon + 2.0 * arg),
            (-0.00040, 3.0 * moon),
            (-0.00034 * e, 2.0 * moon - sun),
            (0.00032 * e, sun + 2.0 * arg),
            (0.00032 * e, sun - 2.0 * arg),
            (-0.00028 * e * e, moon + 2.0 * sun),
            (0.00027 * e, 2.0 * moon + sun),
            (-0.00017, node),
        ]) + if quarter == 1 { w } else { -w }
    };
    // The planets' pull, the two largest terms.
    let planets = 0.000325 * rad(299.77, 0.107408, -0.009173).sin() + 0.000165 * rad(251.88, 0.016321, 0.0).sin();
    let year = 2000.0 + k / 12.3685;
    // Dynamical time runs ahead of the clock by about this many seconds (Espenak and Meeus, to 2050).
    let ahead = 62.92 + 0.32217 * (year - 2000.0) + 0.005589 * (year - 2000.0).powi(2);
    ((mean + correction + planets - 2_440_587.5) * 86_400_000.0 - ahead * 1000.0) as i64
}

fn moon_on(date: Date, tz: &TimeZone) -> Moon {
    let start = |d: Date| d.to_zoned(tz.clone()).map_or(0, |z| z.timestamp().as_millisecond());
    let (from, to) = (start(date), start(date.saturating_add(1.day())));
    let noon = (from + to) / 2;
    // The last principal phase that began before the day ended.
    let mut quarter = ((f64::from(date.year()) + f64::from(date.day_of_year()) / 365.25 - 2000.0) * 12.3685 * 4.0).floor() as i64 + 4;
    while phase_moment(quarter as f64 / 4.0) >= to {
        quarter -= 1;
    }
    let last = phase_moment(quarter as f64 / 4.0);
    let is_today = last >= from;
    let index = quarter.rem_euclid(4) as usize * 2 + usize::from(!is_today);
    let (phase, name) = MoonPhase::ALL[index];

    let before = if last > noon { quarter - 1 } else { quarter };
    let (a, b) = (phase_moment(before as f64 / 4.0), phase_moment((before + 1) as f64 / 4.0));
    let turn = (before.rem_euclid(4) as f64 + (noon - a) as f64 / (b - a) as f64) / 4.0;
    let lit = (1.0 - (turn * std::f64::consts::TAU).cos()) / 2.0;
    Moon { phase, name: name.to_string(), lit: (lit * 1000.0).round() / 1000.0, is_waxing: turn < 0.5 }
}

impl TokizoraEngine {
    /// Sun and moon from `start` to `end` in a city, the one in the preferences if none is named.
    /// Empty while no city is chosen.
    pub fn sky(&self, start: &str, end: &str, city_id: Option<&str>) -> Result<Vec<SkyDay>, CoreError> {
        let Some(id) = city_id.or(self.preferences().sky_city.as_deref()) else { return Ok(Vec::new()) };
        let city = city(id).ok_or_else(|| CoreError::InvalidCommand(format!("unknown city: {id}")))?;
        let date = |s: &str| s.trim().parse::<Date>().map_err(|e| CoreError::InvalidDate(format!("{s}: {e}")));
        let (start, end) = (date(start)?, date(end)?);
        let days = start.until(end).map_or(-1, |s| s.get_days());
        if !(0..MAX_DAYS).contains(&days) {
            return Err(CoreError::InvalidTimeRange(format!("{start} to {end}")));
        }
        let tz = TimeZone::get(city.tz).map_err(|e| CoreError::InvalidTimeZone(format!("{}: {e}", city.tz)))?;
        Ok(start.series(1.day()).take_while(|d| *d <= end).map(|d| self.sky_day(city, d, &tz)).collect())
    }

    /// To the nearest minute, as almanacs print it.
    fn sky_time(&self, ms: i64, tz: &TimeZone) -> (String, String) {
        let at = Timestamp::from_millisecond((ms + 30_000).div_euclid(60_000) * 60_000).unwrap_or_default();
        (at.to_string(), self.clock(&at.to_zoned(tz.clone()).strftime("%H:%M").to_string()))
    }

    fn bands(&self, city: &City, date: Date, tz: &TimeZone) -> Vec<LightBand> {
        let low = if self.preferences().golden_above_horizon { 0.0 } else { -4.0 };
        let kinds = [
            (Light::Astronomical, "Astronomical twilight", -18.0, -12.0),
            (Light::Blue, "Blue hour", -6.0, -4.0),
            (Light::Golden, "Golden hour", low, 6.0),
        ];
        let mut found = Vec::new();
        for (kind, name, from, to) in kinds {
            let (below, above) = (sun_passes(city, date, from), sun_passes(city, date, to));
            let spans = match (below, above) {
                (Some(b), Some(a)) => vec![(b.0, a.0, true), (a.1, b.1, false)],
                // The sun stays low all day: one long golden hour.
                (Some(b), None) if sun_height(city, solar_noon(date, city.lon)) < to => vec![(b.0, b.1, true)],
                _ => Vec::new(),
            };
            for (start, end, is_morning) in spans {
                let ((start_utc, start_label), (end_utc, end_label)) = (self.sky_time(start, tz), self.sky_time(end, tz));
                found.push((start, LightBand { kind, name: name.to_string(), is_morning, start_utc, end_utc, start_label, end_label }));
            }
        }
        found.sort_by_key(|(start, _)| *start);
        found.into_iter().map(|(_, band)| band).collect()
    }

    /// Daylight every quarter of an hour from 00:00 to 24:00 on `date` in `view_tz`, for a background
    /// that follows the sky. The city is the one named, else the chosen one, else one in that time
    /// zone, and without any a day from six to six.
    pub fn sky_light(&self, date: &str, view_tz: &str, city_id: Option<&str>) -> Result<Vec<LightStop>, CoreError> {
        let day: Date = date.trim().parse().map_err(|e| CoreError::InvalidDate(format!("{date}: {e}")))?;
        let tz = TimeZone::get(view_tz).map_err(|e| CoreError::InvalidTimeZone(format!("{view_tz}: {e}")))?;
        let place = match city_id {
            Some(id) => Some(city(id).ok_or_else(|| CoreError::InvalidCommand(format!("unknown city: {id}")))?),
            None => {
                let chosen = self.preferences().sky_city.as_deref().and_then(city).filter(|c| same_clock(c, day, &tz));
                chosen.or_else(|| CITIES.iter().find(|c| c.tz == view_tz))
            }
        };
        (0..=96)
            .map(|quarter| {
                let min = quarter * 15;
                let at = day.at(0, 0, 0, 0).saturating_add(i64::from(min).minutes());
                let height = match place {
                    Some(city) => {
                        let z = at.to_zoned(tz.clone()).map_err(|e| CoreError::InvalidDateTime(format!("{at}: {e}")))?;
                        sun_height(city, z.timestamp().as_millisecond())
                    }
                    None => -50.0 * (f64::from(min) / 1440.0 * std::f64::consts::TAU).cos(),
                };
                // Night until the sun is 12 degrees below the horizon, day from 6 above.
                let part = ((height + 12.0) / 18.0).clamp(0.0, 1.0);
                let light = part * part * (3.0 - 2.0 * part);
                Ok(LightStop { min, light: (light * 1000.0).round() / 1000.0 })
            })
            .collect()
    }

    fn sky_day(&self, city: &City, date: Date, tz: &TimeZone) -> SkyDay {
        let sun = sun_passes(city, date, HORIZON);
        let text = |ms: i64| self.sky_time(ms, tz);
        let (rise, set) = (sun.map(|s| text(s.0)), sun.map(|s| text(s.1)));
        let is_up = sun_height(city, solar_noon(date, city.lon)) > HORIZON;
        SkyDay {
            date: date.to_string(),
            moon: moon_on(date, tz),
            bands: self.bands(city, date, tz),
            polar: sun.is_none().then(|| if is_up { "Up all day" } else { "Down all day" }.to_string()),
            sunrise_utc: rise.as_ref().map(|r| r.0.clone()),
            sunset_utc: set.as_ref().map(|s| s.0.clone()),
            sunrise_label: rise.map(|r| r.1),
            sunset_label: set.map(|s| s.1),
        }
    }
}

const fn at(id: &'static str, name: &'static str, country: &'static str, tz: &'static str, lat: f64, lon: f64) -> City {
    City { id, name, country, tz, lat, lon }
}

/// By name within a region, so a picker can show them as they are.
pub const CITIES: &[City] = &[
    at("fukuoka", "Fukuoka", "Japan", "Asia/Tokyo", 33.5904, 130.4017),
    at("hiroshima", "Hiroshima", "Japan", "Asia/Tokyo", 34.3853, 132.4553),
    at("kyoto", "Kyoto", "Japan", "Asia/Tokyo", 35.0116, 135.7681),
    at("nagoya", "Nagoya", "Japan", "Asia/Tokyo", 35.1815, 136.9066),
    at("naha", "Naha", "Japan", "Asia/Tokyo", 26.2124, 127.6809),
    at("osaka", "Osaka", "Japan", "Asia/Tokyo", 34.6937, 135.5023),
    at("sapporo", "Sapporo", "Japan", "Asia/Tokyo", 43.0618, 141.3545),
    at("sendai", "Sendai", "Japan", "Asia/Tokyo", 38.2682, 140.8694),
    at("tokyo", "Tokyo", "Japan", "Asia/Tokyo", 35.6895, 139.6917),
    at("anchorage", "Anchorage", "United States", "America/Anchorage", 61.2181, -149.9003),
    at("atlanta", "Atlanta", "United States", "America/New_York", 33.7490, -84.3880),
    at("austin", "Austin", "United States", "America/Chicago", 30.2672, -97.7431),
    at("boston", "Boston", "United States", "America/New_York", 42.3601, -71.0589),
    at("chicago", "Chicago", "United States", "America/Chicago", 41.8781, -87.6298),
    at("dallas", "Dallas", "United States", "America/Chicago", 32.7767, -96.7970),
    at("denver", "Denver", "United States", "America/Denver", 39.7392, -104.9903),
    at("detroit", "Detroit", "United States", "America/Detroit", 42.3314, -83.0458),
    at("honolulu", "Honolulu", "United States", "Pacific/Honolulu", 21.3069, -157.8583),
    at("houston", "Houston", "United States", "America/Chicago", 29.7604, -95.3698),
    at("las-vegas", "Las Vegas", "United States", "America/Los_Angeles", 36.1699, -115.1398),
    at("los-angeles", "Los Angeles", "United States", "America/Los_Angeles", 34.0522, -118.2437),
    at("miami", "Miami", "United States", "America/New_York", 25.7617, -80.1918),
    at("minneapolis", "Minneapolis", "United States", "America/Chicago", 44.9778, -93.2650),
    at("new-york", "New York", "United States", "America/New_York", 40.7128, -74.0060),
    at("philadelphia", "Philadelphia", "United States", "America/New_York", 39.9526, -75.1652),
    at("phoenix", "Phoenix", "United States", "America/Phoenix", 33.4484, -112.0740),
    at("portland", "Portland", "United States", "America/Los_Angeles", 45.5152, -122.6784),
    at("salt-lake-city", "Salt Lake City", "United States", "America/Denver", 40.7608, -111.8910),
    at("san-diego", "San Diego", "United States", "America/Los_Angeles", 32.7157, -117.1611),
    at("san-francisco", "San Francisco", "United States", "America/Los_Angeles", 37.7749, -122.4194),
    at("seattle", "Seattle", "United States", "America/Los_Angeles", 47.6062, -122.3321),
    at("washington", "Washington, D.C.", "United States", "America/New_York", 38.9072, -77.0369),
    at("bogota", "Bogotá", "Colombia", "America/Bogota", 4.7110, -74.0721),
    at("buenos-aires", "Buenos Aires", "Argentina", "America/Argentina/Buenos_Aires", -34.6037, -58.3816),
    at("lima", "Lima", "Peru", "America/Lima", -12.0464, -77.0428),
    at("mexico-city", "Mexico City", "Mexico", "America/Mexico_City", 19.4326, -99.1332),
    at("montreal", "Montreal", "Canada", "America/Toronto", 45.5017, -73.5673),
    at("santiago", "Santiago", "Chile", "America/Santiago", -33.4489, -70.6693),
    at("sao-paulo", "São Paulo", "Brazil", "America/Sao_Paulo", -23.5505, -46.6333),
    at("toronto", "Toronto", "Canada", "America/Toronto", 43.6532, -79.3832),
    at("vancouver", "Vancouver", "Canada", "America/Vancouver", 49.2827, -123.1207),
    at("amsterdam", "Amsterdam", "Netherlands", "Europe/Amsterdam", 52.3676, 4.9041),
    at("athens", "Athens", "Greece", "Europe/Athens", 37.9838, 23.7275),
    at("barcelona", "Barcelona", "Spain", "Europe/Madrid", 41.3874, 2.1686),
    at("berlin", "Berlin", "Germany", "Europe/Berlin", 52.5200, 13.4050),
    at("copenhagen", "Copenhagen", "Denmark", "Europe/Copenhagen", 55.6761, 12.5683),
    at("dublin", "Dublin", "Ireland", "Europe/Dublin", 53.3498, -6.2603),
    at("edinburgh", "Edinburgh", "United Kingdom", "Europe/London", 55.9533, -3.1883),
    at("helsinki", "Helsinki", "Finland", "Europe/Helsinki", 60.1699, 24.9384),
    at("istanbul", "Istanbul", "Türkiye", "Europe/Istanbul", 41.0082, 28.9784),
    at("lisbon", "Lisbon", "Portugal", "Europe/Lisbon", 38.7223, -9.1393),
    at("london", "London", "United Kingdom", "Europe/London", 51.5074, -0.1278),
    at("madrid", "Madrid", "Spain", "Europe/Madrid", 40.4168, -3.7038),
    at("munich", "Munich", "Germany", "Europe/Berlin", 48.1351, 11.5820),
    at("oslo", "Oslo", "Norway", "Europe/Oslo", 59.9139, 10.7522),
    at("paris", "Paris", "France", "Europe/Paris", 48.8566, 2.3522),
    at("prague", "Prague", "Czechia", "Europe/Prague", 50.0755, 14.4378),
    at("reykjavik", "Reykjavík", "Iceland", "Atlantic/Reykjavik", 64.1466, -21.9426),
    at("rome", "Rome", "Italy", "Europe/Rome", 41.9028, 12.4964),
    at("stockholm", "Stockholm", "Sweden", "Europe/Stockholm", 59.3293, 18.0686),
    at("tromso", "Tromsø", "Norway", "Europe/Oslo", 69.6492, 18.9553),
    at("vienna", "Vienna", "Austria", "Europe/Vienna", 48.2082, 16.3738),
    at("warsaw", "Warsaw", "Poland", "Europe/Warsaw", 52.2297, 21.0122),
    at("zurich", "Zurich", "Switzerland", "Europe/Zurich", 47.3769, 8.5417),
    at("bangkok", "Bangkok", "Thailand", "Asia/Bangkok", 13.7563, 100.5018),
    at("beijing", "Beijing", "China", "Asia/Shanghai", 39.9042, 116.4074),
    at("bengaluru", "Bengaluru", "India", "Asia/Kolkata", 12.9716, 77.5946),
    at("delhi", "Delhi", "India", "Asia/Kolkata", 28.6139, 77.2090),
    at("dubai", "Dubai", "United Arab Emirates", "Asia/Dubai", 25.2048, 55.2708),
    at("hanoi", "Hanoi", "Vietnam", "Asia/Ho_Chi_Minh", 21.0278, 105.8342),
    at("hong-kong", "Hong Kong", "Hong Kong", "Asia/Hong_Kong", 22.3193, 114.1694),
    at("jakarta", "Jakarta", "Indonesia", "Asia/Jakarta", -6.2088, 106.8456),
    at("kuala-lumpur", "Kuala Lumpur", "Malaysia", "Asia/Kuala_Lumpur", 3.1390, 101.6869),
    at("manila", "Manila", "Philippines", "Asia/Manila", 14.5995, 120.9842),
    at("mumbai", "Mumbai", "India", "Asia/Kolkata", 19.0760, 72.8777),
    at("seoul", "Seoul", "South Korea", "Asia/Seoul", 37.5665, 126.9780),
    at("shanghai", "Shanghai", "China", "Asia/Shanghai", 31.2304, 121.4737),
    at("singapore", "Singapore", "Singapore", "Asia/Singapore", 1.3521, 103.8198),
    at("taipei", "Taipei", "Taiwan", "Asia/Taipei", 25.0330, 121.5654),
    at("tel-aviv", "Tel Aviv", "Israel", "Asia/Jerusalem", 32.0853, 34.7818),
    at("cairo", "Cairo", "Egypt", "Africa/Cairo", 30.0444, 31.2357),
    at("cape-town", "Cape Town", "South Africa", "Africa/Johannesburg", -33.9249, 18.4241),
    at("johannesburg", "Johannesburg", "South Africa", "Africa/Johannesburg", -26.2041, 28.0473),
    at("lagos", "Lagos", "Nigeria", "Africa/Lagos", 6.5244, 3.3792),
    at("nairobi", "Nairobi", "Kenya", "Africa/Nairobi", -1.2921, 36.8219),
    at("auckland", "Auckland", "New Zealand", "Pacific/Auckland", -36.8509, 174.7645),
    at("brisbane", "Brisbane", "Australia", "Australia/Brisbane", -27.4698, 153.0251),
    at("melbourne", "Melbourne", "Australia", "Australia/Melbourne", -37.8136, 144.9631),
    at("perth", "Perth", "Australia", "Australia/Perth", -31.9523, 115.8613),
    at("sydney", "Sydney", "Australia", "Australia/Sydney", -33.8688, 151.2093),
];
