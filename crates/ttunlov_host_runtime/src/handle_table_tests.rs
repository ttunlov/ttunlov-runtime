use super::HandleTable;

#[test]
fn allocates_monotonic_ids_and_supports_crud() {
    let table = HandleTable::new();
    assert!(table.is_empty());
    let first_id = table.insert("alpha".to_owned());
    let second_id = table.insert("beta".to_owned());
    assert_eq!(first_id, 1);
    assert_eq!(second_id, 2);
    assert_eq!(table.len(), 2);
    assert_eq!(table.get_cloned(first_id).as_deref(), Some("alpha"));
    assert_eq!(table.with_entry(second_id, String::len), Some(4));
    table.with_entry_mut(second_id, |entry| entry.push_str("-updated"));
    assert_eq!(table.remove(second_id).as_deref(), Some("beta-updated"));
    assert_eq!(table.len(), 1);
    table.clear();
    assert!(table.is_empty());
}
