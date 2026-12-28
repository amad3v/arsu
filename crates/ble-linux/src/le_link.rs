//! The LE connection to a device, on its own.
//!
//! A phone paired with the computer has two: classic Bluetooth, for sound
//! and files, and LE, which Arsu uses. `Device1.Connect` picks one, often
//! the classic one for such a phone, and `Device1.Disconnect` cuts both.
//! `BlueZ` has an interface for each since 5.84, which `bluer` lacks;
//! before that, only `Device1` is left.

use std::{sync::Arc, time::Duration};

use bluer::Device;
use dbus::{
  Path,
  nonblock::{Proxy, SyncConnection},
};

use tokio::task::JoinHandle;

use crate::BleError;

/// A device's LE connection, among its `BlueZ` interfaces.
pub const LE_BEARER: &str = "org.bluez.Bearer.LE1";

/// Longer than `BlueZ` tries to connect.
const TIMEOUT: Duration = Duration::from_secs(45);

/// An LE connection, open until [`Self::disconnect`].
pub struct LeLink {
  device: Device,
  /// The device's `BlueZ` object, where it has [`LE_BEARER`].
  bearer: Option<Proxy<'static, Arc<SyncConnection>>>,
  opened: bool,
  _bus: Bus,
}

/// Serves a D-Bus connection until dropped.
#[derive(Debug)]
pub struct Bus(JoinHandle<()>);

impl Drop for Bus {
  fn drop(&mut self) {
    self.0.abort();
  }
}

impl LeLink {
  /// Connects to `device` over LE, unless it is already.
  ///
  /// # Errors
  ///
  /// [`BleError::Bluetooth`] or [`BleError::DBus`] if that fails.
  pub async fn connect(device: Device, adapter: &str) -> Result<Self, BleError> {
    let (connection, bus) = system_bus()?;
    let address = device.address().to_string().replace(':', "_");
    let path = Path::new(format!("/org/bluez/{adapter}/dev_{address}"))
      .map_err(|path| dbus::Error::new_failed(&format!("not a D-Bus path: {path}")))?;
    let bearer = Proxy::new("org.bluez", path, TIMEOUT, connection);

    match call(&bearer, "Connect").await {
      Ok(()) => Ok(Self {
        device,
        bearer: Some(bearer),
        opened: true,
        _bus: bus,
      }),
      Err(error) if error.name() == Some("org.bluez.Error.AlreadyConnected") => Ok(Self {
        device,
        bearer: Some(bearer),
        opened: false,
        _bus: bus,
      }),
      Err(error) if is_missing(&error) => {
        let opened = !device.is_connected().await?;
        if opened {
          device.connect().await?;
        }
        Ok(Self {
          device,
          bearer: None,
          opened,
          _bus: bus,
        })
      }
      Err(error) => Err(error.into()),
    }
  }

  /// Whether [`Self::connect`] opened it, rather than found it open.
  pub fn opened(&self) -> bool {
    self.opened
  }

  /// Disconnects.
  ///
  /// # Errors
  ///
  /// [`BleError::Bluetooth`] or [`BleError::DBus`] if `BlueZ` refuses.
  pub async fn disconnect(self) -> Result<(), BleError> {
    match &self.bearer {
      Some(bearer) => Ok(call(bearer, "Disconnect").await?),
      None => Ok(self.device.disconnect().await?),
    }
  }
}

async fn call(
  bearer: &Proxy<'static, Arc<SyncConnection>>,
  method: &str,
) -> Result<(), dbus::Error> {
  bearer.method_call(LE_BEARER, method, ()).await
}

/// Whether `BlueZ` has no [`LE_BEARER`], being older.
fn is_missing(error: &dbus::Error) -> bool {
  matches!(
    error.name(),
    Some(
      "org.freedesktop.DBus.Error.UnknownMethod" | "org.freedesktop.DBus.Error.UnknownInterface"
    )
  )
}

/// A connection to the system's D-Bus, served for as long as its [`Bus`]
/// lives.
///
/// # Errors
///
/// [`BleError::DBus`] if there is no system bus.
pub fn system_bus() -> Result<(Arc<SyncConnection>, Bus), BleError> {
  let (resource, connection) = dbus_tokio::connection::new_system_sync()?;
  let task = tokio::spawn(async move {
    let error = resource.await;
    log::warn!("D-Bus connection lost: {error}");
  });
  Ok((connection, Bus(task)))
}
