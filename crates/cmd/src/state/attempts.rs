//! Slowing down whoever guesses the master password in the app.
//!
//! After [`FREE_ATTEMPTS`] wrong passwords in a row, each further one
//! starts a longer wait (see [`wait_after`]), wherever the app asks for the
//! master password. The count and the time the wait ends are kept next to
//! the vault as `vault.attempts`: restarting the app doesn't shorten a wait,
//! and one that ended while the app was closed is over.
//!
//! With the app open, a wait runs on boot time. Across a restart only the
//! wall clock can tell how long it was, so whoever sets it forward and
//! restarts the app skips one. That is as slow as guessing by hand gets, and
//! the count stays.
//!
//! This protects a vault only its app can reach, as on a phone. Whoever can
//! copy the vault guesses outside the app, where only a strong password
//! helps (see [`crate::password`]).

use std::{
  fs,
  path::{Path, PathBuf},
  time::Duration,
};

use super::{AppState, lock};
use crate::{
  clock::{BootInstant, unix_now},
  error::{AppError, AppErrorKind},
};

/// How many wrong passwords in a row cost nothing: typing mistakes.
const FREE_ATTEMPTS: u32 = 4;

/// How long to wait after this many wrong passwords in a row.
const fn wait_after(failures: u32) -> Duration {
  match failures {
    0..=FREE_ATTEMPTS => Duration::ZERO,
    5 => Duration::from_mins(1),
    6 => Duration::from_mins(5),
    7 => Duration::from_mins(15),
    _ => Duration::from_mins(30),
  }
}

/// The wrong passwords typed since the last right one.
pub(super) struct Attempts {
  failures: u32,
  /// When the wait they cost ends.
  wait_until: BootInstant,
}

impl Attempts {
  /// The count stored at `path`, with what is left of its wait: none if it
  /// is missing or garbled, as whoever can change it can delete it.
  pub(super) fn load(path: &Path) -> Self {
    let (failures, ends_at) = fs::read_to_string(path)
      .ok()
      .and_then(|stored| parse(&stored))
      .unwrap_or((0, 0));
    let left = unix_now().map_or(Duration::MAX, |now| {
      Duration::from_secs(ends_at.saturating_sub(now))
    });
    Self {
      failures,
      // Never more than the whole wait, however far back the clock was set.
      wait_until: BootInstant::now() + left.min(wait_after(failures)),
    }
  }

  fn wait(&self, now: BootInstant) -> Duration {
    self.wait_until.saturating_duration_since(now)
  }

  /// The seconds left to wait, a started one counting whole.
  fn seconds_left(&self) -> u64 {
    let wait = self.wait(BootInstant::now());
    wait.as_secs() + u64::from(wait.subsec_nanos() > 0)
  }

  /// Best effort: if it can't be stored, the count still holds until the
  /// app quits.
  fn store(&self, path: &Path) {
    let _ = if self.failures == 0 {
      fs::remove_file(path)
    } else {
      // With the clock before 1970 the wait is over at the next start, once
      // the clock is right.
      let ends_at = unix_now().unwrap_or(0) + self.seconds_left();
      storage::atomic_write(path, format!("{} {ends_at}", self.failures).as_bytes())
    };
  }
}

/// The count and the Unix time its wait ends, as [`Attempts::store`] wrote
/// them.
fn parse(stored: &str) -> Option<(u32, u64)> {
  let (failures, ends_at) = stored.trim().split_once(' ')?;
  Some((failures.parse().ok()?, ends_at.parse().ok()?))
}

/// Where the count is kept: `vault.attempts`, next to the vault.
pub(super) fn path(vault: &Path) -> PathBuf {
  vault.with_added_extension("attempts")
}

impl AppState {
  /// How many seconds are left before the master password can be tried
  /// again; zero if it can be now.
  #[must_use]
  pub fn password_wait(&self) -> u64 {
    lock(&self.attempts).seconds_left()
  }

  /// Runs `check`, which tries the master password, unless wrong ones
  /// still have to be waited out. It counts as wrong until it proves
  /// right: neither quitting the app during the slow key derivation nor
  /// trying several passwords at once avoids the count.
  ///
  /// # Errors
  ///
  /// [`AppError::TooManyAttempts`], or the error of `check`.
  pub(super) fn attempt_password<T>(
    &self,
    check: impl FnOnce() -> Result<T, AppError>,
  ) -> Result<T, AppError> {
    let previous_wait = self.count_attempt()?;
    let result = check();
    match &result {
      Ok(_) => self.forget_attempts(),
      Err(error) if error.kind() == AppErrorKind::WrongPassword => {}
      // It said nothing about the password.
      Err(_) => {
        let mut attempts = lock(&self.attempts);
        attempts.failures = attempts.failures.saturating_sub(1);
        attempts.wait_until = previous_wait;
        attempts.store(&path(self.paths.vault()));
      }
    }
    result
  }

  /// Counts one more wrong password. Returns when the previous wait ended.
  fn count_attempt(&self) -> Result<BootInstant, AppError> {
    let mut attempts = lock(&self.attempts);
    // Read once it is this one's turn: an earlier time would be before the
    // end of a wait of zero that another attempt just set, and refused.
    let now = BootInstant::now();
    let wait = attempts.wait(now);
    if !wait.is_zero() {
      return Err(AppError::TooManyAttempts(wait));
    }
    let previous_wait = attempts.wait_until;
    attempts.failures = attempts.failures.saturating_add(1);
    attempts.wait_until = now + wait_after(attempts.failures);
    attempts.store(&path(self.paths.vault()));
    Ok(previous_wait)
  }

  /// The password was right, or the vault is new.
  pub(super) fn forget_attempts(&self) {
    let mut attempts = lock(&self.attempts);
    if attempts.failures != 0 {
      attempts.failures = 0;
      attempts.wait_until = BootInstant::now();
      attempts.store(&path(self.paths.vault()));
    }
  }
}

#[cfg(test)]
mod tests {
  use uuid::Uuid;

  use super::*;
  use crate::state::fixture::*;

  fn locked() -> Fixture {
    let fixture = Fixture::unlocked();
    fixture.state.lock_vault();
    fixture
  }

  fn try_password(state: &AppState, password: &str) -> Option<AppErrorKind> {
    let result = state.unlock_vault(&secret(password));
    result.err().map(|error| error.kind())
  }

  /// Types `count` wrong passwords, each once the wait before it is over.
  fn fail(state: &AppState, count: u32) {
    for _ in 0..count {
      end_wait(state);
      assert_eq!(
        try_password(state, "not the password"),
        Some(AppErrorKind::WrongPassword)
      );
    }
  }

  /// As if the wait had passed.
  fn end_wait(state: &AppState) {
    lock(&state.attempts).wait_until = BootInstant::now();
  }

  #[test]
  fn the_wait_grows_up_to_half_an_hour() {
    let minutes = |failures| wait_after(failures).as_secs() / 60;
    assert_eq!(
      [0, 1, 4, 5, 6, 7, 8, 9, u32::MAX].map(minutes),
      [0, 0, 0, 1, 5, 15, 30, 30, 30]
    );
  }

  #[test]
  fn the_fifth_wrong_password_starts_a_wait_that_refuses_the_right_one() {
    let fixture = locked();
    let state = &fixture.state;
    fail(state, 4);
    assert_eq!(state.password_wait(), 0);
    fail(state, 1);
    assert!((59..=60).contains(&state.password_wait()));

    let refused = state.unlock_vault(&secret(PASSWORD)).unwrap_err();
    assert_eq!(refused.kind(), AppErrorKind::TooManyAttempts);
    assert_eq!(
      refused.message(),
      "too many wrong passwords: try again in 1 minute"
    );
    assert_eq!(lock(&state.attempts).failures, 5, "refused, not tried");
  }

  #[test]
  fn the_wait_ends_and_the_right_password_clears_the_count() {
    let fixture = locked();
    let state = &fixture.state;
    fail(state, 6);
    assert!((299..=300).contains(&state.password_wait()));

    end_wait(state);
    assert_eq!(try_password(state, PASSWORD), None);
    assert_eq!(lock(&state.attempts).failures, 0);
    assert!(!path(state.paths.vault()).exists());
  }

  /// Restarts the app with `failures` wrong passwords stored, whose wait ends
  /// `ends_in` seconds from now by the wall clock.
  fn restart_with(fixture: Fixture, failures: u32, ends_in: i64) -> Fixture {
    let ends_at = unix_now().unwrap().saturating_add_signed(ends_in);
    let stored = format!("{failures} {ends_at}");
    fs::write(path(fixture.state.paths.vault()), stored).unwrap();
    fixture.restart()
  }

  #[test]
  fn restarting_the_app_keeps_the_count_and_the_wait() {
    let fixture = locked();
    fail(&fixture.state, 6);

    let fixture = fixture.restart();
    assert!((298..=300).contains(&fixture.state.password_wait()));
    assert_eq!(
      try_password(&fixture.state, PASSWORD),
      Some(AppErrorKind::TooManyAttempts)
    );
    assert_eq!(lock(&fixture.state.attempts).failures, 6);
  }

  #[test]
  fn a_wait_goes_on_while_the_app_is_closed() {
    let fixture = restart_with(locked(), 6, 100);
    assert!((98..=100).contains(&fixture.state.password_wait()));
  }

  #[test]
  fn a_wait_that_ended_while_the_app_was_closed_is_over_but_the_count_stays() {
    let fixture = restart_with(locked(), 5, -1);
    assert_eq!(fixture.state.password_wait(), 0);

    fail(&fixture.state, 1);
    assert!((299..=300).contains(&fixture.state.password_wait()));

    let fixture = restart_with(fixture, 6, -86_400);
    assert_eq!(try_password(&fixture.state, PASSWORD), None);
  }

  #[test]
  fn setting_the_clock_back_never_lengthens_a_wait() {
    let fixture = restart_with(locked(), 5, 86_400);
    assert!((59..=60).contains(&fixture.state.password_wait()));
  }

  #[test]
  fn every_place_that_asks_for_the_password_shares_the_count() {
    let fixture = Fixture::unlocked();
    fixture.add_account("alice");
    let state = &fixture.state;
    state.create_group("Work").unwrap();
    let id: Uuid = state.list_entries().unwrap()[0].id.parse().unwrap();
    let wrong = secret("not the password");

    for _ in 0..2 {
      assert!(state.export_entry_qr(id, &wrong).is_err());
      assert!(state.delete_group_and_entries("work", &wrong).is_err());
    }
    assert_eq!(
      state.export_entry_qr(id, &wrong).unwrap_err().kind(),
      AppErrorKind::WrongPassword
    );
    let kinds = [
      state.export_entry_qr(id, &secret(PASSWORD)).err(),
      state
        .delete_group_and_entries("work", &secret(PASSWORD))
        .err(),
      state.unlock_vault(&secret(PASSWORD)).err(),
    ]
    .map(|error| error.map(|error| error.kind()));
    assert_eq!(kinds, [Some(AppErrorKind::TooManyAttempts); 3]);
    assert!(state.is_unlocked(), "what is open stays open");
  }

  #[test]
  fn passwords_tried_at_once_are_all_counted() {
    let fixture = locked();
    let state = &fixture.state;
    std::thread::scope(|scope| {
      for _ in 0..12 {
        scope.spawn(|| try_password(state, "not the password"));
      }
    });
    assert_eq!(lock(&state.attempts).failures, 5);
  }

  #[test]
  fn an_error_that_is_not_about_the_password_is_not_counted() {
    let fixture = Fixture::new();
    for _ in 0..6 {
      assert_eq!(
        try_password(&fixture.state, PASSWORD),
        Some(AppErrorKind::VaultNotFound)
      );
    }
    assert_eq!(fixture.state.password_wait(), 0);
  }

  #[test]
  fn a_new_vault_starts_without_a_wait() {
    let fixture = locked();
    fail(&fixture.state, 5);
    fs::remove_file(fixture.state.paths.vault()).unwrap();
    fixture.state.create_vault(&secret(PASSWORD)).unwrap();
    assert_eq!(fixture.state.password_wait(), 0);
  }

  #[test]
  fn a_garbled_count_is_none() {
    let mut fixture = locked();
    for garbled in ["", "many", "8", "8 soon", "-8 9999999999"] {
      fs::write(path(fixture.state.paths.vault()), garbled).unwrap();
      fixture = fixture.restart();
      assert_eq!(fixture.state.password_wait(), 0, "{garbled:?}");
    }
    assert_eq!(try_password(&fixture.state, PASSWORD), None);
  }
}
