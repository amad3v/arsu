//! The minimum strength for passwords that protect a copy of every seed:
//! a new master password, and the password of an encrypted export.
//!
//! Argon2id and scrypt make each guess expensive, but no key derivation
//! makes `1234` safe. The policy is a length floor and a refusal of what
//! is easy to guess (common passwords, sequences, repeats), as NIST SP
//! 800-63B recommends over composition rules; it applies when a password
//! is chosen, never to unlocking, so vaults created before it keep opening.

use zxcvbn::{Score, feedback::Feedback, zxcvbn};

use crate::{dto::SecretString, error::AppError};

/// The minimum length of a new password, in Unicode scalar values.
pub const MIN_PASSWORD_CHARS: usize = 12;

/// The lowest estimate accepted for a new password: at least 10^8 guesses,
/// "safely unguessable" once each one costs a slow key derivation.
const MIN_SCORE: Score = Score::Three;

/// Accepts a new password, or says what is wrong with it. (The estimator
/// frees its own copies of parts of it, but does not zeroize them.)
///
/// # Errors
///
/// Returns [`AppError::WeakPassword`] if `password` is shorter than
/// [`MIN_PASSWORD_CHARS`], or [`AppError::GuessablePassword`].
pub fn ensure_strong(password: &SecretString) -> Result<(), AppError> {
  if password.expose().chars().count() < MIN_PASSWORD_CHARS {
    return Err(AppError::WeakPassword);
  }
  let estimate = zxcvbn(password.expose(), &["arsu"]);
  if estimate.score() >= MIN_SCORE {
    return Ok(());
  }
  Err(AppError::GuessablePassword(
    estimate.feedback().and_then(Feedback::warning),
  ))
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::error::AppErrorKind;

  fn check(password: &str) -> Result<(), AppError> {
    ensure_strong(&SecretString::from(password.to_owned()))
  }

  #[test]
  fn passwords_need_twelve_characters() {
    assert!(matches!(check(""), Err(AppError::WeakPassword)));
    assert!(matches!(check("elevenchars"), Err(AppError::WeakPassword)));
    assert!(check("twelve chars").is_ok());
  }

  #[test]
  fn length_counts_characters_not_bytes() {
    // 11 characters, 14 bytes in UTF-8.
    assert!(matches!(check("fée sur été"), Err(AppError::WeakPassword)));
    assert!(check("lampe fenêtre jardin").is_ok());
  }

  #[test]
  fn long_but_easy_to_guess_is_refused() {
    for password in [
      "01234567890123",
      "aaaaaaaaaaaaaa",
      "passwordpassword",
      "Password1234!",
      "iloveyou2024!",
      "qwertyuiopas",
      "arsuarsuarsu",
    ] {
      let error = check(password).unwrap_err();
      assert_eq!(error.kind(), AppErrorKind::WeakPassword, "{password}");
      assert!(!error.message().contains(password));
    }
  }

  #[test]
  fn the_refusal_says_why_and_what_to_do() {
    assert_eq!(
      check("01234567890123").unwrap_err().message(),
      "Sequences like abc or 6543 are easy to guess. Use a few unrelated words instead."
    );
  }

  #[test]
  fn passphrases_and_random_passwords_pass() {
    for password in [
      "correct horse battery staple",
      "blue table seven",
      "vK9#mQ2x!pLw",
      "كلمة السر الطويلة",
    ] {
      assert!(check(password).is_ok(), "{password}");
    }
  }
}
