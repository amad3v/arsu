//! Changing the master password.

use storage::StorageError;

use super::AppState;
use crate::{dto::SecretString, error::AppError, password};

impl AppState {
  /// Re-encrypts the vault under a key from `new_password`, once
  /// `current_password` proves who is asking: a fingerprint is not enough,
  /// or whoever holds the unlocked phone could lock its owner out. The
  /// vault stays unlocked.
  ///
  /// The vault's backups are deleted, as the old password opens them, and
  /// biometric unlock is turned off, as it holds the old key.
  ///
  /// # Errors
  ///
  /// [`AppError::WeakPassword`] or [`AppError::GuessablePassword`] for the
  /// new one, [`AppError::WrongPassword`] or [`AppError::TooManyAttempts`]
  /// for the current one, [`AppError::Locked`], or an error if the vault
  /// cannot be saved: nothing changes then. [`StorageError::OldBackup`]
  /// means that the password was changed.
  pub fn change_master_password(
    &self,
    current_password: &SecretString,
    new_password: &SecretString,
  ) -> Result<(), AppError> {
    password::ensure_strong(new_password)?;
    let current_key = self.password_key(current_password, |_| Ok(()))?;
    let storage = self.storage()?;
    let new_key = storage.new_key(new_password.expose().as_bytes())?;

    let result = {
      let mut session = self.session();
      session.record_activity();
      let vault = session.vault.as_mut().ok_or(AppError::Locked)?;
      // Another change was faster.
      if !vault.key_matches(&current_key) {
        return Err(AppError::WrongPassword);
      }
      storage.rekey(vault, new_key)
    };
    if matches!(result, Ok(()) | Err(StorageError::OldBackup { .. })) {
      // Best effort: a sealed key that no longer opens the vault is also
      // deleted when it is used.
      let _ = self.remove_biometric_slot();
    }
    Ok(result?)
  }
}

#[cfg(test)]
mod tests {
  use std::fs;

  use super::*;
  use crate::{error::AppErrorKind, state::fixture::*};

  const NEW: &str = "velvet cactus orbit";

  fn change(state: &AppState, current: &str, new: &str) -> Option<AppErrorKind> {
    let result = state.change_master_password(&secret(current), &secret(new));
    result.err().map(|error| error.kind())
  }

  #[test]
  fn the_new_password_opens_the_vault_and_the_old_one_does_not() {
    let fixture = Fixture::unlocked();
    fixture.add_account("alice");
    assert_eq!(change(&fixture.state, PASSWORD, NEW), None);
    assert!(fixture.state.is_unlocked());
    fixture.add_account("bob");

    let fixture = fixture.restart();
    let state = &fixture.state;
    let old = state.unlock_vault(&secret(PASSWORD)).unwrap_err();
    assert_eq!(old.kind(), AppErrorKind::WrongPassword);
    state.unlock_vault(&secret(NEW)).unwrap();
    assert_eq!(fixture.labels(), ["alice", "bob"]);
  }

  #[test]
  fn biometric_unlock_is_turned_off() {
    let fixture = Fixture::unlocked();
    let state = &fixture.state;
    let sealed = state.paths.vault().with_added_extension("biometric");
    fs::write(&sealed, "the old key").unwrap();
    assert!(state.biometric_enabled().unwrap());

    change(state, "not the password", NEW);
    assert!(state.biometric_enabled().unwrap(), "nothing changed");
    change(state, PASSWORD, NEW);
    assert!(!state.biometric_enabled().unwrap());
  }

  #[test]
  fn a_wrong_current_or_a_weak_new_password_changes_nothing() {
    let fixture = Fixture::unlocked();
    fixture.add_account("alice");
    let state = &fixture.state;
    let vault = fs::read(state.paths.vault()).unwrap();

    assert_eq!(
      change(state, "not the password", NEW),
      Some(AppErrorKind::WrongPassword)
    );
    for weak in ["short", "01234567890123"] {
      assert_eq!(
        change(state, PASSWORD, weak),
        Some(AppErrorKind::WeakPassword)
      );
    }
    assert_eq!(fs::read(state.paths.vault()).unwrap(), vault);

    state.lock_vault();
    assert_eq!(change(state, PASSWORD, NEW), Some(AppErrorKind::Locked));
    state.unlock_vault(&secret(PASSWORD)).unwrap();
  }

  #[test]
  fn wrong_current_passwords_have_to_be_waited_out() {
    let fixture = Fixture::unlocked();
    for _ in 0..5 {
      change(&fixture.state, "not the password", NEW);
    }
    assert_eq!(
      change(&fixture.state, PASSWORD, NEW),
      Some(AppErrorKind::TooManyAttempts)
    );
  }

  #[test]
  fn a_change_that_cannot_be_saved_leaves_the_old_password() {
    let fixture = Fixture::unlocked();
    fixture.make_vault_unwritable();
    assert_eq!(
      change(&fixture.state, PASSWORD, NEW),
      Some(AppErrorKind::StorageIo)
    );
    let session = fixture.state.session();
    let vault = session.unlocked().unwrap();
    assert!(vault.verify_password(PASSWORD.as_bytes()).unwrap());
  }

  #[test]
  fn an_account_added_during_the_change_is_kept() {
    let fixture = Fixture::unlocked();
    std::thread::scope(|scope| {
      let change = scope.spawn(|| change(&fixture.state, PASSWORD, NEW));
      for n in 0..20 {
        fixture.add_account(&format!("account {n}").replace(' ', "-"));
      }
      assert_eq!(change.join().unwrap(), None);
    });
    let fixture = fixture.restart();
    fixture.state.unlock_vault(&secret(NEW)).unwrap();
    assert_eq!(fixture.labels().len(), 20);
  }

  #[test]
  fn of_two_changes_at_once_the_last_one_to_succeed_holds() {
    let fixture = Fixture::unlocked();
    let news = [NEW, "blue table seven"];
    let results = std::thread::scope(|scope| {
      news
        .map(|new| scope.spawn(|| change(&fixture.state, PASSWORD, new)))
        .map(|change| change.join().unwrap())
    });
    // They overlap, and the slower is refused, or one ran after the other.
    let winner = results.iter().position(Option::is_none).unwrap();
    assert_eq!(results[1 - winner], Some(AppErrorKind::WrongPassword));
    let fixture = fixture.restart();
    fixture.state.unlock_vault(&secret(news[winner])).unwrap();
  }

  #[test]
  fn a_backup_that_cannot_be_deleted_is_reported_and_the_password_changed() {
    let fixture = Fixture::unlocked();
    let backup = fixture.state.paths.vault().with_added_extension("bak.3");
    fs::create_dir(&backup).unwrap();
    let error = fixture
      .state
      .change_master_password(&secret(PASSWORD), &secret(NEW))
      .unwrap_err();
    assert_eq!(error.kind(), AppErrorKind::OldBackupLeft);
    assert!(error.message().contains(backup.to_str().unwrap()));

    let fixture = fixture.restart();
    fixture.state.unlock_vault(&secret(NEW)).unwrap();
  }
}
