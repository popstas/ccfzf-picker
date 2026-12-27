//! Разница двух документов состояния: странице уходят изменившиеся строки, а не
//! весь список. Накладывает её `frontend-src/state-patch.js`; примеры на оба
//! конца общие — `test/fixtures/state-patch.json`.

use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// Id строки; у прошедших `by_id` он есть.
fn id(row: &Value) -> &str {
    row["id"].as_str().unwrap_or_default()
}

/// Строки по id; `None` — список не массив, у строки нет id или id повторён.
fn by_id(state: &Value) -> Option<HashMap<&str, &Value>> {
    let rows = state.get("sessions")?.as_array()?;
    let map: HashMap<&str, &Value> =
        rows.iter().map(|row| Some((row.get("id")?.as_str()?, row))).collect::<Option<_>>()?;
    (map.len() == rows.len()).then_some(map)
}

/// `None` — заплаткой не выразить, слать полный документ.
pub fn diff(old: &Value, new: &Value) -> Option<Value> {
    let (was, now) = (by_id(old)?, by_id(new)?);
    let (old, new) = (old.as_object()?, new.as_object()?);
    let (before, after) = (old["sessions"].as_array()?, new["sessions"].as_array()?);
    let kept: HashSet<&str> =
        now.iter().filter(|(id, row)| was.get(*id) == Some(*row)).map(|(id, _)| *id).collect();
    // Нетронутые строки страница не переставляет: их порядок обязан совпасть.
    let order = |rows| <[Value]>::iter(rows).map(id).filter(|id| kept.contains(id));
    if !order(before).eq(order(after)) {
        return None;
    }
    let rows: Vec<Value> = after
        .iter()
        .enumerate()
        .filter(|(_, row)| !kept.contains(id(row)))
        .map(|(i, row)| json!([i, row]))
        .collect();
    let removed: Vec<&str> = before.iter().map(id).filter(|id| !now.contains_key(id)).collect();
    let top = |key: &&String| !matches!(key.as_str(), "sessions" | "generated");
    let fields: Map<String, Value> = new
        .iter()
        .filter(|(key, value)| top(key) && old.get(*key) != Some(value))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    let dropped: Vec<&String> = old.keys().filter(|key| top(key) && !new.contains_key(*key)).collect();
    Some(json!({ "rows": rows, "removed": removed, "fields": fields, "dropped": dropped, "generated": new.get("generated") }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_case_of_the_shared_fixture() {
        let cases: Value = serde_json::from_str(include_str!("../../test/fixtures/state-patch.json")).unwrap();
        let cases = cases.as_array().unwrap();
        assert!(cases.len() > 10);
        for case in cases {
            let got = diff(&case["old"], &case["new"]).unwrap_or(Value::Null);
            assert_eq!(got, case["patch"], "{}", case["name"]);
        }
    }
}
