//! Events in the text of flyers, letters and messages.

use serde_json::{json, Value};
use tokizora_core::TokizoraEngine;

/// `title | when | where` of every draft; the notes come after a fourth bar when there are any.
fn found(text: &str) -> Vec<String> {
    let mut app = TokizoraEngine::new();
    let request = json!({"method": "findEventsInText", "text": text, "referenceLocal": "2026-12-13T12:00:00", "viewTz": "UTC"});
    let drafts: Value = serde_json::from_str(&app.dispatch_json(&request.to_string(), 0).unwrap()).unwrap();
    assert!(app.list_items().is_empty(), "nothing is saved");
    let short = |s: &Value| s.as_str().unwrap().trim_start_matches("202").trim_end_matches(":00Z").replace('T', " ");
    drafts
        .as_array()
        .unwrap()
        .iter()
        .map(|d| {
            let t = &d["timeMode"];
            let when = match t["kind"].as_str().unwrap() {
                "fixedUtc" => format!("{} to {}", short(&t["startUtc"]), short(&t["endUtc"])),
                "allDay" => format!("{} to {}", short(&t["startDate"]), short(&t["endDate"])),
                other => other.to_string(),
            };
            let mut line = format!("{} | {when} | {}", d["title"].as_str().unwrap(), d["location"].as_str().unwrap());
            for extra in [d["rrule"].as_str().unwrap_or(""), d["notes"].as_str().unwrap()] {
                if !extra.is_empty() {
                    line += &format!(" | {}", extra.replace('\n', " / "));
                }
            }
            line
        })
        .collect()
}

#[test]
fn a_school_flyer() {
    let text = "LINCOLN ELEMENTARY SCHOOL\nWINTER CONCERT\nFriday, December 18th\n6:30 PM – 8:00 PM\nSchool Auditorium\n2424 N Lincoln Ave\nTickets $5 at the door\nRSVP by December 15";
    assert_eq!(found(text), ["WINTER CONCERT | 6-12-18 18:30 to 6-12-18 20:00 | School Auditorium, 2424 N Lincoln Ave | LINCOLN ELEMENTARY SCHOOL / Tickets $5 at the door / RSVP by December 15"]);
}

#[test]
fn labels_and_one_line_notices() {
    assert_eq!(
        found("You're invited!\nMaya's 7th Birthday\nWhen: Sat, Dec 19, 2 to 4pm\nWhere: Jump City, 88 Harbour Street\nRSVP: 555-201-3344"),
        ["Maya's 7th Birthday | 6-12-19 14:00 to 6-12-19 16:00 | Jump City, 88 Harbour Street | RSVP: 555-201-3344"]
    );
    assert_eq!(found("Pottery class on Jan 9 from 10am to 12pm at Studio 4"), ["Pottery class | 7-01-09 10:00 to 7-01-09 12:00 | Studio 4"]);
    assert_eq!(found("The Midnight Owls\nLive at Blue Note\nDec 31 | Doors 7pm | Show 8:30pm"), ["The Midnight Owls | 6-12-31 20:30 to 6-12-31 21:30 | Blue Note | Show 8:30pm"]);
    assert_eq!(found("Lunch with Ana\nDec 19, noon"), ["Lunch with Ana | 6-12-19 12:00 to 6-12-19 13:00 | "]);
    assert_eq!(found("Dinner at Nobu tonight"), ["Dinner | 6-12-13 19:00 to 6-12-13 20:00 | Nobu"]);
}

#[test]
fn a_list_gives_one_draft_for_each_date() {
    let beside = "PTA dates this winter\nDec 16 Bake sale 3pm\nDec 18 Winter concert 6:30pm\nJan 4 - Jan 8 Book fair";
    assert_eq!(found(beside), ["Bake sale | 6-12-16 15:00 to 6-12-16 16:00 | ", "Winter concert | 6-12-18 18:30 to 6-12-18 19:30 | ", "Book fair | 7-01-04 to 7-01-08 | "]);
    let below = "Upcoming\nDec 16\nBake sale\n3pm\nDec 18\nWinter concert\nGymnasium";
    assert_eq!(found(below), ["Bake sale | 6-12-16 15:00 to 6-12-16 16:00 | ", "Winter concert | 6-12-18 to 6-12-18 | Gymnasium"]);
    let above = "Bake sale\nDec 16 3pm\nWinter concert\nDec 18 6:30pm\nLincoln Hall";
    assert_eq!(found(above), ["Bake sale | 6-12-16 15:00 to 6-12-16 16:00 | ", "Winter concert | 6-12-18 18:30 to 6-12-18 19:30 | Lincoln Hall"]);
    let blocks = "Community news\n\nYoga in the park\nDec 19\n9am\n\nTree lighting\nDec 20\n5pm\nCity Hall";
    assert_eq!(found(blocks), ["Yoga in the park | 6-12-19 09:00 to 6-12-19 10:00 | ", "Tree lighting | 6-12-20 17:00 to 6-12-20 18:00 | City Hall"]);
}

#[test]
fn days_without_times_times_without_days_and_repeats() {
    assert_eq!(found("Winter Market\nDecember 19-21\nUnion Square"), ["Winter Market | 6-12-19 to 6-12-21 | Union Square"]);
    assert_eq!(found("Standup 4:30pm"), ["Standup | 6-12-13 16:30 to 6-12-13 17:30 | "]);
    assert_eq!(found("Breakfast 8am"), ["Breakfast | 6-12-14 08:00 to 6-12-14 09:00 | "], "eight has passed today");
    assert_eq!(found("Open mic\nEvery Friday 8pm"), ["Open mic | 6-12-18 20:00 to 6-12-18 21:00 |  | FREQ=WEEKLY;BYDAY=FR"]);
}

#[test]
fn a_japanese_flyer() {
    let text = "冬のコンサート\n日時：２０２６年１２月１９日（土）午後６時半〜８時\n会場：渋谷ホール\n料金 2,000円";
    assert_eq!(found(text), ["冬のコンサート | 6-12-19 18:30 to 6-12-19 20:00 | 渋谷ホール | 料金 2,000円"]);
    assert_eq!(found("忘年会 12月25日(金) 19時〜21時30分"), ["忘年会 | 6-12-25 19:00 to 6-12-25 21:30 | "]);
}

#[test]
fn text_without_a_plan_gives_nothing() {
    for text in ["", "\n\n", "Buy milk and 2 eggs", "Total $45.00\nThank you for shopping", "Sale ends soon!\nCall 555-201-3344", "RSVP by December 15", "Chapter 12\nThe March of Time"] {
        assert!(found(text).is_empty(), "{text}: {:?}", found(text));
    }
}

#[test]
fn any_text_is_read_without_trouble() {
    let odd = "午後 12月 年月日時 ( 日 (土 99時 2026年13月45日 0時 24時 ２０２６年\n@ \n: \nWhere:\nat\nDec\n–\n12/19–\n🎉 Dec 19 🎉\n—— 7pm ——";
    found(odd);
    for n in 0..=odd.chars().count() {
        found(&odd.chars().take(n).collect::<String>());
        found(&odd.chars().skip(n).collect::<String>());
    }
    let month: String = (1..=31).map(|d| format!("Jan {d} Shift\n")).collect::<String>().repeat(3);
    assert_eq!(found(&month).len(), 30);
}
