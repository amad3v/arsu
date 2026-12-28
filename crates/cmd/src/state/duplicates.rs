//! Accounts kept twice: listing them, and removing the extra copies.

use uuid::Uuid;

use super::AppState;
use crate::{dto::EntrySummary, error::AppError};

impl AppState {
  /// The accounts that give the same codes, one set for each: the copy to
  /// keep first (see [`vault_core::VaultPayload::duplicates`]).
  ///
  /// # Errors
  ///
  /// [`AppError::Locked`].
  pub fn find_duplicates(&self) -> Result<Vec<Vec<EntrySummary>>, AppError> {
    let session = self.session();
    let sets = session.unlocked()?.payload.duplicates();
    Ok(
      sets
        .into_iter()
        .map(|set| set.into_iter().map(EntrySummary::from).collect())
        .collect(),
    )
  }

  /// Removes copies that [`Self::find_duplicates`] listed: all of them or
  /// none. They are looked for again here, so the last copy of an account
  /// stays whatever the frontend asks.
  ///
  /// # Errors
  ///
  /// [`AppError::Duplicate`] if the accounts changed meanwhile,
  /// [`AppError::Locked`], or an error if the vault cannot be saved.
  pub fn remove_duplicates(&self, ids: &[Uuid]) -> Result<(), AppError> {
    self.change_vault(|payload, now| Ok(payload.remove_duplicates(ids, now)?))
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::{error::AppErrorKind, state::fixture::*};

  #[test]
  fn removed_copies_stay_removed_and_the_code_stays() {
    let fixture = Fixture::unlocked();
    fixture.add_account("alice");
    fixture.add_account("alice-old-phone");
    let state = &fixture.state;

    let sets = state.find_duplicates().unwrap();
    assert_eq!(sets.len(), 1);
    let [kept, copy] = &sets[0][..] else {
      panic!("two copies");
    };
    assert_eq!(kept.account_label, "alice");
    let (kept, copy): (Uuid, Uuid) = (kept.id.parse().unwrap(), copy.id.parse().unwrap());
    let code = state.current_code(kept, 59).unwrap().code;
    assert_eq!(state.current_code(copy, 59).unwrap().code, code);

    let refused = state.remove_duplicates(&[kept, copy]).unwrap_err();
    assert_eq!(refused.kind(), AppErrorKind::NotADuplicate);
    assert_eq!(fixture.labels().len(), 2, "all or nothing");

    state.remove_duplicates(&[copy]).unwrap();
    let fixture = fixture.restart();
    fixture.state.unlock_vault(&secret(PASSWORD)).unwrap();
    assert_eq!(fixture.labels(), ["alice"]);
    assert_eq!(fixture.state.current_code(kept, 59).unwrap().code, code);
    assert!(fixture.state.find_duplicates().unwrap().is_empty());
  }

  #[test]
  fn a_locked_vault_lists_nothing() {
    let fixture = Fixture::unlocked();
    fixture.state.lock_vault();
    let error = fixture.state.find_duplicates().unwrap_err();
    assert_eq!(error.kind(), AppErrorKind::Locked);
  }
}
