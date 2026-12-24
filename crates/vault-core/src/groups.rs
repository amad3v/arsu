//! The user's account groups: labels that sort accounts, nothing more.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// The longest group name, in characters.
const MAX_NAME_CHARS: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum GroupError {
  #[error("a group's name must have 1 to {MAX_NAME_CHARS} characters")]
  InvalidName,
  #[error("there is already a group with this name")]
  AlreadyExists,
  #[error("the group does not exist")]
  NotFound,
}

/// The groups, by key: the name trimmed and lowercased, so that names are
/// unique ignoring case. A deleted group keeps its record, so that sync
/// can tell "deleted here" apart from "never seen here".
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Groups(BTreeMap<String, GroupRecord>);

/// The derived order is the merge's: the latest change, then a deletion,
/// then the greater name, so that every device picks the same record.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
struct GroupRecord {
  /// Unix seconds.
  changed_at: u64,
  deleted: bool,
  /// As typed.
  name: String,
}

impl Groups {
  /// Creates a group and returns its key.
  ///
  /// # Errors
  ///
  /// [`GroupError::InvalidName`] or [`GroupError::AlreadyExists`].
  pub fn create(&mut self, name: &str, now: u64) -> Result<String, GroupError> {
    let (key, name) = parse_name(name)?;
    if self.contains(&key) {
      return Err(GroupError::AlreadyExists);
    }
    self.put(&key, name, now);
    Ok(key)
  }

  /// Renames a group and returns its new key, which stays the same if
  /// only the name's case changed. The caller moves its accounts (see
  /// [`crate::VaultPayload::rename_group`]).
  ///
  /// # Errors
  ///
  /// [`GroupError::NotFound`], or as [`Self::create`].
  pub fn rename(&mut self, key: &str, name: &str, now: u64) -> Result<String, GroupError> {
    if !self.contains(key) {
      return Err(GroupError::NotFound);
    }
    let (new_key, name) = parse_name(name)?;
    if new_key != key {
      if self.contains(&new_key) {
        return Err(GroupError::AlreadyExists);
      }
      self.delete(key, now)?;
    }
    self.put(&new_key, name, now);
    Ok(new_key)
  }

  /// Deletes a group. The caller ungroups or deletes its accounts.
  ///
  /// # Errors
  ///
  /// [`GroupError::NotFound`].
  pub fn delete(&mut self, key: &str, now: u64) -> Result<(), GroupError> {
    let record = self
      .0
      .get_mut(key)
      .filter(|record| !record.deleted)
      .ok_or(GroupError::NotFound)?;
    record.deleted = true;
    record.changed_at = now;
    Ok(())
  }

  /// The key of the group `name` names in an imported file, created if
  /// missing. A name that is too long is cut; an empty one is no group.
  pub fn import(&mut self, name: &str, now: u64) -> Option<String> {
    let name: String = name.trim().chars().take(MAX_NAME_CHARS).collect();
    let (key, name) = parse_name(&name).ok()?;
    if !self.contains(&key) {
      self.put(&key, name, now);
    }
    Some(key)
  }

  #[must_use]
  pub fn contains(&self, key: &str) -> bool {
    self.0.get(key).is_some_and(|record| !record.deleted)
  }

  /// The groups' keys and names, deleted ones left out.
  pub fn iter(&self) -> impl Iterator<Item = (&str, &str)> {
    self
      .0
      .iter()
      .filter(|(_, record)| !record.deleted)
      .map(|(key, record)| (key.as_str(), record.name.as_str()))
  }

  /// Both sides' groups; for one on both, the greater record.
  #[must_use]
  pub fn merge(&self, other: &Self) -> Self {
    let mut merged = self.clone();
    for (key, record) in &other.0 {
      let known = merged
        .0
        .entry(key.clone())
        .or_insert_with(|| record.clone());
      if record > known {
        *known = record.clone();
      }
    }
    merged
  }

  fn put(&mut self, key: &str, name: String, now: u64) {
    self.0.insert(
      key.to_owned(),
      GroupRecord {
        changed_at: now,
        deleted: false,
        name,
      },
    );
  }
}

/// A valid name's key, and the name trimmed.
fn parse_name(name: &str) -> Result<(String, String), GroupError> {
  let name = name.trim();
  if !(1..=MAX_NAME_CHARS).contains(&name.chars().count()) {
    return Err(GroupError::InvalidName);
  }
  Ok((name.to_lowercase(), name.to_owned()))
}

#[cfg(test)]
mod tests {
  use super::*;

  fn names(groups: &Groups) -> Vec<&str> {
    groups.iter().map(|(_, name)| name).collect()
  }

  #[test]
  fn a_name_is_trimmed_shown_as_typed_and_unique_ignoring_case() {
    let mut groups = Groups::default();
    let key = groups.create("  Work ", 1).unwrap();

    assert_eq!(key, "work");
    assert_eq!(names(&groups), ["Work"]);
    assert_eq!(groups.create("wORK", 2), Err(GroupError::AlreadyExists));
    groups.create("ÉCOLE", 2).unwrap();
    assert_eq!(groups.create("école", 3), Err(GroupError::AlreadyExists));
  }

  #[test]
  fn names_have_1_to_50_characters_not_bytes() {
    let mut groups = Groups::default();
    assert_eq!(groups.create("   ", 1), Err(GroupError::InvalidName));
    assert_eq!(
      groups.create(&"é".repeat(51), 1),
      Err(GroupError::InvalidName)
    );
    groups.create(&"🔑".repeat(50), 1).unwrap();
  }

  #[test]
  fn a_deleted_name_can_be_used_again() {
    let mut groups = Groups::default();
    groups.create("Work", 1).unwrap();
    groups.delete("work", 2).unwrap();
    assert!(!groups.contains("work"));
    assert!(names(&groups).is_empty());
    assert_eq!(groups.delete("work", 3), Err(GroupError::NotFound));

    groups.create("WORK", 4).unwrap();
    assert_eq!(names(&groups), ["WORK"]);
  }

  #[test]
  fn renaming_moves_the_key_and_a_change_of_case_keeps_it() {
    let mut groups = Groups::default();
    groups.create("Work", 1).unwrap();
    groups.create("Home", 1).unwrap();

    assert_eq!(groups.rename("work", "WORK", 2).unwrap(), "work");
    assert_eq!(groups.rename("work", "Job", 3).unwrap(), "job");
    assert_eq!(names(&groups), ["Home", "Job"]);
    assert_eq!(
      groups.rename("job", "home", 4),
      Err(GroupError::AlreadyExists)
    );
    assert_eq!(groups.rename("work", "X", 4), Err(GroupError::NotFound));
  }

  #[test]
  fn importing_reuses_a_group_cuts_long_names_and_ignores_empty_ones() {
    let mut groups = Groups::default();
    groups.create("Work", 1).unwrap();

    assert_eq!(groups.import("work", 2).as_deref(), Some("work"));
    assert_eq!(names(&groups), ["Work"], "the name here is kept");
    assert_eq!(groups.import("  ", 2), None);
    let long = groups.import(&"a".repeat(60), 2).unwrap();
    assert_eq!(long.chars().count(), 50);
  }

  #[test]
  fn the_latest_change_wins_a_merge_and_deletion_wins_a_tie() {
    let mut a = Groups::default();
    a.create("Work", 1).unwrap();
    let mut b = a.clone();
    b.delete("work", 5).unwrap();
    assert!(!a.merge(&b).contains("work"));
    assert_eq!(a.merge(&b), b.merge(&a));

    a.delete("work", 6).unwrap();
    a.create("Work", 7).unwrap();
    assert!(a.merge(&b).contains("work"), "created again later");

    let mut tie = Groups::default();
    tie.create("Work", 5).unwrap();
    assert!(!tie.merge(&b).contains("work"));
  }

  #[test]
  fn two_casings_from_the_same_second_merge_the_same_way_on_both_sides() {
    let mut a = Groups::default();
    a.create("Work", 5).unwrap();
    let mut b = Groups::default();
    b.create("WORK", 5).unwrap();

    assert_eq!(names(&a.merge(&b)), ["Work"]);
    assert_eq!(a.merge(&b), b.merge(&a));
  }
}
