//! Accounts kept twice under different names: finding them, and removing
//! the extra copies.

use std::collections::BTreeMap;

use otp::Algorithm;
use uuid::Uuid;

use crate::{Entry, OtpConfig, SecretBytes, Tombstone, VaultPayload};

/// [`VaultPayload::remove_duplicates`] was asked to remove an account that
/// is not, or no longer, a later copy of another.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the accounts have changed: look for duplicates again")]
pub struct NotADuplicate;

/// Everything a code is computed from, except an HOTP counter: accounts
/// that share it give the same codes, whatever they are called.
///
/// Unlike [`crate::AccountKey`], it ignores the names and compares every
/// setting: with the same secret but another period, say, the codes differ
/// and only the user can tell which copy is right.
///
/// An in-memory key only, as it holds the secret.
#[derive(PartialEq, Eq)]
struct CodeKey {
  secret: SecretBytes,
  algorithm: Algorithm,
  digits: u8,
  /// `None` for HOTP.
  period: Option<u64>,
}

impl From<&OtpConfig> for CodeKey {
  fn from(otp: &OtpConfig) -> Self {
    let (secret, algorithm, digits, period) = match otp {
      OtpConfig::Totp {
        secret,
        algorithm,
        digits,
        period,
      } => (secret, algorithm, digits, Some(*period)),
      OtpConfig::Hotp {
        secret,
        algorithm,
        digits,
        counter: _,
      } => (secret, algorithm, digits, None),
    };
    Self {
      secret: secret.clone(),
      algorithm: *algorithm,
      digits: *digits,
      period,
    }
  }
}

impl VaultPayload {
  /// The accounts that give the same codes, one set for each: the copy to
  /// keep first, then the others.
  ///
  /// The copy to keep is always the one with the smallest id, which is the
  /// first one added. It must not be a choice: if two devices kept
  /// different copies, their next sync would delete both.
  #[must_use]
  pub fn duplicates(&self) -> Vec<Vec<&Entry>> {
    let mut entries: Vec<&Entry> = self.entries.iter().collect();
    entries.sort_by_key(|entry| entry.id);

    let mut sets: Vec<(CodeKey, Vec<&Entry>)> = Vec::new();
    for entry in entries {
      let key = CodeKey::from(&entry.otp);
      match sets.iter_mut().find(|(other, _)| *other == key) {
        Some((_, set)) => set.push(entry),
        None => sets.push((key, vec![entry])),
      }
    }
    sets
      .into_iter()
      .map(|(_, set)| set)
      .filter(|set| set.len() > 1)
      .collect()
  }

  /// Removes copies listed by [`Self::duplicates`], at `now` (Unix
  /// seconds). Each leaves a tombstone naming the kept copy as its
  /// successor, as when sync merges two copies. The kept one takes the
  /// highest HOTP counter and, if it has no group, the first found on the
  /// removed ones.
  ///
  /// Its `updated_at` stays, so a move made on another device wins over a
  /// group taken this way.
  ///
  /// # Errors
  ///
  /// [`NotADuplicate`] if an id is not a copy that can go; nothing changes
  /// then.
  pub fn remove_duplicates(&mut self, ids: &[Uuid], now: u64) -> Result<(), NotADuplicate> {
    let kept_for: BTreeMap<Uuid, Uuid> = self
      .duplicates()
      .iter()
      .flat_map(|set| set[1..].iter().map(|copy| (copy.id, set[0].id)))
      .collect();
    let removals = ids
      .iter()
      .map(|id| Ok((*id, *kept_for.get(id).ok_or(NotADuplicate)?)))
      .collect::<Result<BTreeMap<Uuid, Uuid>, NotADuplicate>>()?;

    for (id, kept_id) in removals {
      let Some(position) = self.entries.iter().position(|entry| entry.id == id) else {
        continue;
      };
      let removed = self.entries.remove(position);
      let removed_counter = match removed.otp {
        OtpConfig::Hotp { counter, .. } => Some(counter),
        OtpConfig::Totp { .. } => None,
      };
      if let Some(kept) = self.entry_mut(kept_id) {
        if let (OtpConfig::Hotp { counter, .. }, Some(seen)) = (&mut kept.otp, removed_counter) {
          *counter = (*counter).max(seen);
        }
        if kept.group.is_none() {
          kept.group.clone_from(&removed.group);
        }
      }
      self.tombstones.push(Tombstone {
        id,
        deleted_at: now,
        successor: Some(kept_id),
        hotp_counter: removed_counter,
      });
    }
    Ok(())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn totp(id: u128, label: &str, secret: &[u8]) -> Entry {
    Entry {
      id: Uuid::from_u128(id),
      issuer: None,
      account_label: label.to_owned(),
      otp: OtpConfig::Totp {
        secret: secret.to_vec().into(),
        algorithm: Algorithm::Sha1,
        digits: 6,
        period: 30,
      },
      icon: None,
      tags: Vec::new(),
      group: None,
      notes: None,
      created_at: 100,
      updated_at: 100,
    }
  }

  fn hotp(id: u128, label: &str, counter: u64) -> Entry {
    Entry {
      otp: OtpConfig::Hotp {
        secret: b"seed".to_vec().into(),
        algorithm: Algorithm::Sha1,
        digits: 6,
        counter,
      },
      ..totp(id, label, b"")
    }
  }

  fn payload(entries: Vec<Entry>) -> VaultPayload {
    VaultPayload {
      entries,
      ..VaultPayload::new()
    }
  }

  fn labels(payload: &VaultPayload) -> Vec<Vec<&str>> {
    let sets = payload.duplicates();
    sets
      .iter()
      .map(|set| set.iter().map(|e| e.account_label.as_str()).collect())
      .collect()
  }

  #[test]
  fn copies_are_found_whatever_their_names_the_first_added_first() {
    let payload = payload(vec![
      totp(3, "renamed", b"one"),
      totp(1, "original", b"one"),
      totp(2, "other", b"two"),
    ]);
    assert_eq!(labels(&payload), [["original", "renamed"]]);
  }

  #[test]
  fn accounts_whose_codes_differ_are_not_duplicates() {
    let mut others: Vec<Entry> = (2..5).map(|id| totp(id, "a", b"seed")).collect();
    let settings = [
      (Algorithm::Sha256, 6, 30),
      (Algorithm::Sha1, 8, 30),
      (Algorithm::Sha1, 6, 60),
    ];
    for (entry, (algorithm, digits, period)) in others.iter_mut().zip(settings) {
      entry.otp = OtpConfig::Totp {
        secret: b"seed".to_vec().into(),
        algorithm,
        digits,
        period,
      };
    }
    others.push(totp(1, "a", b"seed"));
    others.push(hotp(5, "a", 0));
    others.push(totp(6, "a", b"another seed"));
    assert!(payload(others).duplicates().is_empty());
  }

  #[test]
  fn the_kept_copy_takes_the_highest_counter_and_a_group() {
    let mut grouped = hotp(2, "copy", 9);
    grouped.group = Some("work".to_owned());
    let mut payload = payload(vec![hotp(1, "kept", 4), grouped, hotp(3, "third", 7)]);

    let ids = [Uuid::from_u128(2), Uuid::from_u128(3)];
    payload.remove_duplicates(&ids, 500).unwrap();

    assert_eq!(payload.entries.len(), 1);
    let kept = &payload.entries[0];
    assert_eq!(kept.account_label, "kept");
    assert_eq!(kept.group.as_deref(), Some("work"));
    assert_eq!(kept.updated_at, 100);
    assert!(matches!(kept.otp, OtpConfig::Hotp { counter: 9, .. }));
    assert_eq!(
      payload.tombstones[0],
      Tombstone {
        id: ids[0],
        deleted_at: 500,
        successor: Some(Uuid::from_u128(1)),
        hotp_counter: Some(9),
      }
    );
  }

  #[test]
  fn a_group_already_set_is_kept() {
    let mut first = totp(1, "a", b"seed");
    first.group = Some("home".to_owned());
    let mut second = totp(2, "b", b"seed");
    second.group = Some("work".to_owned());
    let mut payload = payload(vec![first, second]);
    payload
      .remove_duplicates(&[Uuid::from_u128(2)], 500)
      .unwrap();
    assert_eq!(payload.entries[0].group.as_deref(), Some("home"));
  }

  #[test]
  fn the_last_copy_can_never_be_removed() {
    let mut payload = payload(vec![totp(1, "a", b"seed"), totp(2, "b", b"seed")]);
    let [first, second] = [Uuid::from_u128(1), Uuid::from_u128(2)];

    // The copy to keep, both copies, and an account that isn't there.
    for ids in [&[first][..], &[second, first], &[second, Uuid::nil()]] {
      assert_eq!(payload.remove_duplicates(ids, 500), Err(NotADuplicate));
      assert_eq!(payload.entries.len(), 2);
      assert!(payload.tombstones.is_empty());
    }

    // Asked twice for the same copy, and again once it is gone.
    payload.remove_duplicates(&[second, second], 500).unwrap();
    assert_eq!(
      payload.remove_duplicates(&[second], 500),
      Err(NotADuplicate)
    );
    assert_eq!(payload.entries[0].id, first);
    assert_eq!(payload.tombstones.len(), 1);
  }
}
