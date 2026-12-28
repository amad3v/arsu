//! Every type that crosses the IPC boundary, in either direction.
//!
//! These are deliberately separate from the internal types they are
//! built from (`vault_core::Entry`, `otp::Algorithm`, …): this module is
//! the one place that answers "exactly what does the frontend see", and
//! a change to an internal representation cannot silently change the
//! wire format. The one exception is [`Theme`], whose lowercase form is
//! the same in the settings file and on the wire by design. Each type is
//! named after its TypeScript mirror in `src/types/api.ts`, and
//! the tests at the bottom pin the JSON shapes.
//!
//! Secret material crosses IPC in exactly these places, and nowhere else:
//! - inbound, as [`SecretString`]: master and export passwords, the
//!   secret of a manually entered account, and `otpauth://` URIs (which
//!   carry the secret). The user types or pastes these into the `WebView`,
//!   so they cannot avoid it.
//! - outbound, as [`SecretText`]: the QR code of a single entry, which
//!   encodes its secret. It is only produced after the master password
//!   has been re-verified (`AppState::export_entry_qr`).
//!
//! Everything else going out is non-secret: summaries, codes, ids.

use std::{fmt, mem};

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use uuid::Uuid;
use zeroize::Zeroizing;

use otp::Totp;
pub use storage::Theme;
use vault_core::{Entry, OtpConfig, PublicKey};
use vault_sync::invitation::Invitation;

use crate::error::AppError;

/// Text that is, or contains, a secret: a password, a base32 secret or
/// an `otpauth://` URI. Zeroized when dropped, and redacted in `Debug`.
///
/// Deserialized from a JSON string. The JSON the string was parsed from
/// is Tauri's to keep or free, so this bounds how long *this* copy
/// lives rather than guaranteeing no other copy exists.
pub struct SecretString(Zeroizing<String>);

impl SecretString {
  #[must_use]
  pub fn expose(&self) -> &str {
    &self.0
  }

  /// Hands the text over without copying it, for an API that takes a
  /// `String` and zeroizes it itself (as `qr::parse_manual_entry` does).
  fn into_string(mut self) -> String {
    mem::take(&mut *self.0)
  }
}

impl From<String> for SecretString {
  fn from(text: String) -> Self {
    Self(Zeroizing::new(text))
  }
}

impl fmt::Debug for SecretString {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    f.write_str("SecretString(<redacted>)")
  }
}

impl<'de> Deserialize<'de> for SecretString {
  fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
    String::deserialize(deserializer).map(Self::from)
  }
}

/// Text sent to the frontend that carries secret material: an entry's QR
/// code (an SVG document of its `otpauth://` URI, secret included), or a
/// sync invitation's QR code and text code. Serialized as a plain
/// string; zeroized when dropped; redacted from `Debug`.
pub struct SecretText(Zeroizing<String>);

impl From<String> for SecretText {
  fn from(text: String) -> Self {
    Self(Zeroizing::new(text))
  }
}

impl From<Zeroizing<String>> for SecretText {
  fn from(text: Zeroizing<String>) -> Self {
    Self(text)
  }
}

impl SecretText {
  #[must_use]
  pub fn as_str(&self) -> &str {
    &self.0
  }
}

impl fmt::Debug for SecretText {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    f.write_str("SecretText(<redacted>)")
  }
}

impl Serialize for SecretText {
  fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&self.0)
  }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OtpType {
  Totp,
  Hotp,
}

/// One vault entry as the entry list shows it: everything but the
/// secret and the HOTP counter.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntrySummary {
  pub id: String,
  pub issuer: Option<String>,
  pub account_label: String,
  pub otp_type: OtpType,
  pub digits: u8,
  /// The TOTP time step in seconds; `None` for HOTP.
  pub period: Option<u64>,
  /// The id of the group it is in.
  pub group_id: Option<String>,
}

impl From<&Entry> for EntrySummary {
  fn from(entry: &Entry) -> Self {
    let (otp_type, digits, period) = match &entry.otp {
      OtpConfig::Totp { digits, period, .. } => (OtpType::Totp, *digits, Some(*period)),
      OtpConfig::Hotp { digits, .. } => (OtpType::Hotp, *digits, None),
    };
    Self {
      id: entry.id.to_string(),
      issuer: entry.issuer.clone(),
      account_label: entry.account_label.clone(),
      otp_type,
      digits,
      period,
      group_id: entry.group.clone(),
    }
  }
}

/// One account group.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupSummary {
  /// How commands name it. A rename changes it.
  pub id: String,
  pub name: String,
  /// This device shows it folded.
  pub folded: bool,
}

/// A computed code: the only form an entry's secret takes on its way
/// to the frontend, besides [`SecretText`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeResponse {
  pub code: String,
  /// Seconds until `code` expires (`1..=period`); `None` for HOTP, whose
  /// codes do not expire on a timer.
  pub expires_in_seconds: Option<u64>,
  /// The code that replaces `code` when it expires; `None` for HOTP.
  pub next_code: Option<String>,
}

impl CodeResponse {
  /// The TOTP code for the time step containing `unix_time`, with its
  /// successor.
  #[must_use]
  pub fn totp(totp: &Totp<'_>, unix_time: u64) -> Self {
    Self {
      code: totp.generate(unix_time),
      expires_in_seconds: Some(totp.seconds_remaining(unix_time)),
      next_code: Some(totp.next_code(unix_time)),
    }
  }

  #[must_use]
  pub fn hotp(code: String) -> Self {
    Self {
      code,
      expires_in_seconds: None,
      next_code: None,
    }
  }
}

/// An error the interface ran into, for the diagnostic log.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiError {
  /// What kind of error it is, as the `Error` names itself (`TypeError`).
  #[serde(default)]
  pub name: Option<String>,
  /// What went wrong, as the `Error` says it.
  pub message: String,
  /// Where, as the `Error`'s stack trace says it.
  pub stack: Option<String>,
  /// Whether the interface could not go on (it showed its error screen).
  pub fatal: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Algorithm {
  Sha1,
  Sha256,
  Sha512,
}

impl From<Algorithm> for otp::Algorithm {
  fn from(algorithm: Algorithm) -> Self {
    match algorithm {
      Algorithm::Sha1 => Self::Sha1,
      Algorithm::Sha256 => Self::Sha256,
      Algorithm::Sha512 => Self::Sha512,
    }
  }
}

/// The scheme-specific half of [`ManualEntryInput`], flattened into it:
/// `"type": "totp"` with a `period`, or `"type": "hotp"` with a
/// `counter`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ManualOtpParams {
  Totp { period: u64 },
  Hotp { counter: u64 },
}

impl From<ManualOtpParams> for qr::OtpParams {
  fn from(params: ManualOtpParams) -> Self {
    match params {
      ManualOtpParams::Totp { period } => Self::Totp { period },
      ManualOtpParams::Hotp { counter } => Self::Hotp { counter },
    }
  }
}

/// What the "add account manually" form sends. There are no defaults
/// here on purpose: the form pre-fills the usual values (SHA1, 6 digits,
/// 30 s) and sends what the user confirmed.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualEntryInput {
  pub issuer: Option<String>,
  pub account_label: String,
  pub secret_base32: SecretString,
  pub algorithm: Algorithm,
  pub digits: u8,
  #[serde(flatten)]
  pub params: ManualOtpParams,
}

impl From<ManualEntryInput> for qr::ManualEntryInput {
  fn from(input: ManualEntryInput) -> Self {
    Self {
      issuer: input.issuer,
      account_label: input.account_label,
      secret_base32: input.secret_base32.into_string(),
      algorithm: input.algorithm.into(),
      digits: input.digits,
      params: input.params.into(),
    }
  }
}

/// Parses an entry id sent by the frontend.
///
/// # Errors
///
/// Returns [`AppError::InvalidEntryId`] if `id` is not a UUID.
pub fn parse_entry_id(id: &str) -> Result<Uuid, AppError> {
  Uuid::parse_str(id).map_err(|_| AppError::InvalidEntryId(id.to_owned()))
}

/// As [`parse_entry_id`], for several.
///
/// # Errors
///
/// [`AppError::InvalidEntryId`] for the first that is not a UUID.
pub fn parse_entry_ids(ids: &[String]) -> Result<Vec<Uuid>, AppError> {
  ids.iter().map(|id| parse_entry_id(id)).collect()
}

/// Another authenticator's backup format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ImportFormat {
  /// An Aegis vault export (`.json`), plain or encrypted.
  Aegis,
  /// A 2FAS backup (`.2fas`), plain or encrypted.
  Twofas,
}

/// A file the user picked for import. The path stays in Rust; the
/// frontend gets a token to import it with, and a name to show.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedFile {
  pub token: String,
  /// The file name, for display only (lossily converted to UTF-8).
  pub file_name: String,
  /// The backup's format, told from its content; its name can be anything.
  pub format: ImportFormat,
}

/// The result of an import: the ids of the new entries, and the entries
/// left out, each with the reason.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
  pub imported_ids: Vec<String>,
  /// Entries that are not valid accounts.
  pub skipped: Vec<SkippedEntry>,
  /// Valid accounts already in the vault, or repeated in the file.
  pub duplicates: Vec<SkippedEntry>,
}

/// The sync screen's view of the vault's devices.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOverview {
  pub this_device: SyncDevice,
  /// The other trusted devices, in the order they were added.
  pub devices: Vec<SyncDevice>,
}

/// A device of the vault.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDevice {
  /// Its public key, in hex: how commands name it.
  pub id: String,
  pub name: String,
  /// The key's first 8 bytes, as four groups of four hex digits, for
  /// people to compare between screens.
  pub fingerprint: String,
  /// When it was added, in Unix seconds.
  pub added_at: u64,
}

impl SyncDevice {
  #[must_use]
  pub fn new(public_key: &PublicKey, name: &str, added_at: u64) -> Self {
    Self {
      id: hex::encode(public_key.0),
      name: name.to_owned(),
      fingerprint: public_key.fingerprint(),
      added_at,
    }
  }
}

/// An invitation to show: as a QR code, and as a code to
/// type. Both carry the pairing secret.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncInvitation {
  pub qr_svg: SecretText,
  pub code: SecretText,
  /// Unix seconds.
  pub expires_at: u64,
}

impl SyncInvitation {
  /// The invitation as the interface shows it: its QR code rendered as
  /// SVG, and its text code.
  ///
  /// # Errors
  ///
  /// [`AppError::Account`] (`QrEncode`) if the QR code cannot be drawn.
  pub fn new(invitation: &Invitation, expires_at: u64) -> Result<Self, AppError> {
    Ok(Self {
      qr_svg: SecretText::from(qr::encode_qr_svg(&invitation.qr_text())?),
      code: SecretText::from(invitation.code()),
      expires_at,
    })
  }
}

/// An Arsu device nearby, as a Bluetooth scan found it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NearbyDevice {
  /// Its Bluetooth address: how commands name it.
  pub address: String,
  /// Whether it is waiting for a device to pair (it shows an invitation).
  pub pairing: bool,
}

/// What a sync changed here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSummary {
  /// The other device's name for itself.
  pub peer_name: String,
  pub added: usize,
  pub updated: usize,
  pub deleted: usize,
  /// Whether the other device was paired by this sync.
  pub paired: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkippedEntry {
  /// How the source file names the entry.
  pub label: String,
  /// Why it was left out, written for the user.
  pub reason: String,
}

impl From<&interop::SkippedEntry> for SkippedEntry {
  fn from(skipped: &interop::SkippedEntry) -> Self {
    Self {
      label: skipped.label.clone(),
      reason: skipped.reason.to_string(),
    }
  }
}

/// Whether the phone looks rooted, and whether the user accepted the risk
/// of keeping the vault on it. `accepted` is only ever `true` when
/// `rooted` is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCheck {
  pub rooted: bool,
  pub accepted: bool,
}

/// Biometric unlock, as the settings and the unlock screen show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiometricStatus {
  /// This platform has biometric unlock (Android).
  pub supported: bool,
  /// A strong biometric (a fingerprint, or a secure face unlock) is set
  /// up and usable now.
  pub available: bool,
  /// Why not, when not: `no-hardware`, `not-enrolled`, `unavailable`,
  /// `update-required` or `unsupported`.
  pub reason: Option<String>,
  /// The user turned it on, and it has not been turned off since.
  pub enabled: bool,
}

/// What the About dialog shows: the app, what it runs on, and where it
/// keeps its files. Paths are lossily converted to UTF-8, for display.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AboutInfo {
  pub name: String,
  pub version: String,
  pub tauri_version: String,
  /// The engine the interface runs in: `WebKitGTK` on Linux, Android
  /// System `WebView` on Android.
  pub webview_name: String,
  /// The `WebView`'s version, or `None` if it cannot be read.
  pub webview_version: Option<String>,
  /// The vault version this app writes and syncs with, not the file's:
  /// devices sync only with the same one.
  pub vault_version: u16,
  /// Where the vault is; `None` on Android, which shows no paths.
  pub vault_path: Option<String>,
  /// Where the settings are; `None` on Android.
  pub settings_path: Option<String>,
}

/// A page of the project's the About dialog links to. The frontend names
/// one; the URL itself is fixed in Rust, so the `WebView` can't have any
/// other address opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AppLink {
  Website,
  Issues,
}

/// What a diagnostic report holds, shown to the user before they save
/// it: its `environment.json` whole, and its latest records.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticReportPreview {
  /// The name the save dialog suggests.
  pub file_name: String,
  /// The zip file's size.
  pub bytes: usize,
  /// `environment.json`: what the app and the device are, and the state
  /// the app is in.
  pub environment: String,
  /// The records the report's log files hold.
  pub records: usize,
  /// The latest records, one JSON object per line, oldest first.
  pub latest: String,
  /// How many records `latest` holds.
  pub latest_records: usize,
}

/// The settings in effect.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
  pub theme: Theme,
  pub auto_lock_minutes: u32,
  pub clipboard_clear_seconds: u32,
  /// The account list opens one group at a time rather than several.
  pub one_group_open: bool,
}

impl From<&storage::Settings> for Settings {
  fn from(settings: &storage::Settings) -> Self {
    Self {
      theme: settings.theme,
      auto_lock_minutes: settings.auto_lock_minutes.get(),
      clipboard_clear_seconds: settings.clipboard_clear_seconds.get(),
      one_group_open: settings.one_group_open,
    }
  }
}

/// A change to the settings: each field that is present (and not
/// `null`) replaces the current value; the others are kept.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsUpdate {
  #[serde(default)]
  pub theme: Option<Theme>,
  #[serde(default)]
  pub auto_lock_minutes: Option<u32>,
  #[serde(default)]
  pub clipboard_clear_seconds: Option<u32>,
  #[serde(default)]
  pub one_group_open: Option<bool>,
}

impl SettingsUpdate {
  /// `settings` with this update applied.
  ///
  /// # Errors
  ///
  /// Returns [`storage::InvalidSetting`] if a value is outside what the
  /// app supports.
  pub fn apply_to(
    self,
    settings: &storage::Settings,
  ) -> Result<storage::Settings, storage::InvalidSetting> {
    Ok(storage::Settings {
      theme: self.theme.unwrap_or(settings.theme),
      auto_lock_minutes: self
        .auto_lock_minutes
        .map_or(Ok(settings.auto_lock_minutes), TryInto::try_into)?,
      clipboard_clear_seconds: self
        .clipboard_clear_seconds
        .map_or(Ok(settings.clipboard_clear_seconds), TryInto::try_into)?,
      one_group_open: self.one_group_open.unwrap_or(settings.one_group_open),
    })
  }
}

#[cfg(test)]
mod tests {
  #[test]
  fn an_invitation_is_shown_as_a_qr_code_and_a_code_that_read_back() {
    let invitation = vault_sync::invitation::Invitation {
      secret: vault_sync::noise::PairingSecret::from_bytes([7; 32]),
      inviter: PublicKey([9; vault_core::PUBLIC_KEY_LEN]),
    };

    let shown = SyncInvitation::new(&invitation, 1_234).unwrap();

    assert!(shown.qr_svg.as_str().contains("<svg"));
    assert_eq!(
      vault_sync::invitation::parse_code(shown.code.as_str()).unwrap(),
      invitation.secret
    );
    assert_eq!(shown.expires_at, 1_234);
    assert_eq!(format!("{shown:?}").matches("<redacted>").count(), 2);
  }

  use serde_json::{Value, json};
  use storage::{AutoLockMinutes, ClipboardClearSeconds, InvalidSetting};

  use super::*;

  fn wire<T: Serialize>(value: &T) -> Value {
    serde_json::to_value(value).unwrap()
  }

  fn entry(otp: OtpConfig) -> Entry {
    Entry {
      id: Uuid::nil(),
      issuer: Some("Example".to_owned()),
      account_label: "alice".to_owned(),
      otp,
      icon: None,
      tags: Vec::new(),
      group: None,
      notes: None,
      created_at: 0,
      updated_at: 0,
    }
  }

  #[test]
  fn entry_summaries_carry_the_period_but_never_the_secret_or_counter() {
    let totp = entry(OtpConfig::Totp {
      secret: b"secret".to_vec().into(),
      algorithm: otp::Algorithm::Sha1,
      digits: 6,
      period: 45,
    });
    let hotp = entry(OtpConfig::Hotp {
      secret: b"secret".to_vec().into(),
      algorithm: otp::Algorithm::Sha1,
      digits: 8,
      counter: 7,
    });

    assert_eq!(
      wire(&EntrySummary::from(&totp)),
      json!({
        "id": "00000000-0000-0000-0000-000000000000",
        "issuer": "Example",
        "accountLabel": "alice",
        "otpType": "totp",
        "digits": 6,
        "period": 45,
        "groupId": null,
      })
    );
    assert_eq!(
      wire(&EntrySummary::from(&hotp)),
      json!({
        "id": "00000000-0000-0000-0000-000000000000",
        "issuer": "Example",
        "accountLabel": "alice",
        "otpType": "hotp",
        "digits": 8,
        "period": null,
        "groupId": null,
      })
    );
  }

  #[test]
  fn totp_codes_come_with_their_expiry_and_successor() {
    // RFC 6238 Appendix B, SHA1, truncated to 6 digits: T = 59 is in
    // the step [30, 60), the next step starts at 60.
    let totp = Totp::new(b"12345678901234567890", otp::Algorithm::Sha1, 6, 30).unwrap();

    assert_eq!(
      wire(&CodeResponse::totp(&totp, 59)),
      json!({ "code": "287082", "expiresInSeconds": 1, "nextCode": totp.generate(60) })
    );
    assert_eq!(
      wire(&CodeResponse::hotp("755224".to_owned())),
      json!({ "code": "755224", "expiresInSeconds": null, "nextCode": null })
    );
  }

  #[test]
  fn manual_entries_are_flat_with_a_type_tag() {
    let totp: ManualEntryInput = serde_json::from_value(json!({
      "issuer": null,
      "accountLabel": "alice",
      "secretBase32": "JBSWY3DPEHPK3PXP",
      "algorithm": "sha256",
      "digits": 6,
      "type": "totp",
      "period": 30,
    }))
    .unwrap();
    assert_eq!(totp.algorithm, Algorithm::Sha256);
    assert_eq!(totp.params, ManualOtpParams::Totp { period: 30 });
    assert_eq!(totp.secret_base32.expose(), "JBSWY3DPEHPK3PXP");

    let hotp: ManualEntryInput = serde_json::from_value(json!({
      "issuer": "Example",
      "accountLabel": "alice",
      "secretBase32": "JBSWY3DPEHPK3PXP",
      "algorithm": "sha1",
      "digits": 6,
      "type": "hotp",
      "counter": 5,
    }))
    .unwrap();
    assert_eq!(hotp.params, ManualOtpParams::Hotp { counter: 5 });

    let converted = qr::ManualEntryInput::from(hotp);
    assert_eq!(converted.secret_base32, "JBSWY3DPEHPK3PXP");
    assert_eq!(converted.params, qr::OtpParams::Hotp { counter: 5 });
  }

  #[test]
  fn secrets_are_redacted_in_debug_output() {
    let input: ManualEntryInput = serde_json::from_value(json!({
      "issuer": null,
      "accountLabel": "alice",
      "secretBase32": "JBSWY3DPEHPK3PXP",
      "algorithm": "sha1",
      "digits": 6,
      "type": "totp",
      "period": 30,
    }))
    .unwrap();
    let debug = format!("{input:?}");
    assert!(!debug.contains("JBSWY3DPEHPK3PXP"), "{debug}");
    assert!(debug.contains("<redacted>"), "{debug}");

    let svg = SecretText::from("<svg>secret</svg>".to_owned());
    assert_eq!(format!("{svg:?}"), "SecretText(<redacted>)");
  }

  #[test]
  fn a_qr_svg_goes_out_as_a_plain_string() {
    let svg = SecretText::from("<svg/>".to_owned());
    assert_eq!(wire(&svg), json!("<svg/>"));
  }

  #[test]
  fn import_types_have_the_documented_shapes() {
    assert_eq!(wire(&ImportFormat::Twofas), json!("twofas"));

    let picked = PickedFile {
      token: "t".to_owned(),
      file_name: "backup.json".to_owned(),
      format: ImportFormat::Aegis,
    };
    assert_eq!(
      wire(&picked),
      json!({ "token": "t", "fileName": "backup.json", "format": "aegis" })
    );

    let summary = ImportSummary {
      imported_ids: vec!["id".to_owned()],
      skipped: vec![SkippedEntry {
        label: "a".to_owned(),
        reason: "why".to_owned(),
      }],
      duplicates: vec![SkippedEntry::from(&interop::SkippedEntry {
        label: "b".to_owned(),
        reason: interop::SkipReason::AlreadyInVault,
      })],
    };
    assert_eq!(
      wire(&summary),
      json!({
        "importedIds": ["id"],
        "skipped": [{ "label": "a", "reason": "why" }],
        "duplicates": [{ "label": "b", "reason": "already in the vault" }],
      })
    );
  }

  #[test]
  fn settings_go_out_in_camel_case() {
    assert_eq!(
      wire(&Settings::from(&storage::Settings::default())),
      json!({
        "theme": "system",
        "autoLockMinutes": 5,
        "clipboardClearSeconds": 20,
        "oneGroupOpen": false,
      })
    );
  }

  #[test]
  fn a_settings_update_changes_only_the_fields_it_names() {
    let update: SettingsUpdate = serde_json::from_value(json!({ "autoLockMinutes": 15 })).unwrap();
    let current = storage::Settings {
      theme: Theme::Dark,
      one_group_open: true,
      ..storage::Settings::default()
    };

    let updated = update.apply_to(&current).unwrap();

    assert_eq!(updated.theme, Theme::Dark);
    assert!(updated.one_group_open);
    assert_eq!(updated.auto_lock_minutes.get(), 15);
    assert_eq!(
      updated.clipboard_clear_seconds,
      ClipboardClearSeconds::DEFAULT
    );

    let everything: SettingsUpdate = serde_json::from_value(json!({
      "theme": "light", "autoLockMinutes": 1, "clipboardClearSeconds": 60,
      "oneGroupOpen": true,
    }))
    .unwrap();
    assert_eq!(
      everything.apply_to(&current).unwrap(),
      storage::Settings {
        theme: Theme::Light,
        auto_lock_minutes: AutoLockMinutes::try_from(1).unwrap(),
        clipboard_clear_seconds: ClipboardClearSeconds::try_from(60).unwrap(),
        one_group_open: true,
      }
    );
  }

  #[test]
  fn a_settings_update_rejects_unsupported_values() {
    let update = SettingsUpdate {
      auto_lock_minutes: Some(3),
      ..SettingsUpdate::default()
    };
    assert_eq!(
      update.apply_to(&storage::Settings::default()),
      Err(InvalidSetting::AutoLockMinutes(3))
    );

    let update = SettingsUpdate {
      clipboard_clear_seconds: Some(5),
      ..SettingsUpdate::default()
    };
    assert_eq!(
      update.apply_to(&storage::Settings::default()),
      Err(InvalidSetting::ClipboardClearSeconds(5))
    );
    assert!(serde_json::from_value::<SettingsUpdate>(json!({ "theme": "drak" })).is_err());
  }

  #[test]
  fn entry_ids_must_be_uuids() {
    assert_eq!(
      parse_entry_id("00000000-0000-0000-0000-000000000000").unwrap(),
      Uuid::nil()
    );
    assert!(matches!(
      parse_entry_id("nope"),
      Err(AppError::InvalidEntryId(id)) if id == "nope"
    ));
  }

  #[test]
  fn about_info_and_links_on_the_wire() {
    let info = AboutInfo {
      name: "Arsu".to_owned(),
      version: "1.0.0".to_owned(),
      tauri_version: "2.11.6".to_owned(),
      webview_name: "WebKitGTK".to_owned(),
      webview_version: Some("2.50.1".to_owned()),
      vault_version: 3,
      vault_path: Some("/v".to_owned()),
      settings_path: Some("/s".to_owned()),
    };
    assert_eq!(
      wire(&info),
      json!({
        "name": "Arsu",
        "version": "1.0.0",
        "tauriVersion": "2.11.6",
        "webviewName": "WebKitGTK",
        "webviewVersion": "2.50.1",
        "vaultVersion": 3,
        "vaultPath": "/v",
        "settingsPath": "/s",
      })
    );

    let link: AppLink = serde_json::from_value(json!("issues")).unwrap();
    assert_eq!(link, AppLink::Issues);
    // Only the named pages: never an address.
    assert!(serde_json::from_value::<AppLink>(json!("https://example.com")).is_err());
  }
}
