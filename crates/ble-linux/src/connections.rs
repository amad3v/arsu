//! News of the devices that connect to this computer, whichever they are.
//!
//! `bluer` tells it of one device at a time, already known, and only of its
//! `Device1`: a phone connected for sound counts as connected there, so its LE
//! connection goes unsaid.

use dbus::{
  Message,
  arg::{PropMap, prop_cast},
  message::MatchRule,
  nonblock::MsgMatch,
};
use tokio::sync::mpsc;

use crate::{
  BleError,
  le_link::{Bus, LE_BEARER, system_bus},
};

const DEVICE: &str = "org.bluez.Device1";

/// The devices connecting, until dropped.
pub struct Connections {
  news: mpsc::UnboundedReceiver<()>,
  _rule: MsgMatch,
  _bus: Bus,
}

impl Connections {
  /// Listens for devices connecting to `adapter`.
  ///
  /// # Errors
  ///
  /// [`BleError::DBus`] if the system bus refuses.
  pub async fn listen(adapter: &str) -> Result<Self, BleError> {
    let (connection, bus) = system_bus()?;
    let (sender, news) = mpsc::unbounded_channel();
    let rule = MatchRule::new_signal("org.freedesktop.DBus.Properties", "PropertiesChanged")
      .with_sender("org.bluez")
      .with_namespaced_path(format!("/org/bluez/{adapter}"));
    let rule = connection.add_match(rule).await?.cb(
      move |_: Message, (interface, changed): (String, PropMap)| {
        // Kept until nobody listens.
        !says_connected(&interface, &changed) || sender.send(()).is_ok()
      },
    );
    Ok(Self {
      news,
      _rule: rule,
      _bus: bus,
    })
  }

  /// Resolves when a device connects; never once the bus is lost.
  pub async fn next(&mut self) {
    if self.news.recv().await.is_none() {
      std::future::pending::<()>().await;
    }
  }

  /// Forgets the devices that have connected until now. `BlueZ` tells of one
  /// twice, as a device and as its LE connection.
  pub fn forget(&mut self) {
    while self.news.try_recv().is_ok() {}
  }
}

/// Whether the change of a `BlueZ` object's properties says that a device
/// has connected.
fn says_connected(interface: &str, changed: &PropMap) -> bool {
  [DEVICE, LE_BEARER].contains(&interface)
    && prop_cast::<bool>(changed, "Connected").is_some_and(|connected| *connected)
}

#[cfg(test)]
mod tests {
  use dbus::arg::{RefArg, Variant};

  use super::*;

  fn change(property: &str, value: impl RefArg + 'static) -> PropMap {
    PropMap::from([(property.to_owned(), Variant(Box::new(value) as _))])
  }

  #[test]
  fn a_device_connecting_is_told_from_other_news() {
    assert!(says_connected(DEVICE, &change("Connected", true)));
    assert!(says_connected(LE_BEARER, &change("Connected", true)));

    assert!(!says_connected(DEVICE, &change("Connected", false)));
    assert!(!says_connected(DEVICE, &change("RSSI", -60_i16)));
    assert!(!says_connected(
      "org.bluez.MediaControl1",
      &change("Connected", true)
    ));
  }
}
