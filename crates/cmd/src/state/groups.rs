//! Account groups: creating, renaming and deleting them, and moving
//! accounts between them.

use std::collections::BTreeSet;

use crypto::MasterKey;
use storage::VaultStorage;
use uuid::Uuid;
use vault_core::{GroupError, VaultPayload};

use super::{AppState, entries::find_entry_mut};
use crate::{
  clock::unix_now,
  dto::{GroupSummary, SecretString},
  error::AppError,
};

impl AppState {
  /// The groups, by id.
  ///
  /// # Errors
  ///
  /// [`AppError::Locked`].
  pub fn list_groups(&self) -> Result<Vec<GroupSummary>, AppError> {
    let session = self.session();
    let payload = &session.unlocked()?.payload;
    Ok(
      payload
        .groups
        .iter()
        .map(|(id, name)| GroupSummary {
          id: id.to_owned(),
          name: name.to_owned(),
          folded: payload.folded_groups.contains(id),
        })
        .collect(),
    )
  }

  /// Remembers which groups this device shows folded: these, and no other.
  ///
  /// # Errors
  ///
  /// [`AppError::Locked`], or an error if the vault cannot be saved.
  pub fn fold_groups(&self, ids: &[String]) -> Result<(), AppError> {
    let storage = self.storage()?;
    let mut session = self.session();
    let folded = &session.unlocked()?.payload.folded_groups;
    if folded.iter().eq(ids.iter().collect::<BTreeSet<_>>()) {
      return Ok(());
    }
    // Not an edit worth a backup.
    session.commit(&storage, VaultStorage::save_without_rotation, |payload| {
      payload.fold_groups(ids.iter().map(String::as_str));
      Ok(())
    })
  }

  /// Creates a group. Returns its id.
  ///
  /// # Errors
  ///
  /// [`AppError::Group`], [`AppError::Locked`], or an error if the vault
  /// cannot be saved.
  pub fn create_group(&self, name: &str) -> Result<String, AppError> {
    self.change_vault(|payload, now| Ok(payload.groups.create(name, now)?))
  }

  /// Renames a group. Returns its new id.
  ///
  /// # Errors
  ///
  /// As [`Self::create_group`].
  pub fn rename_group(&self, id: &str, name: &str) -> Result<String, AppError> {
    self.change_vault(|payload, now| Ok(payload.rename_group(id, name, now)?))
  }

  /// Deletes a group; its accounts stay, ungrouped.
  ///
  /// # Errors
  ///
  /// As [`Self::create_group`].
  pub fn delete_group(&self, id: &str) -> Result<(), AppError> {
    self.change_vault(|payload, now| Ok(payload.delete_group(id, now)?))
  }

  /// Deletes a group and every account in it, for good: gated on the
  /// master password, as [`Self::export_entry_qr`] is.
  ///
  /// # Errors
  ///
  /// [`AppError::WrongPassword`], [`AppError::TooManyAttempts`], or as
  /// [`Self::create_group`].
  pub fn delete_group_and_entries(
    &self,
    id: &str,
    master_password: &SecretString,
  ) -> Result<(), AppError> {
    let key = self.password_key(master_password, |payload| require_group(payload, id))?;
    self.delete_group_and_entries_with_key(id, &key)
  }

  /// [`AppError::WrongPassword`] unless `key` is the vault's.
  pub(super) fn delete_group_and_entries_with_key(
    &self,
    id: &str,
    key: &MasterKey,
  ) -> Result<(), AppError> {
    let now = unix_now()?;
    let storage = self.storage()?;
    let mut session = self.session();
    if !session.unlocked()?.key_matches(key) {
      return Err(AppError::WrongPassword);
    }
    session.commit(&storage, VaultStorage::save, |payload| {
      Ok(payload.delete_group_and_entries(id, now)?)
    })
  }

  /// Moves accounts into a group, or out of any with `None`: all of them
  /// or none.
  ///
  /// # Errors
  ///
  /// [`AppError::EntryNotFound`], or as [`Self::create_group`].
  pub fn move_entries(&self, ids: &[Uuid], group: Option<&str>) -> Result<(), AppError> {
    self.change_vault(|payload, now| {
      if let Some(group) = group {
        require_group(payload, group)?;
      }
      for id in ids {
        let entry = find_entry_mut(payload, *id)?;
        if entry.group.as_deref() != group {
          entry.group = group.map(str::to_owned);
          entry.updated_at = now;
        }
      }
      Ok(())
    })
  }

  /// One change by the user, saved whole or not at all.
  pub(super) fn change_vault<T>(
    &self,
    change: impl FnOnce(&mut VaultPayload, u64) -> Result<T, AppError>,
  ) -> Result<T, AppError> {
    let now = unix_now()?;
    let storage = self.storage()?;
    let mut session = self.session();
    session.record_activity();
    session.commit(&storage, VaultStorage::save, |payload| change(payload, now))
  }
}

pub(super) fn require_group(payload: &VaultPayload, id: &str) -> Result<(), AppError> {
  if payload.groups.contains(id) {
    Ok(())
  } else {
    Err(GroupError::NotFound.into())
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::{error::AppErrorKind, state::fixture::*};

  fn ids(fixture: &Fixture) -> Vec<Uuid> {
    let entries = fixture.state.list_entries().unwrap();
    entries.iter().map(|e| e.id.parse().unwrap()).collect()
  }

  /// "Work" with alice in it, and bob ungrouped.
  fn grouped() -> (Fixture, Vec<Uuid>) {
    let fixture = Fixture::unlocked();
    fixture.add_account("alice");
    fixture.add_account("bob");
    let ids = ids(&fixture);
    fixture.state.create_group("Work").unwrap();
    fixture.state.move_entries(&ids[..1], Some("work")).unwrap();
    (fixture, ids)
  }

  fn group_ids(fixture: &Fixture) -> Vec<Option<String>> {
    let entries = fixture.state.list_entries().unwrap();
    entries.into_iter().map(|e| e.group_id).collect()
  }

  #[test]
  fn groups_and_their_accounts_survive_a_restart() {
    let (fixture, _) = grouped();
    let fixture = fixture.restart();
    fixture.state.unlock_vault(&secret(PASSWORD)).unwrap();

    let groups = fixture.state.list_groups().unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(
      (groups[0].id.as_str(), groups[0].name.as_str()),
      ("work", "Work")
    );
    assert_eq!(group_ids(&fixture), [Some("work".to_owned()), None]);
  }

  fn folded(fixture: &Fixture) -> Vec<String> {
    let groups = fixture.state.list_groups().unwrap();
    let folded = groups.into_iter().filter(|group| group.folded);
    folded.map(|group| group.id).collect()
  }

  #[test]
  fn folded_groups_survive_a_lock_and_a_restart() {
    let (fixture, _) = grouped();
    fixture.state.create_group("Home").unwrap();
    assert!(folded(&fixture).is_empty());

    fixture.state.fold_groups(&["work".to_owned()]).unwrap();
    fixture.state.lock_vault();
    fixture.state.unlock_vault(&secret(PASSWORD)).unwrap();
    assert_eq!(folded(&fixture), ["work"]);

    let fixture = fixture.restart();
    fixture.state.unlock_vault(&secret(PASSWORD)).unwrap();
    assert_eq!(folded(&fixture), ["work"]);
    fixture.state.fold_groups(&[]).unwrap();
    assert!(folded(&fixture).is_empty());
  }

  #[test]
  fn folding_a_group_is_no_edit() {
    let (fixture, _) = grouped();
    let vault = fixture.state.paths.vault().to_owned();
    let backup = vault.with_added_extension("bak.1");
    let before = std::fs::read(&backup).unwrap();

    fixture.state.fold_groups(&["work".to_owned()]).unwrap();
    assert_eq!(std::fs::read(&backup).unwrap(), before);

    let saved = std::fs::read(&vault).unwrap();
    fixture.state.fold_groups(&["work".to_owned()]).unwrap();
    assert_eq!(std::fs::read(&vault).unwrap(), saved, "nothing to save");
  }

  #[test]
  fn accounts_only_move_to_a_group_that_exists() {
    let (fixture, ids) = grouped();
    let state = &fixture.state;

    let missing = state.move_entries(&ids, Some("home")).unwrap_err();
    assert_eq!(missing.kind(), AppErrorKind::GroupNotFound);
    let unknown = state.move_entries(&[ids[1], Uuid::nil()], Some("work"));
    assert_eq!(unknown.unwrap_err().kind(), AppErrorKind::EntryNotFound);
    assert_eq!(group_ids(&fixture)[1], None, "all or nothing");

    state.move_entries(&ids, None).unwrap();
    assert_eq!(group_ids(&fixture), [None, None]);
  }

  #[test]
  fn deleting_a_group_keeps_its_accounts() {
    let (fixture, _) = grouped();
    fixture.state.delete_group("work").unwrap();
    assert_eq!(fixture.labels(), ["alice", "bob"]);
    assert_eq!(group_ids(&fixture), [None, None]);
    assert!(fixture.state.list_groups().unwrap().is_empty());
  }

  #[test]
  fn deleting_the_accounts_too_takes_the_password() {
    let (fixture, _) = grouped();
    let state = &fixture.state;

    let wrong = state.delete_group_and_entries("work", &secret("not the password"));
    assert_eq!(wrong.unwrap_err().kind(), AppErrorKind::WrongPassword);
    assert_eq!(fixture.labels(), ["alice", "bob"]);
    assert_eq!(group_ids(&fixture)[0].as_deref(), Some("work"));

    state
      .delete_group_and_entries("work", &secret(PASSWORD))
      .unwrap();
    assert_eq!(fixture.labels(), ["bob"]);
  }

  #[test]
  fn using_an_hotp_code_does_not_count_as_an_update() {
    let fixture = Fixture::unlocked();
    let id = fixture
      .state
      .add_entry_from_uri(&secret(
        "otpauth://hotp/bank?secret=JBSWY3DPEHPK3PXP&counter=1",
      ))
      .unwrap();
    let updated_at = || {
      let session = fixture.state.session();
      session
        .unlocked()
        .unwrap()
        .payload
        .entry(id)
        .unwrap()
        .updated_at
    };
    let before = updated_at();

    fixture.state.current_code(id, before + 1_000).unwrap();

    assert_eq!(
      updated_at(),
      before,
      "or it would undo a move made elsewhere"
    );
  }
}
